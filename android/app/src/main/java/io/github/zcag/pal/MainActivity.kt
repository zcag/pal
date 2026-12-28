package io.github.zcag.pal

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewTreeObserver
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONObject
import kotlin.concurrent.thread

/** pal's page from the machine it runs on, and the few things only an app can do for it (Bridge.kt). */
open class MainActivity : Activity() {
    companion object {
        const val LISTEN = "listen"
        const val FULL = "full"
        private val open = mutableSetOf<MainActivity>()
        /** An event to every page that is up: the app's and the one over other apps. */
        fun tellAll(event: String, value: Any) = open.forEach { it.tell(event, value) }
        const val SEARCH = "io.github.zcag.pal.SEARCH"
        private const val FILE = 7
        private const val COOKIE_AGE = 400 * 24 * 3600
        /** The page of an app left this long ago is loaded anew: what it showed is old, and pal may have changed. */
        private const val OLD = 12 * 3600_000L

        /** The search box over whatever is in front, or with [listen] the microphone first. */
        fun search(c: Context, listen: Boolean = false): Intent = Intent(SEARCH, null, c, Over::class.java).putExtra(LISTEN, listen).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** Whether it is the small window over other apps ([Over]), and the page it shows. */
    protected open val over = false
    protected open val path = "/"
    protected lateinit var prefs: Prefs
    protected lateinit var root: FrameLayout
    protected var web: WebView? = null
    protected var ready = false
    /** What the page is told once it listens: the last thing asked for wins. */
    protected var waiting: Pair<String, Any>? = null
    private var painted = false
    private var failed = false
    private var offline: View? = null
    private var connecting: View? = null
    private var picked: ValueCallback<Array<Uri>>? = null
    private val accepted = mutableSetOf<String>()
    private val ui = Handler(Looper.getMainLooper())
    private val retry = Runnable { if (failed) { failed = false; web?.reload() } }
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { ui.postDelayed(retry, 800) }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        open += this
        WindowCompat.setDecorFitsSystemWindows(window, false)
        prefs = Prefs(this)
        root = FrameLayout(this)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, all -> inset(all) }
        if (!over) holdSplash()
        paint()
        Updater.watch(this)
        Keep.schedule(this)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        if (prefs.server != null) browse() else if (!over) setup()
        if (state == null) route(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        route(intent)
    }

    override fun onStart() {
        super.onStart()
        val left = prefs.seenAt?.toLongOrNull() ?: 0
        if (!over && web != null && ready && System.currentTimeMillis() - left > OLD && left > 0) web?.reload()
        web?.onResume()
        if (!over && Updater.due(this)) Updater.check(this)
    }

    override fun onStop() {
        super.onStop()
        prefs.seenAt = "${System.currentTimeMillis()}"
        web?.onPause()
        CookieManager.getInstance().flush()
        thread { CardsWidget.refresh(applicationContext); ItemWidget.refresh(applicationContext) }
    }

    override fun onDestroy() {
        open -= this
        runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
        ui.removeCallbacksAndMessages(null)
        Updater.watch(null)
        web?.destroy()
        super.onDestroy()
    }

    /** Back is the page's own: a sheet, a palette, a Settings page. From the root pal steps aside and stays as it is. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = web
        when {
            connecting != null && prefs.server != null -> { root.removeView(connecting); connecting = null }
            // The page keeps a history entry per layer; WebView's own back skips the ones made without a touch.
            w != null && offline == null -> w.evaluateJavascript("!!history.state && (history.back(), true)") {
                if (it != "true") { if (w.canGoBack()) w.goBack() else leave() }
            }
            else -> leave()
        }
    }

    /** From the root: the app steps aside and stays as it is. */
    open fun leave() { moveTaskToBack(true) }

    // ---- what opened the app -----------------------------------------------

    protected open fun route(i: Intent) {
        val link = i.data?.takeIf { it.scheme == "pal" }?.toString()
        when {
            link != null && link.startsWith("pal://pair") -> {
                val p = Pairing.parse(link) ?: return Toast.makeText(this, "That link does not name a pal", Toast.LENGTH_LONG).show()
                if (p.url == prefs.server && p.token == null) return
                Ui(this).ask("Connect to ${p.host}?", "pal on this phone will use the machine at ${p.url}. Go on only if you opened this link yourself.", "Connect") { connect(p) }
            }
            link != null -> tell("link", link, wait = true)
            i.action == SEARCH -> tell("search", JSONObject().put("listen", i.getBooleanExtra(LISTEN, false)), wait = true)
            // Any app can start this one: only Settings, on the server itself.
            i.getStringExtra(FULL)?.startsWith("/?settings") == true -> prefs.server?.let { web?.loadUrl("$it${i.getStringExtra(FULL)}") }
        }
    }

    /** The page listens now. */
    open fun ready() {
        if (!ready) web?.clearHistory() // a Settings page before it; not the layers opened since
        ready = true
        waiting?.let { (event, value) -> waiting = null; tell(event, value) }
    }

    /** An event for the page (`onApp` in phone.ts); with [wait], kept until it listens. */
    fun tell(event: String, value: Any, wait: Boolean = false) {
        if (!ready && wait) {
            waiting = event to value
            // Settings is a page of its own and hears none of these: back to the panel, which does.
            if (web?.url?.let(Uri::parse)?.getQueryParameter("settings") != null) prefs.server?.let { web?.loadUrl("$it$path") }
            return
        }
        web?.evaluateJavascript("window.palPhone?.(${JSONObject.quote(event)}, ${if (value is String) JSONObject.quote(value) else value})", null)
    }

    // ---- what the page asks for ----------------------------------------------

    fun haptic(kind: String) {
        root.performHapticFeedback(if (kind == "confirm" && Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK)
    }

    fun copy(text: String) = copyTo(this, text)

    /** What a pick pastes: nothing was selected here, so it is copied. */
    open fun replace(text: String) {
        copy(text)
        Run.say(applicationContext, "Copied")
    }

    /** One of pal's pages in the app itself, from the window over other apps. */
    fun full(path: String) {
        startActivity(Intent(this, MainActivity::class.java).putExtra(FULL, path).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        leave()
    }

    fun keyboard() {
        val w = web ?: return
        w.requestFocus()
        w.postDelayed({ WindowCompat.getInsetsController(window, w).show(Type.ime()) }, 60)
    }

    fun openOutside(url: String) {
        if (!opens(url)) return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.onFailure { Toast.makeText(this, "No app on this phone opens that", Toast.LENGTH_LONG).show() }
    }

    // ---- connecting ------------------------------------------------------------

    fun setup(status: String? = null) {
        val k = Ui(this)
        val say = k.column(10)
        val field = k.field("pal.example or 100.64.0.1:7373").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            prefs.server?.let { setText(it) }
        }
        val go = { typed(k, field, say) }
        field.setOnEditorActionListener { _, _, _ -> go(); true }
        connecting?.let(root::removeView)
        connecting = k.screen(
            k.mark(),
            k.title("Connect to your pal"),
            k.text("On the computer pal runs on, open Settings › General › Remote and show the code under On your phone."),
            k.button("Scan the code", primary = true) { scan() },
            k.text("or enter its address", 14f),
            field,
            k.button("Connect") { go() },
            say,
            prefs.server?.let { k.button("Stay with ${Uri.parse(it).host}") { root.removeView(connecting); connecting = null } },
        ).also { root.addView(it, MATCH_PARENT, MATCH_PARENT) }
        painted = true
        status?.let { say.addView(k.note("It did not connect", it)) }
    }

    private fun scan() = IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setPrompt("The code in pal's Settings").setBeepEnabled(false).setOrientationLocked(false).initiateScan()

    private fun typed(k: Ui, field: EditText, say: LinearLayout) {
        val given = Pairing.parse(field.text.toString())
        val url = given?.url ?: serverUrl(field.text.toString()) ?: return run { field.error = "An address, like pal.example" }
        WindowCompat.getInsetsController(window, field).hide(Type.ime())
        say.removeAllViews()
        say.addView(k.text("Looking for ${Uri.parse(url).host}"))
        connect(given ?: Pairing(url, null, null)) { view ->
            say.removeAllViews()
            view?.let(say::addView)
            say.post { say.requestRectangleOnScreen(Rect(0, 0, say.width, say.height)) }
        }
    }

    /** Checks who answers at the address before anything is sent there, then moves in. [say] shows what stands in the way. */
    private fun connect(p: Pairing, say: ((View?) -> Unit)? = null) {
        val stop = { title: String, why: String -> val k = Ui(this); if (say != null) say(k.note(title, why)) else k.ask(title, why, null) }
        thread {
            val r = Net.reach(p.url, Pin.decode(prefs.pinFor(p.host)))
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                when (r) {
                    Reach.Ok -> move(p, prefs.pinFor(p.host)?.let { "${p.host} $it" })
                    is Reach.Down -> stop("${p.host} did not answer", "${r.why}. If you reach it over Tailscale, check that Tailscale is on.")
                    is Reach.Refused -> stop("Not connected", "${r.why.replaceFirstChar { it.uppercase() }}. Nothing was sent to it.")
                    is Reach.Untrusted -> {
                        val print = sha256(r.anchor.encoded)
                        val pin = "${p.host} ${Pin.encode(r.anchor)}"
                        if (p.ca == print) return@runOnUiThread move(p, pin)
                        if (p.ca != null) return@runOnUiThread stop("Certificate does not match", "${p.host} answered with a certificate the code does not name, so nothing was sent to it.")
                        val k = Ui(this)
                        val note = k.note(if (r.replaces) "Its certificate authority changed" else "A private certificate",
                            "This phone can't check ${p.host} by itself. Trust it only if this is your own authority; scanning the code in Settings checks it for you.",
                            "${r.anchor.subjectX500Principal.name}\n${pretty(print)}")
                        val trust = k.button("Trust it and connect") { move(p, pin) }
                        if (say != null) say(k.column(10, note, trust)) else setup("Its certificate is a private one. Enter the address to look at it, or scan the code in Settings.")
                    }
                }
            }
        }
    }

    private fun move(p: Pairing, pin: String?) {
        prefs.server = p.url
        prefs.pin = pin
        prefs.cards = null
        prefs.cardsTag = null
        accepted.clear()
        connecting?.let(root::removeView)
        connecting = null
        val token = p.token ?: return browse()
        CookieManager.getInstance().setCookie(p.url, "pal_token=$token; Path=/; Max-Age=$COOKIE_AGE; HttpOnly; SameSite=Strict") { browse() }
    }

    // ---- the page ----------------------------------------------------------------

    private fun browse() {
        val server = prefs.server ?: return setup()
        web?.let { root.removeView(it); it.destroy() }
        ready = false
        answered()
        val w = WebView(this)
        web = w
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            textZoom = 100
            userAgentString = "$userAgentString PalApp/${BuildConfig.VERSION_CODE}"
        }
        w.overScrollMode = View.OVER_SCROLL_NEVER
        w.isVerticalScrollBarEnabled = false
        w.isHapticFeedbackEnabled = false
        bridge(w, server)
        w.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) { ready = false }

            override fun onPageCommitVisible(view: WebView, url: String) {
                painted = true
                if (!failed) answered()
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) = certificate(handler, error)

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) unanswered(error.description.toString())
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                // pal restarting behind its proxy; a 401 is pal's own page, which asks for the token.
                if (request.isForMainFrame && response.statusCode >= 500) unanswered("HTTP ${response.statusCode}")
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                if (request.url.host == Uri.parse(server).host) Apps.icon(this@MainActivity, request.url.path) else null

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val own = Uri.parse(server)
                if (!request.isForMainFrame || (request.url.host == own.host && request.url.port == own.port)) return false
                openOutside(request.url.toString())
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (view === web) browse()
                return true
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picked?.onReceiveValue(null)
                picked = callback
                runCatching { @Suppress("DEPRECATION") startActivityForResult(params.createIntent(), FILE) }.onFailure { picked = null; return false }
                return true
            }
        }
        root.addView(w, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        paint()
        w.loadUrl("$server$path")
    }

    private fun bridge(w: WebView, server: String) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        val origins = bridgeOrigins(server)
        val gate = Gate(Bridge(this))
        runCatching { WebViewCompat.addDocumentStartJavaScript(w, gate.startScript(origins), origins) }.onSuccess { w.addJavascriptInterface(gate, Gate.NAME) }
    }

    /** A certificate this phone can't check: accepted when the authority trusted at connecting signed it for this host. */
    private fun certificate(handler: SslErrorHandler, error: SslError) {
        val url = Uri.parse(error.url)
        val host = url.host.orEmpty()
        val leaf = error.certificate.x509Certificate
        val main = host == Uri.parse(prefs.server.orEmpty()).host
        val refuse = { why: String -> handler.cancel(); if (main) unanswered(why, refused = true) }
        val pin = Pin.decode(prefs.server?.let { prefs.pinFor(Uri.parse(it).host) })
        if (leaf == null || pin == null) return refuse("its certificate is not one this phone trusts")
        Pin.wrongName(leaf, host)?.let { return refuse(it) }
        if (runCatching { leaf.checkValidity() }.isFailure) return refuse("its certificate is not valid today")
        val key = "$host ${sha256(leaf.encoded)}"
        if (key in accepted) return handler.proceed()
        thread {
            val chain = runCatching { Pin.chainOf(host, if (url.port > 0) url.port else 443) }.getOrDefault(emptyList())
            val ok = chain.firstOrNull()?.encoded?.contentEquals(leaf.encoded) == true && Pin.validates(chain, pin)
            runOnUiThread { if (ok) { accepted += key; handler.proceed() } else refuse("its certificate is not from the authority you trusted") }
        }
    }

    // ---- no answer -------------------------------------------------------------

    protected open fun unanswered(why: String, refused: Boolean = false) {
        failed = true
        painted = true
        ui.removeCallbacks(retry)
        ui.postDelayed(retry, 8_000)
        if (offline != null) return
        val k = Ui(this)
        val host = Uri.parse(prefs.server.orEmpty()).host
        val tailscale = packageManager.getLaunchIntentForPackage("com.tailscale.ipn")?.takeIf { !refused }
        offline = k.screen(
            k.mark(),
            k.title(if (refused) "Not connected" else "$host is not answering"),
            k.text(if (refused) "$host answered, but $why. Nothing was sent to it." else "It may be asleep, or this phone away from its network. pal opens by itself when it answers."),
            k.button("Try again", primary = true) { ui.removeCallbacks(retry); retry.run() },
            tailscale?.let { t -> k.button("Open Tailscale") { startActivity(t) } },
            k.button("Change machine") { setup() },
        ).also { root.addView(it, if (web == null) 0 else 1, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }
    }

    private fun answered() {
        failed = false
        ui.removeCallbacks(retry)
        val gone = offline ?: return
        offline = null
        gone.animate().alpha(0f).setDuration(160).withEndAction { root.removeView(gone) }
    }

    // ---- the window -----------------------------------------------------------------

    /** The launch screen stays until the page has drawn, so nothing flashes between them; a slow answer does not hold it for long. */
    private fun holdSplash() {
        val until = SystemClock.uptimeMillis() + 1800
        root.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                if (!painted && SystemClock.uptimeMillis() < until) { ui.postDelayed({ root.invalidate() }, 32); return false }
                root.viewTreeObserver.removeOnPreDrawListener(this)
                return true
            }
        })
    }

    /** The bars and the keyboard are the window's; the page fills the rest, down to under the gesture bar, which it is told of (`safe-area-inset-bottom`). */
    private fun inset(all: WindowInsetsCompat): WindowInsetsCompat {
        val bars = all.getInsets(Type.systemBars() or Type.displayCutout())
        val keys = all.getInsets(Type.ime()).bottom
        // Buttons to tap, not the gesture bar: nothing goes under those.
        val buttons = all.getInsets(Type.tappableElement()).bottom
        root.setPadding(bars.left, bars.top, bars.right, maxOf(keys, buttons))
        val left = Insets.of(0, 0, 0, if (keys > 0 || buttons > 0) 0 else bars.bottom)
        for (v in listOfNotNull(offline, connecting)) v.setPadding(0, 0, 0, left.bottom)
        return WindowInsetsCompat.Builder().setInsets(Type.systemBars(), left).setInsets(Type.navigationBars(), left).build()
    }

    open fun paint() {
        val look = Look.of(this)
        window.setBackgroundDrawable(ColorDrawable(look.bg))
        web?.setBackgroundColor(look.bg)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !look.dark
            isAppearanceLightNavigationBars = !look.dark
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        if (request == FILE) {
            picked?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data))
            picked = null
            return
        }
        if (request == Mic.REQUEST) return Mic.heard(data)?.let { tell("search", JSONObject().put("text", it), wait = true) } ?: Unit
        val text = IntentIntegrator.parseActivityResult(request, result, data)?.contents ?: return
        val p = Pairing.parse(text) ?: serverUrl(text)?.let { Pairing(it, null, null) }
        if (p == null) setup("That code is not from pal's Settings.") else connect(p)
    }
}

fun copyTo(c: Context, text: String) = c.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("pal", text))
