package io.github.zcag.pal

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Icon
import android.net.Uri
import android.provider.Settings
import android.webkit.WebResourceResponse
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

/** The phone's own apps, which the page lists beside pal's rows. */
object Apps {
    private const val ICON = "/__phone/icon/"
    private val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

    private fun all(c: Context) = c.packageManager.queryIntentActivities(launcher, 0).map { it.activityInfo }.filter { it.packageName != c.packageName }

    fun list(c: Context): String = JSONArray(all(c).map {
        JSONObject().put("id", ComponentName(it.packageName, it.name).flattenToShortString()).put("name", it.loadLabel(c.packageManager).toString())
    }).toString()

    fun intent(id: String): Intent = Intent(launcher).setComponent(ComponentName.unflattenFromString(id)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)

    fun launch(c: Context, id: String) = go(c, intent(id))

    fun info(c: Context, id: String) = go(c, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${id.substringBefore('/')}")))

    private fun go(c: Context, i: Intent) {
        runCatching { c.startActivity(i) }.onFailure { Toast.makeText(c, "It didn't open", Toast.LENGTH_SHORT).show() }
    }

    fun draw(c: Context, id: String): Bitmap {
        val d = c.packageManager.getActivityIcon(ComponentName.unflattenFromString(id)!!)
        val b = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, SIZE, SIZE)
        d.draw(Canvas(b))
        return b
    }

    /** `/__phone/icon/<id>`: an app's icon to the page, null for any other path. */
    fun icon(c: Context, path: String?): WebResourceResponse? {
        val id = path?.takeIf { it.startsWith(ICON) }?.removePrefix(ICON) ?: return null
        val drawn = runCatching { ByteArrayOutputStream().also { draw(c, id).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray() }.getOrNull() ?: return WebResourceResponse("text/plain", null, 404, "No such app", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        return WebResourceResponse("image/png", null, 200, "OK", mapOf("Cache-Control" to "max-age=86400"), ByteArrayInputStream(drawn))
    }

    private const val SIZE = 144
}

/** The icon's long-press menu: Search (the manifest's), then the palettes the page says are opened most. */
object Shortcuts {
    /** A row or a palette as an icon of its own on the home screen; the launcher asks where. */
    fun pin(c: Context, json: String) {
        val o = JSONObject(json)
        val m = c.getSystemService(ShortcutManager::class.java)
        if (!m.isRequestPinShortcutSupported) return Run.say(c, "This phone's home screen takes no shortcuts")
        val icon = bitmap(o.optString("icon"))?.let(Icon::createWithAdaptiveBitmap) ?: Icon.createWithResource(c, R.drawable.ic_shortcut_palette)
        m.requestPinShortcut(ShortcutInfo.Builder(c, "pin:${o.getString("link")}").setShortLabel(o.getString("title")).setIcon(icon).setIntent(Go.to(c, o.getString("link"))).build(), null)
    }

    fun set(c: Context, json: String) {
        val a = runCatching { JSONArray(json) }.getOrNull() ?: return
        val m = c.getSystemService(ShortcutManager::class.java)
        val list = List(a.length()) { a.getJSONObject(it) }.filter { it.optString("title").isNotBlank() && it.optString("link").startsWith("pal://") }.map {
            ShortcutInfo.Builder(c, it.getString("link")).setShortLabel(it.getString("title")).setIcon(Icon.createWithResource(c, R.drawable.ic_shortcut_palette))
                .setIntent(Go.to(c, it.getString("link"))).build()
        }
        runCatching { if (m.dynamicShortcuts.map { it.id to it.shortLabel } != list.map { it.id to it.shortLabel }) m.dynamicShortcuts = list }
    }
}
