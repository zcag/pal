package io.github.zcag.pal

import android.content.Context
import android.webkit.CookieManager
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

object Net {
    fun get(c: Context, url: String) = call(c, url) { it.inputStream.bufferedReader().readText() }

    fun post(c: Context, url: String, body: String): String {
        val conn = open(c, url)
        try {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "text/plain; charset=utf-8")
            conn.outputStream.use { it.write(body.toByteArray()) }
            if (conn.responseCode != 200 && conn.responseCode != 422) error("HTTP ${conn.responseCode}")
            return (conn.errorStream ?: conn.inputStream).bufferedReader().readText()
        } finally {
            conn.disconnect()
        }
    }

    fun bytes(c: Context, url: String) = call(c, url) { it.inputStream.readBytes() }

    fun download(c: Context, url: String, to: File) =
        call(c, url) { conn -> conn.inputStream.use { i -> to.outputStream().use { i.copyTo(it) } } }

    private fun cookie(url: String) = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()

    private fun <T> call(c: Context, url: String, read: (HttpURLConnection) -> T): T {
        val conn = open(c, url)
        try {
            if (conn.responseCode !in 200..299) error("HTTP ${conn.responseCode}")
            return read(conn)
        } finally {
            conn.disconnect()
        }
    }

    fun open(c: Context, url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 10_000
        readTimeout = 30_000
        val anchor = Pin.decode(Prefs(c).pinFor(URL(url).host))
        if (this is HttpsURLConnection && anchor != null) sslSocketFactory = trusting { Pin.validates(it, anchor) }
        cookie(url)?.let { setRequestProperty("Cookie", it) }
    }

    /** Whether [server] answers and how its certificate stands with this phone, before anything is sent to it. */
    fun reach(server: String, trusted: X509Certificate?): Reach {
        val u = URL(server)
        val conn = u.openConnection() as HttpURLConnection
        conn.connectTimeout = 10_000
        conn.readTimeout = 10_000
        try {
            conn.responseCode
            return Reach.Ok
        } catch (e: SSLException) {
            if (conn !is HttpsURLConnection) return Reach.Down(e.message ?: "TLS failed")
        } catch (e: IOException) {
            return Reach.Down(e.message ?: e.javaClass.simpleName)
        } finally {
            conn.disconnect()
        }
        val chain = runCatching { Pin.chainOf(u.host, if (u.port > 0) u.port else 443) }
            .getOrElse { return Reach.Refused("the TLS handshake failed (${it.message ?: it.javaClass.simpleName})") }
        val leaf = chain.firstOrNull() ?: return Reach.Refused("it sent no certificate")
        Pin.wrongName(leaf, u.host)?.let { return Reach.Refused(it) }
        if (runCatching { leaf.checkValidity() }.isFailure) return Reach.Refused("its certificate is not valid today (valid ${Pin.day(leaf.notBefore)} to ${Pin.day(leaf.notAfter)})")
        if (trusted != null && Pin.validates(chain, trusted)) return Reach.Ok
        return Reach.Untrusted(caFor(server, chain) ?: chain.last(), replaces = trusted != null)
    }

    fun caFor(server: String, chain: List<X509Certificate>): X509Certificate? = casAt(server, chain).firstOrNull { Pin.validates(chain, it) }

    /** The server's /app/ca.crt, from the connection that presents this chain. It proves nothing by itself: callers check it. */
    fun casAt(server: String, chain: List<X509Certificate>): List<X509Certificate> = runCatching {
        val conn = URL("$server/app/ca.crt").openConnection() as HttpsURLConnection
        conn.connectTimeout = 10_000
        conn.readTimeout = 10_000
        conn.sslSocketFactory = trusting { it.firstOrNull()?.encoded?.contentEquals(chain[0].encoded) == true }
        try {
            if (conn.responseCode != 200) return emptyList()
            Pin.parseAll(conn.inputStream.readBytes())
        } finally {
            conn.disconnect()
        }
    }.getOrDefault(emptyList())

    private fun trusting(accept: (List<X509Certificate>) -> Boolean) = factory(trustManager(accept))

    private fun trustManager(accept: (List<X509Certificate>) -> Boolean): X509TrustManager {
        val system = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(null as KeyStore?) }.trustManagers.filterIsInstance<X509TrustManager>().first()
        return Pin.trustManager(system, accept)
    }

    private fun factory(tm: X509TrustManager): SSLSocketFactory =
        SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory
}

sealed class Reach {
    data object Ok : Reach()
    class Untrusted(val anchor: X509Certificate, val replaces: Boolean) : Reach()
    class Refused(val why: String) : Reach()
    class Down(val why: String) : Reach()
}
