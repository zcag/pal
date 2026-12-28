package io.github.zcag.pal

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import kotlin.concurrent.thread

private fun ids(c: Context, w: Class<*>) = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, w))

private fun pinWidget(c: Context, w: Class<*>, done: PendingIntent? = null, preview: RemoteViews? = null) {
    val m = AppWidgetManager.getInstance(c)
    if (m.isRequestPinAppWidgetSupported) m.requestPinAppWidget(ComponentName(c, w), preview?.let { Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, it) } }, done) else Run.say(c, "This phone's home screen takes no widgets from apps")
}

/** One search box for the phone and pal, with what the phone opens most as chips when there is room under it. */
class SearchWidget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = draw(c)
    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = draw(c)

    companion object {
        fun pin(c: Context) = pinWidget(c, SearchWidget::class.java)

        fun chips(c: Context, json: String) {
            Prefs(c).chips = json
            draw(c)
        }

        fun draw(c: Context) {
            val m = AppWidgetManager.getInstance(c)
            val look = Look.of(c)
            for (id in ids(c, SearchWidget::class.java)) {
                if (Build.VERSION.SDK_INT >= 31) {
                    val sizes = listOf(110f, 200f, 270f, 340f).flatMap { w -> listOf(SizeF(w, 40f), SizeF(w, 100f)) }
                    m.updateAppWidget(id, RemoteViews(sizes.associateWith { views(c, look, it.width.toInt(), it.height.toInt()) }))
                } else {
                    val o = m.getAppWidgetOptions(id)
                    m.updateAppWidget(id, views(c, look, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)))
                }
            }
        }

        private fun views(c: Context, look: Look, width: Int, height: Int): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget_search)
            CardsWidget.pill(c, v, look)
            v.removeAllViews(R.id.chips)
            v.setViewVisibility(R.id.chips, if (height >= 100) View.VISIBLE else View.GONE)
            if (height < 100) return v
            val all = runCatching { JSONArray(Prefs(c).chips!!) }.getOrDefault(JSONArray())
            for (i in 0 until minOf(all.length(), width / 66)) {
                val o = all.getJSONObject(i)
                val app = o.optString("app")
                val chip = RemoteViews(c.packageName, R.layout.widget_chip)
                val icon = if (app.isEmpty()) bitmap(o.optString("icon")) else runCatching { Apps.draw(c, app) }.getOrNull()
                if (icon != null) chip.setImageViewBitmap(R.id.chip_icon, icon) else chip.setImageViewResource(R.id.chip_icon, R.drawable.ic_shortcut_palette)
                chip.setTextViewText(R.id.chip_text, o.getString("title"))
                chip.setTextColor(R.id.chip_text, look.fg)
                chip.setInt(R.id.chip_bg, "setColorFilter", look.card)
                val to = if (app.isEmpty()) Go.to(c, o.getString("link")) else Apps.intent(app)
                chip.setOnClickPendingIntent(R.id.chip, CardsWidget.open(c, 100 + i, to))
                v.addView(R.id.chips, chip)
            }
            return v
        }
    }
}

/** One bar item as a card on the home screen, put there from pal (a long press on the item). */
class ItemWidget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
        draw(c)
        val done = goAsync()
        thread { refresh(c); done.finish() }
    }

    override fun onEnabled(c: Context) = Keep.schedule(c)
    override fun onDisabled(c: Context) = Keep.schedule(c)
    override fun onDeleted(c: Context, ids: IntArray) { Prefs(c).items = read(c).apply { ids.forEach { remove("$it") } }.toString() }

    /** The launcher placed the widget that was asked for: which item it is. */
    class Placed : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val id = i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
            if (id == 0) return
            Prefs(c).items = read(c).put("$id", JSONObject(i.getStringExtra("item")!!)).toString()
            draw(c)
            val done = goAsync()
            thread { refresh(c); done.finish() }
        }
    }

    companion object {
        private fun read(c: Context) = runCatching { JSONObject(Prefs(c).items!!) }.getOrDefault(JSONObject())

        fun pin(a: Activity, json: String) = thread {
            val c = a.applicationContext
            val item = JSONObject(json)
            val cards = ask(c, setOf(item.getString("key"))).getOrNull()
            // Mutable: the launcher adds the widget's id. The data keeps two asks apart.
            val i = Intent(c, Placed::class.java).setData(Uri.parse("item:${Uri.encode(json)}")).putExtra("item", json)
            val done = PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            a.runOnUiThread { pinWidget(c, ItemWidget::class.java, done, view(c, Look.of(c), item, Card.parse(cards), 0)) }
        }

        private fun ask(c: Context, keys: Set<String>) = runCatching { Net.get(c, "${Prefs(c).server}/__pal/cards.json?keys=${URLEncoder.encode(keys.joinToString(","), "UTF-8")}") }

        /** Asks the server for the items; what they said last stays when it does not answer. Not on the main thread. */
        fun refresh(c: Context) {
            val keys = read(c).let { o -> o.keys().asSequence().map { o.getJSONObject(it).getString("key") }.toSet() }
            if (Prefs(c).server == null || keys.isEmpty() || ids(c, ItemWidget::class.java).isEmpty()) return
            ask(c, keys).onSuccess { Prefs(c).itemCards = it }
            draw(c)
        }

        fun draw(c: Context) {
            val look = Look.of(c)
            val cards = Card.parse(Prefs(c).itemCards)
            for (id in ids(c, ItemWidget::class.java)) AppWidgetManager.getInstance(c).updateAppWidget(id, view(c, look, read(c).optJSONObject("$id"), cards, id))
        }

        private fun view(c: Context, look: Look, item: JSONObject?, cards: List<Card>, id: Int): RemoteViews {
            val link = item?.let { "pal://bar/${it.getString("key")}" } ?: "pal://open"
            // An item that hides itself says nothing: its name stays.
            val card = cards.find { it.link == link } ?: Card(item?.optString("title") ?: c.getString(R.string.app_name), if (item == null) c.getString(R.string.item_none) else "", null, null, null, null, null, link)
            return RemoteViews(c.packageName, R.layout.widget_item).apply {
                removeAllViews(android.R.id.background)
                addView(android.R.id.background, CardsWidget.card(c, look, card, 100 + id, last = true))
            }
        }
    }
}
