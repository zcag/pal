package io.github.zcag.pal

import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest

/** What the page may ask of the phone (app/src/phone.ts); every argument is text. */
class Bridge(private val a: MainActivity) {
    @JavascriptInterface fun about() = JSONObject().put("code", BuildConfig.VERSION_CODE).put("name", BuildConfig.VERSION_NAME)
        .put("server", Prefs(a).server).put("update", Updater.state(a)).put("tiles", Slots.list(a)).put("mic", Mic.there(a)).toString()
    @JavascriptInterface fun ready() = a.runOnUiThread { a.ready() }
    @JavascriptInterface fun look(json: String) { Look.save(a, json); a.runOnUiThread { a.paint() } }
    @JavascriptInterface fun haptic(kind: String) = a.runOnUiThread { a.haptic(kind) }
    @JavascriptInterface fun copy(text: String) = a.runOnUiThread { a.copy(text) }
    @JavascriptInterface fun open(url: String) = a.runOnUiThread { a.openOutside(url) }
    @JavascriptInterface fun apps() = Apps.list(a)
    @JavascriptInterface fun launch(id: String) = a.runOnUiThread { Apps.launch(a, id) }
    @JavascriptInterface fun appInfo(id: String) = a.runOnUiThread { Apps.info(a, id) }
    @JavascriptInterface fun shortcuts(json: String) = Shortcuts.set(a, json)
    @JavascriptInterface fun chips(json: String) = SearchWidget.chips(a, json)
    @JavascriptInterface fun pinHome(json: String) = a.runOnUiThread { Shortcuts.pin(a, json) }
    @JavascriptInterface fun pinTile(json: String) = a.runOnUiThread { Slots.add(a, json) }
    @JavascriptInterface fun pinWidget(json: String) = a.runOnUiThread { ItemWidget.pin(a, json) }
    @JavascriptInterface fun unpinTile(slot: String) = a.runOnUiThread { Slots.clear(a, slot) }
    @JavascriptInterface fun run(link: String) { Run.link(a.applicationContext, link) }
    @JavascriptInterface fun listen() = a.runOnUiThread { Mic.listen(a) }
    @JavascriptInterface fun close() = a.runOnUiThread { a.leave() }
    @JavascriptInterface fun replace(text: String) = a.runOnUiThread { a.replace(text) }
    @JavascriptInterface fun full(path: String) = a.runOnUiThread { a.full(path) }
    @JavascriptInterface fun toast(text: String) = a.runOnUiThread { Run.say(a.applicationContext, text) }
    @JavascriptInterface fun keyboard() = a.runOnUiThread { a.keyboard() }
    @JavascriptInterface fun checkUpdate() = Updater.check(a)
    @JavascriptInterface fun installUpdate() = Updater.install(a)
    @JavascriptInterface fun addWidget(kind: String) = a.runOnUiThread { if (kind == "search") SearchWidget.pin(a) else CardsWidget.pin(a) }
    @JavascriptInterface fun changeServer() = a.runOnUiThread { a.setup() }
}

/**
 * The bridge as the page sees it. A plain JavaScript interface is in every frame, a game's sandboxed one too, so this
 * one only answers to a secret that is handed to the server's own frames.
 */
class Gate(private val target: Any, private val secret: String = randomHex()) {
    private val methods = target.javaClass.methods.filter { it.isAnnotationPresent(JavascriptInterface::class.java) }.associateBy { it.name }

    @JavascriptInterface fun invoke(secret: String, name: String, args: String): String? {
        if (!MessageDigest.isEqual(secret.toByteArray(), this.secret.toByteArray())) return null
        val m = methods[name] ?: return null
        return runCatching {
            val given = JSONArray(args)
            val r = m.invoke(target, *Array(m.parameterCount) { given.get(it).toString() })
            JSONArray().put(r as? String ?: JSONObject.NULL).toString()
        }.onFailure { Log.w("pal", "bridge $name failed", it) }.getOrNull()
    }

    /** Defines window.PalApp. The origin check repeats the WebView's own rule, so a WebView that gets that rule wrong still doesn't hand out the secret. */
    fun startScript(origins: Set<String>) = """(() => {
        if (!${JSONArray(origins)}.includes(self.origin)) return;
        const gate = self.$NAME, key = ${JSONObject.quote(secret)}, app = {};
        for (const name of ${JSONArray(methods.keys)})
            app[name] = (...args) => { const r = gate.invoke(key, name, JSON.stringify(args)); return r == null ? undefined : JSON.parse(r)[0]; };
        Object.defineProperty(self, "PalApp", { value: Object.freeze(app) });
    })();"""

    companion object {
        const val NAME = "PalGate"
    }
}

/** Who may hold the bridge: the server's origin, and on a plain http address the https one it may redirect to. */
fun bridgeOrigins(server: String): Set<String> {
    val u = runCatching { URI(server) }.getOrNull() ?: return emptySet()
    val host = u.host?.lowercase() ?: return emptySet()
    val port = u.port.takeIf { it > 0 && it != (if (u.scheme == "https") 443 else 80) }?.let { ":$it" }.orEmpty()
    return setOfNotNull("${u.scheme}://$host$port", "https://$host".takeIf { u.scheme == "http" })
}
