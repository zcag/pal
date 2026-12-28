package io.github.zcag.pal

import android.app.Activity
import android.app.Dialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.Window
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.ColorUtils

/** The screens the app draws itself (connecting, no answer), in pal's colours. */
class Ui(private val a: Activity, val look: Look = Look.of(a)) {
    fun dp(v: Int) = (v * a.resources.displayMetrics.density).toInt()

    private fun shape(fill: Int, stroke: Int? = null, radius: Int = 14) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(radius).toFloat()
        if (stroke != null) setStroke(dp(1), stroke)
    }

    fun text(s: CharSequence, size: Float = 15f, color: Int = look.muted, bold: Boolean = false) = TextView(a).apply {
        text = s
        textSize = size
        setTextColor(color)
        setLineSpacing(0f, 1.2f)
        gravity = Gravity.CENTER_HORIZONTAL
        if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }

    fun title(s: String) = text(s, 24f, look.fg, bold = true)

    fun mark() = ImageView(a).apply {
        setImageResource(R.drawable.mark)
        background = shape(a.getColor(R.color.icon_bg), radius = 20)
        layoutParams = LinearLayout.LayoutParams(dp(76), dp(76)).apply { gravity = Gravity.CENTER_HORIZONTAL }
    }

    fun button(label: String, primary: Boolean = false, go: () -> Unit) = text(label, 16f, if (primary) look.accentFg else look.fg, bold = true).apply {
        gravity = Gravity.CENTER
        minHeight = dp(50)
        setPadding(dp(18), 0, dp(18), 0)
        isClickable = true
        isFocusable = true
        background = RippleDrawable(ColorStateList.valueOf(ColorUtils.setAlphaComponent(look.muted, 70)), shape(if (primary) look.accent else look.card, if (primary) null else look.line), shape(Color.WHITE))
        setOnClickListener { go() }
    }

    fun field(hint: String) = EditText(a).apply {
        this.hint = hint
        textSize = 16f
        setTextColor(look.fg)
        setHintTextColor(ColorUtils.setAlphaComponent(look.muted, 150))
        isSingleLine = true
        minHeight = dp(50)
        setPadding(dp(16), 0, dp(16), 0)
        background = shape(look.card, look.line)
    }

    fun note(title: String, body: String, detail: String? = null) = column(4,
        text(title, 15f, look.fg, bold = true).apply { gravity = Gravity.START },
        text(body, 14f).apply { gravity = Gravity.START },
        detail?.let { text(it, 12f).apply { gravity = Gravity.START; typeface = Typeface.MONOSPACE; setTextIsSelectable(true) } },
    ).apply {
        background = shape(look.card, look.line)
        setPadding(dp(16), dp(14), dp(16), dp(14))
    }

    fun column(gap: Int, vararg views: View?) = LinearLayout(a).apply {
        orientation = LinearLayout.VERTICAL
        views.filterNotNull().forEachIndexed { i, v ->
            addView(v, (v.layoutParams as? LinearLayout.LayoutParams ?: LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)).apply { if (i > 0) topMargin = dp(gap) })
        }
    }

    /** A screen of its own: the column in the middle, no wider than a hand, scrolling when it must. */
    fun screen(vararg views: View?) = ScrollView(a).apply {
        isFillViewport = true
        setBackgroundColor(look.bg)
        isClickable = true
        addView(FrameLayout(a).apply {
            setPadding(dp(24), dp(24), dp(24), dp(24))
            addView(column(14, *views), FrameLayout.LayoutParams(minOf(resources.displayMetrics.widthPixels - dp(48), dp(400)), WRAP_CONTENT, Gravity.CENTER))
        })
    }

    fun ask(title: String, body: String, yes: String?, go: () -> Unit = {}) {
        val d = Dialog(a)
        d.requestWindowFeature(Window.FEATURE_NO_TITLE)
        d.setContentView(column(12, text(title, 19f, look.fg, bold = true), text(body),
            yes?.let { button(it, primary = true) { d.dismiss(); go() } },
            button(if (yes == null) "OK" else "Cancel") { d.dismiss() }).apply { setPadding(dp(20), dp(22), dp(20), dp(20)) })
        d.window?.setBackgroundDrawable(shape(look.bg, look.line, 24))
        d.window?.setLayout(minOf(a.resources.displayMetrics.widthPixels - dp(40), dp(380)), WRAP_CONTENT)
        if (!a.isFinishing) d.show()
    }
}
