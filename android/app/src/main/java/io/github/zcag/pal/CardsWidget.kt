package io.github.zcag.pal

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.ColorUtils
import java.net.HttpURLConnection
import java.text.DateFormat
import java.util.Date
import kotlin.concurrent.thread

/** The home screen's search pill with pal's glance cards under it, which the server draws down to their icons (phone.rs). */
class CardsWidget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
        draw(c)
        val done = goAsync()
        thread { runCatching { refresh(c) }; done.finish() }
    }

    override fun onEnabled(c: Context) = Keep.schedule(c)
    override fun onDisabled(c: Context) = Keep.schedule(c)
    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = draw(c)

    companion object {
        private const val STALE = 45 * 60_000L

        private fun ids(c: Context) = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, CardsWidget::class.java))

        fun pin(c: Context) {
            val m = AppWidgetManager.getInstance(c)
            if (m.isRequestPinAppWidgetSupported) m.requestPinAppWidget(ComponentName(c, CardsWidget::class.java), null, null)
        }

        /** Asks the server for the cards and draws them; the ones there stay when it does not answer. Not on the main thread. */
        fun refresh(c: Context) {
            val p = Prefs(c)
            val server = p.server ?: return
            if (ids(c).isEmpty()) return
            runCatching {
                val conn = Net.open(c, "$server/__pal/cards.json")
                try {
                    p.cardsTag?.takeIf { p.cards != null }?.let { conn.setRequestProperty("If-None-Match", it) }
                    if (conn.responseCode == 200) {
                        p.cards = conn.inputStream.bufferedReader().readText()
                        p.cardsTag = conn.getHeaderField("ETag")
                    } else if (conn.responseCode != HttpURLConnection.HTTP_NOT_MODIFIED) error("HTTP ${conn.responseCode}")
                    p.cardsAt = "${System.currentTimeMillis()}"
                } finally {
                    conn.disconnect()
                }
            }
            draw(c)
        }

        fun draw(c: Context) {
            val m = AppWidgetManager.getInstance(c)
            val look = Look.of(c)
            val cards = Card.parse(Prefs(c).cards)
            for (id in ids(c)) {
                if (Build.VERSION.SDK_INT >= 31) {
                    val sizes = listOf(110f, 240f).flatMap { w -> listOf(40f, 134f, 208f, 282f, 356f).map { SizeF(w, it) } }
                    m.updateAppWidget(id, RemoteViews(sizes.associateWith { views(c, look, cards, it.width.toInt(), it.height.toInt()) }))
                } else {
                    val o = m.getAppWidgetOptions(id)
                    m.updateAppWidget(id, views(c, look, cards, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)))
                }
            }
        }

        private fun views(c: Context, look: Look, cards: List<Card>, width: Int, height: Int): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget)
            pill(c, v, look)
            val at = Prefs(c).cardsAt?.toLongOrNull() ?: 0
            val old = cards.isNotEmpty() && System.currentTimeMillis() - at > STALE
            v.setTextViewText(R.id.pill_text, if (old) "Search, as of ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at))}" else "Search")
            v.removeAllViews(R.id.cards)
            val (cols, rows) = cardGrid(width, height)
            cards.take(cols * rows).withIndex().chunked(cols).forEach { some ->
                val row = RemoteViews(c.packageName, R.layout.widget_row)
                row.removeAllViews(R.id.row)
                some.forEach { (i, card) -> row.addView(R.id.row, card(c, look, card, i, last = i % cols == some.size - 1)) }
                v.addView(R.id.cards, row)
            }
            return v
        }

        /** The search pill, the same on each widget: a tap types over what is in front, the microphone asks first. */
        fun pill(c: Context, v: RemoteViews, look: Look) {
            v.setInt(R.id.pill_bg, "setColorFilter", look.card)
            v.setTextColor(R.id.pill_text, look.muted)
            v.setInt(R.id.mic, "setColorFilter", look.muted)
            v.setViewVisibility(R.id.mic, if (Mic.there(c)) View.VISIBLE else View.GONE)
            v.setOnClickPendingIntent(R.id.pill, open(c, 0, MainActivity.search(c)))
            v.setOnClickPendingIntent(R.id.mic, open(c, 1, MainActivity.search(c, listen = true).setData(Uri.parse("listen:"))))
        }

        fun card(c: Context, look: Look, card: Card, n: Int, last: Boolean): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget_card)
            val tint = card.tint?.let { runCatching { Color.parseColor(it) }.getOrNull() }
            v.setInt(R.id.card_bg, "setColorFilter", tint?.let { ColorUtils.blendARGB(look.card, it, if (look.dark) .2f else .12f) } ?: look.card)
            v.setTextViewText(R.id.label, card.label)
            v.setTextColor(R.id.label, tint?.let { ColorUtils.blendARGB(it, look.fg, .35f) } ?: look.muted)
            v.setTextViewText(R.id.value, card.value)
            v.setTextColor(R.id.value, look.fg)
            v.setTextViewText(R.id.sub, card.sub.orEmpty())
            v.setTextColor(R.id.sub, look.muted)
            v.setViewVisibility(R.id.sub, if (card.sub == null) View.GONE else View.VISIBLE)
            picture(v, R.id.icon, card.icon)
            picture(v, R.id.cover, card.cover)
            v.setViewVisibility(R.id.gap, if (last) View.GONE else View.VISIBLE)
            v.setOnClickPendingIntent(R.id.card, open(c, n + 2, Go.to(c, card.link)))
            return v
        }

        private fun picture(v: RemoteViews, id: Int, png: String?) {
            val b = bitmap(png)
            v.setViewVisibility(id, if (b == null) View.GONE else View.VISIBLE)
            if (b != null) v.setImageViewBitmap(id, b)
        }

        fun open(c: Context, code: Int, i: Intent) = PendingIntent.getActivity(c, 100 + code, i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
