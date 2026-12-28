package io.github.zcag.pal

import android.content.Context
import android.graphics.Color
import org.json.JSONObject

/** pal's colours as the page last sent them, one set per scheme, for what the app draws itself. */
class Look(val dark: Boolean, val bg: Int, val card: Int, val fg: Int, val muted: Int, val line: Int, val accent: Int, val accentFg: Int) {
    companion object {
        fun save(c: Context, json: String) {
            val dark = runCatching { JSONObject(json) }.getOrNull() ?: return
            val p = Prefs(c)
            if (dark.getBoolean("dark")) p.lookDark = json else p.lookLight = json
            p.lookPinned = if (dark.optBoolean("pinned")) "${dark.getBoolean("dark")}" else null
        }

        fun of(c: Context): Look {
            val p = Prefs(c)
            val dark = p.lookPinned?.toBoolean() ?: c.resources.configuration.isNightModeActive
            val o = runCatching { JSONObject((if (dark) p.lookDark else p.lookLight)!!) }.getOrNull()
            fun color(k: String, inDark: String, inLight: String) =
                o?.optString(k)?.let { runCatching { Color.parseColor(it) }.getOrNull() } ?: Color.parseColor(if (dark) inDark else inLight)
            return Look(dark,
                color("bg", "#1b1b20", "#f4f4f6"), color("card", "#24242a", "#ffffff"), color("fg", "#f3f3f1", "#1b1b20"),
                color("muted", "#a3a4ad", "#6a6b75"), color("line", "#3a3a42", "#d9d9e0"), color("accent", "#9f97ff", "#4f46d6"), color("accentFg", "#14141a", "#ffffff"))
        }
    }
}
