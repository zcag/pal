package io.github.zcag.pal

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Bundle
import android.speech.RecognizerIntent
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat.Type
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * pal over whatever is in front: the search widget's box, a card's or a tile's popover. It steps back
 * instead of finishing, so its page is there the next time without loading.
 */
open class Over : MainActivity() {
    override val over = true
    override val path = "/?over"
    /** The box drawn until the page is there, so typing starts with the tap. */
    private var box: View? = null
    private var typed: EditText? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (prefs.server == null) {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            finish()
        }
    }

    override fun route(i: Intent) {
        super.route(i)
        if (!ready && i.action == SEARCH && !i.getBooleanExtra(LISTEN, false)) box()
    }

    private fun box() {
        if (box != null) return
        val look = Look.of(this)
        val k = Ui(this, look)
        val field = EditText(this).apply {
            background = null
            setHint(R.string.search)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setTextColor(look.fg)
            setHintTextColor(look.muted)
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }
        val pill = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(k.dp(16), 0, k.dp(16), 0)
            background = k.shape(look.bg, radius = 26)
            addView(ImageView(context).apply { setImageResource(R.drawable.mark) }, k.dp(26), k.dp(26))
            addView(field, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = k.dp(10) })
        }
        box = pill
        typed = field
        root.addView(pill, FrameLayout.LayoutParams(MATCH_PARENT, k.dp(56), Gravity.TOP).apply { setMargins(k.dp(8), k.dp(8), k.dp(8), 0) })
        field.requestFocus()
        WindowCompat.getInsetsController(window, field).show(Type.ime())
    }

    override fun ready() {
        val text = typed?.text?.toString().orEmpty()
        if (box != null) waiting = "search" to JSONObject().apply { if (text.isNotEmpty()) put("text", text) }
        super.ready()
        val b = box ?: return
        box = null
        typed = null
        b.postDelayed({ root.removeView(b) }, 260)
    }

    override fun unanswered(why: String, refused: Boolean) {
        box?.let(root::removeView)
        box = null
        typed = null
        super.unanswered(why, refused)
    }

    override fun paint() {
        super.paint()
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        web?.setBackgroundColor(Color.TRANSPARENT)
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        window.attributes = window.attributes.apply { dimAmount = .45f }
    }

    override fun leave() {
        web?.let { WindowCompat.getInsetsController(window, it).hide(Type.ime()) }
        moveTaskToBack(true)
    }
}

/** A text selected or shared in another app: its own window each time, since the answer goes back to whoever asked. */
class OverText : Over() {
    private var editable = false

    override fun route(i: Intent) {
        val text = (i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: i.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString()?.trim()
        if (text.isNullOrEmpty()) return finish()
        editable = i.action == Intent.ACTION_PROCESS_TEXT && !i.getBooleanExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false)
        tell("text", JSONObject().put("text", text.take(20_000)).put("editable", editable), wait = true)
    }

    override fun replace(text: String) {
        if (!editable) return super.replace(text)
        setResult(RESULT_OK, Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, text))
        finish()
    }

    override fun leave() = finish()
}

/** What an icon, a widget or a tile leads to: a link that acts is run where nothing shows, the rest opens over what is in front. */
class Go : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val link = intent.data?.toString().orEmpty()
        if (acts(link)) Run.link(applicationContext, link) else startActivity(open(this, link))
        finish()
    }

    companion object {
        fun to(c: Context, link: String): Intent = Intent(Intent.ACTION_VIEW, Uri.parse(link), c, Go::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        /** Settings are the app's own pages; everything else fits over what is in front. */
        fun open(c: Context, link: String): Intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(link), c, if (link.startsWith("pal://settings")) MainActivity::class.java else Over::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/** Runs a link on the machine and does the phone's part of the answer (phone.rs `run`). */
object Run {
    fun link(c: Context, link: String, then: () -> Unit = {}) = thread {
        val r = runCatching { JSONObject(Net.post(c, "${Prefs(c).server ?: error("pal is not connected")}/__pal/run", link)) }
        ItemWidget.refresh(c)
        c.mainExecutor.execute {
            r.onSuccess { answer(c, it) }.onFailure { say(c, "pal did not answer: ${it.message}") }
            then()
        }
    }

    private fun answer(c: Context, r: JSONObject) {
        fun s(k: String) = r.optString(k).takeIf { it.isNotEmpty() && !r.isNull(k) }
        s("copy")?.let { copyTo(c, it) }
        s("say")?.let { say(c, it) } ?: s("copy")?.let { say(c, "Copied") }
        val at = s("link")?.let { Go.open(c, it) }
            ?: r.optJSONArray("open")?.optString(0)?.takeIf(::opens)?.let { Intent(Intent.ACTION_VIEW, Uri.parse(it)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        if (at != null) runCatching { c.startActivity(at) }.onFailure { say(c, "No app on this phone opens that") }
    }

    fun say(c: Context, text: String) = Toast.makeText(c, text, Toast.LENGTH_SHORT).show()
}

/** The phone's own speech recogniser, what it hears typed as a search. */
object Mic {
    const val REQUEST = 8
    private val ask = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)

    fun there(c: Context) = ask.resolveActivity(c.packageManager) != null

    @Suppress("DEPRECATION")
    fun listen(a: Activity) = runCatching { a.startActivityForResult(ask, REQUEST) }.onFailure { Run.say(a, "This phone has no voice input") }

    fun heard(data: Intent?) = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
}
