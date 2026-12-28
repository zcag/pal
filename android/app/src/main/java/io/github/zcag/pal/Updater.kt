package io.github.zcag.pal

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import kotlin.concurrent.thread

/**
 * The app's own updates (docs/android.md): the server names the newest build in `/app/version.json`, it is downloaded
 * and checked (the hash, this package, the key this app was installed with), and it goes in when someone taps Update,
 * or by itself while pal is out of sight, where Android lets an app update itself.
 */
object Updater {
    private const val EVERY = 3 * 3600_000L
    private var busy: String? = null
    private var why: String? = null
    private var screen: WeakReference<MainActivity>? = null

    /** Whether an update can go in without a question: Android 12 on, once installing from pal was allowed. */
    private fun quiet(c: Context) = Build.VERSION.SDK_INT >= 31 && c.packageManager.canRequestPackageInstalls()

    fun watch(a: MainActivity?) { screen = a?.let { WeakReference(it) } }

    private fun apk(c: Context, r: Release) = File(c.filesDir, "update/pal-${r.code}.apk")

    /** The build that is downloaded and newer than this one. */
    private fun waiting(c: Context) = runCatching { Release.parse(Prefs(c).release!!) }.getOrNull()?.takeIf { it.code > BuildConfig.VERSION_CODE && apk(c, it).exists() }

    /** `AppUpdate` in phone.ts. */
    fun state(c: Context): JSONObject {
        val r = waiting(c)
        val o = JSONObject().put("state", busy ?: if (r != null) "ready" else if (why != null) "failed" else "none").put("quiet", quiet(c))
        r?.let { o.put("version", it.name).put("notes", JSONArray(it.changes(BuildConfig.VERSION_CODE))) }
        return if (r == null && why != null) o.put("why", why) else o
    }

    private fun told(c: Context, doing: String?, failed: String? = null) {
        busy = doing
        why = failed
        screen?.get()?.let { a -> a.runOnUiThread { a.tell("update", state(c)) } }
    }

    fun due(c: Context) = System.currentTimeMillis() - (Prefs(c).checkedAt?.toLongOrNull() ?: 0) > EVERY

    fun check(c: Context) { thread { checkNow(c.applicationContext) } }

    @Synchronized fun checkNow(c: Context) {
        val p = Prefs(c)
        val server = p.server ?: return
        told(c, "checking")
        runCatching {
            val json = Net.get(c, "$server/app/version.json")
            p.checkedAt = "${System.currentTimeMillis()}"
            val r = Release.parse(json)
            if (r.code <= BuildConfig.VERSION_CODE) return@runCatching clear(c)
            val to = apk(c, r)
            if (!to.exists() || sha256(to) != r.sha256) {
                told(c, "loading")
                clear(c)
                to.parentFile!!.mkdirs()
                val part = File(to.path + ".part")
                Net.download(c, server + r.apk, part)
                if (sha256(part) != r.sha256) error("the download is damaged")
                problem(c, part)?.let { error(it) }
                part.renameTo(to)
            }
            p.release = json
        }.fold({ told(c, null) }, {
            Log.w("pal", "update check", it)
            // A server that hands out no app has none to miss.
            told(c, null, it.message?.takeUnless { m -> m == "HTTP 404" })
        })
    }

    private fun clear(c: Context) { File(c.filesDir, "update").listFiles()?.forEach { it.delete() } }

    private fun problem(c: Context, apk: File): String? {
        val pm = c.packageManager
        fun signers(p: PackageInfo?) = p?.signingInfo?.apkContentsSigners.orEmpty().map { sha256(it.toByteArray()) }.toSet()
        val got = pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES)
        return apkProblem(c.packageName, signers(pm.getPackageInfo(c.packageName, PackageManager.GET_SIGNING_CERTIFICATES)), got?.packageName, signers(got))
    }

    /** Installs what waits. Not [asked]: only without a question, and once per build when Android has one after all. */
    fun install(c: Context, asked: Boolean) {
        val r = waiting(c) ?: return
        if (!asked && (!quiet(c) || Prefs(c).askedFor == "${r.code}")) return
        thread {
            runCatching {
                val file = apk(c, r)
                if (sha256(file) != r.sha256) { file.delete(); error("the download is damaged") }
                val installer = c.packageManager.packageInstaller
                installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
                val id = installer.createSession(PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(c.packageName)
                    setSize(file.length())
                    if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                })
                installer.openSession(id).use { s ->
                    s.openWrite("pal", 0, file.length()).use { o -> file.inputStream().use { it.copyTo(o) }; s.fsync(o) }
                    val back = Intent(c, Installed::class.java).putExtra("asked", asked).putExtra("code", r.code)
                    s.commit(PendingIntent.getBroadcast(c, id, back, PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0).intentSender)
                }
            }.onFailure { Log.w("pal", "install", it); told(c, null, it.message) }
        }
    }

    /** What Android said about an install. */
    class Installed : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
            if (status == PackageInstaller.STATUS_SUCCESS) return
            if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Log.w("pal", "install failed: ${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                return told(c, null, i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE))
            }
            if (!i.getBooleanExtra("asked", false)) { Prefs(c).askedFor = "${i.getIntExtra("code", 0)}"; return }
            @Suppress("DEPRECATION") val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
            runCatching { c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
