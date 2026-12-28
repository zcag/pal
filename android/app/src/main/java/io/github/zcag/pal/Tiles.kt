package io.github.zcag.pal

import android.app.PendingIntent
import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

fun bitmap(png: String?): Bitmap? = png?.takeIf { it.isNotEmpty() }?.let { runCatching { Base64.decode(it, Base64.DEFAULT) }.getOrNull() }?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }

/**
 * The person's own Quick Settings tiles. Android wants each declared in the manifest, so there are a few empty ones,
 * switched on as they are used; what one says and does is [Slots]'.
 */
abstract class OwnTile : TileService() {
    private val slot get() = javaClass.simpleName
    private val icon by lazy { bitmap(Slots.get(this, slot)?.optString("icon")) }

    override fun onStartListening() {
        draw(null)
        val key = Slots.get(this, slot)?.optString("key")?.ifEmpty { null } ?: return
        thread {
            val card = runCatching { Card.parse(Net.get(this, "${Prefs(this).server}/__pal/cards.json?keys=${java.net.URLEncoder.encode(key, "UTF-8")}")).firstOrNull() }.getOrNull()
            mainExecutor.execute { draw(card) }
        }
    }

    private fun draw(card: Card?, running: Boolean = false) {
        val tile = qsTile ?: return
        val s = Slots.get(this, slot)
        tile.state = if (s == null) Tile.STATE_UNAVAILABLE else if (running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = s?.getString("title") ?: getString(R.string.app_name)
        tile.subtitle = card?.value?.ifEmpty { null }
        icon?.let { tile.icon = Icon.createWithBitmap(it) }
        tile.updateTile()
    }

    override fun onClick() {
        val link = Slots.get(this, slot)?.getString("link") ?: return
        if (!acts(link)) return openFromTile(Go.open(this, link), slot.last().code)
        draw(null, running = true)
        Run.link(applicationContext, link) { draw(null) }
    }

    override fun onTileRemoved() = Slots.clear(this, slot)
}

class Tile1 : OwnTile()
class Tile2 : OwnTile()
class Tile3 : OwnTile()
class Tile4 : OwnTile()
class Tile5 : OwnTile()
class Tile6 : OwnTile()

/** Which tile is what: `{ Tile1: { title, link, icon, key? } }`. */
object Slots {
    private val all = listOf(Tile1::class.java, Tile2::class.java, Tile3::class.java, Tile4::class.java, Tile5::class.java, Tile6::class.java)

    private fun read(c: Context) = runCatching { JSONObject(Prefs(c).tiles!!) }.getOrDefault(JSONObject())
    fun get(c: Context, slot: String): JSONObject? = read(c).optJSONObject(slot)

    fun list(c: Context) = JSONArray(read(c).let { t -> all.mapNotNull { s -> t.optJSONObject(s.simpleName)?.let { JSONObject().put("slot", s.simpleName).put("title", it.getString("title")) } } })

    private fun enable(c: Context, slot: Class<*>, on: Boolean) = c.packageManager.setComponentEnabledSetting(ComponentName(c, slot),
        if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, PackageManager.DONT_KILL_APP)

    fun clear(c: Context, slot: String) {
        Prefs(c).tiles = read(c).apply { remove(slot) }.toString()
        all.firstOrNull { it.simpleName == slot }?.let { enable(c, it, false) }
        MainActivity.tellAll("tiles", JSONObject.NULL)
    }

    fun add(a: MainActivity, json: String) {
        val o = JSONObject(json)
        val taken = read(a)
        val slot = all.firstOrNull { !taken.has(it.simpleName) } ?: return Run.say(a, "All ${all.size} tiles are in use; remove one in Settings › General › Remote")
        Prefs(a).tiles = taken.put(slot.simpleName, o).toString()
        enable(a, slot, true)
        MainActivity.tellAll("tiles", JSONObject.NULL)
        if (Build.VERSION.SDK_INT < 33) return Run.say(a, "Edit Quick Settings to place the ${o.getString("title")} tile")
        val icon = bitmap(o.optString("icon"))?.let(Icon::createWithBitmap) ?: Icon.createWithResource(a, R.drawable.ic_mark)
        a.getSystemService(StatusBarManager::class.java).requestAddTileService(ComponentName(a, slot), o.getString("title"), icon, a.mainExecutor) {
            if (it != StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED) clear(a, slot.simpleName)
        }
    }
}

@android.annotation.SuppressLint("StartActivityAndCollapseDeprecated")
fun TileService.openFromTile(i: android.content.Intent, code: Int) {
    if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    else @Suppress("DEPRECATION") startActivityAndCollapse(i)
}
