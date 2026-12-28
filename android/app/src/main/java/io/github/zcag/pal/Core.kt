package io.github.zcag.pal

import org.json.JSONObject
import java.io.File
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom

private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

fun sha256(bytes: ByteArray) = hex(MessageDigest.getInstance("SHA-256").digest(bytes))

fun sha256(f: File): String {
    val d = MessageDigest.getInstance("SHA-256")
    f.inputStream().use { i -> val b = ByteArray(65536); while (true) { val n = i.read(b); if (n < 0) break; d.update(b, 0, n) } }
    return hex(d.digest())
}

fun randomHex() = hex(ByteArray(32).also(SecureRandom()::nextBytes))

fun pretty(hex: String) = hex.uppercase().chunked(2).joinToString(":")

/** The address someone typed, as `scheme://host[:port]`: https unless they said otherwise; null when it is not one. */
fun serverUrl(input: String): String? {
    val t = input.trim().trimEnd('/')
    if (t.isEmpty()) return null
    val u = runCatching { URI(if ("://" in t) t else "https://$t") }.getOrNull() ?: return null
    if (u.scheme !in setOf("http", "https") || u.host == null || u.userInfo != null) return null
    return "${u.scheme}://${u.host.lowercase()}" + if (u.port > 0) ":${u.port}" else ""
}

/** What Settings' code or a pal://pair link carries: the address, the fingerprint of its private authority, a token. */
data class Pairing(val url: String, val ca: String?, val token: String?) {
    val host: String get() = URI(url).host

    companion object {
        private val CA = Regex("^[0-9a-f]{64}$")
        private val TOKEN = Regex("^[A-Za-z0-9_-]{8,128}$")

        fun parse(text: String): Pairing? = runCatching {
            val u = URI(text.trim())
            if (u.scheme == "pal") {
                if (u.host != "pair") return null
                val q = pairs(u.rawQuery)
                return of(q["url"] ?: return null, q)
            }
            if (u.path != "/app") return null
            of(text.substringBefore("/app"), pairs(u.rawFragment))
        }.getOrNull()

        private fun of(address: String, q: Map<String, String>): Pairing? {
            val url = serverUrl(address) ?: return null
            val ca = q["ca"]?.lowercase()?.also { if (!CA.matches(it)) return null }
            val token = q["token"]?.also { if (!TOKEN.matches(it)) return null }
            return Pairing(url, ca, token)
        }

        private fun pairs(raw: String?) = raw.orEmpty().split("&").filter { "=" in it }
            .associate { it.substringBefore("=") to URLDecoder.decode(it.substringAfter("="), "UTF-8") }
    }
}

/** `/app/version.json`: the app the server has. */
class Release(val code: Int, val name: String, val apk: String, val sha256: String, val notes: List<Pair<Int, String>>) {
    /** What changed since [own], newest first. */
    fun changes(own: Int) = notes.filter { it.first in (own + 1)..code }.map { it.second }

    companion object {
        fun parse(json: String) = JSONObject(json).run {
            val code = getInt("versionCode")
            val apk = getString("apk")
            require(apk.startsWith("/") && !apk.startsWith("//") && !apk.startsWith("/\\")) { "the update is outside the server" }
            val notes = optJSONArray("notes")?.let { a -> List(a.length()) { a.getJSONObject(it) } }.orEmpty().map { it.getInt("v") to it.getString("text") }
            Release(code, optString("versionName", "$code"), apk, getString("sha256").lowercase(), notes)
        }
    }
}

/** Why an update must not be installed, or null when it is this app from the same signer. */
fun apkProblem(ownPackage: String, ownSigners: Set<String>, apkPackage: String?, apkSigners: Set<String>) = when {
    apkPackage != ownPackage -> "it is a different app (${apkPackage ?: "unreadable"})"
    apkSigners.isEmpty() || apkSigners != ownSigners -> "it is not signed by the key this app was installed with"
    else -> null
}

/** Whether a link does something on the machine rather than open a place in pal, as `phoneLink` in phone.ts reads it. */
fun acts(link: String): Boolean {
    val (path, query) = link.substringAfter("://", "").let { it.substringBefore('?') to it.substringAfter('?', "") }
    val parts = path.split('/').filter { it.isNotEmpty() }
    return when (parts.firstOrNull()) {
        null, "show", "toggle", "open", "settings" -> false
        "bar" -> query.split('&').any { it.startsWith("action=") }
        else -> true
    }
}

private val outside = setOf("http", "https", "mailto", "tel", "sms", "geo", "spotify", "tg", "whatsapp")
/** Whether another app may be opened with [url]. */
fun opens(url: String) = url.substringBefore(':', "").lowercase() in outside

/** One of the widget's cards, as the server drew it (phone.rs). */
class Card(val label: String, val value: String, val sub: String?, val tint: String?, val icon: String?, val cover: String?, val progress: Double?, val link: String) {
    companion object {
        fun parse(json: String?): List<Card> = runCatching {
            val a = JSONObject(json!!).getJSONArray("cards")
            List(a.length()) { i ->
                a.getJSONObject(i).run {
                    fun s(k: String) = optString(k).ifEmpty { null }
                    Card(optString("label"), optString("value"), s("sub"), s("tint"), s("icon"), s("cover"), if (has("progress")) getDouble("progress") else null, getString("link"))
                }
            }
        }.getOrDefault(emptyList())
    }
}

/** How many cards fit under the search pill, and in how many columns. */
fun cardGrid(width: Int, height: Int): Pair<Int, Int> = (if (width >= 230) 2 else 1) to ((height - 60) / 74).coerceIn(0, 4)
