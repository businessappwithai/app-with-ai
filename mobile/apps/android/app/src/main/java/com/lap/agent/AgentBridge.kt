package com.lap.agent

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Part II §59 — the JNI/JS boundary.
 *
 * Everything crossing this bridge is a string, and everything is bounded: the JS side wraps each
 * call in `withTimeout` (I-9), and the native side never blocks the WebView thread. The bridge
 * exposes capability *probes* so the platform can pick its fallback before it needs one, which is
 * what keeps a device without model weights usable (I-13).
 *
 * The probes are deliberately narrow — `asrAvailable`, `asrStreamingAvailable`, `ttsAvailable` —
 * because on a real device they genuinely differ: a phone with no ASR model still speaks, and a
 * phone whose user denied the microphone still does everything except listen. A single
 * "speech works" flag makes the JS side promise a capability the device does not have.
 */
class AgentBridge(
    private val context: Context,
    private val webView: WebView,
    /** ADR-0012. Lazy so a device whose Keystore is broken still boots (I-13). */
    private val deviceKeys: Lazy<DeviceKeyStore> = lazy { DeviceKeyStore.forContext(context) },
    /** Part II §89. Null when the build has no issuer configured; sign-in is then not offered. */
    private val auth: AuthSession? = null,
    /** Token and issuer calls block on the network; they never run on the WebView's thread (I-9). */
    private val io: Executor = Executors.newSingleThreadExecutor(),
) {
    private val microphoneGranted = AtomicBoolean(false)
    private val ttsReady = AtomicBoolean(false)
    private val modelRuntime = NativeModelRuntime(context)
    private val recognizer = PlatformSpeechRecognizer(context)
    private var tts: TextToSpeech? = null

    /**
     * Records the microphone permission decision. Denied is a supported state, not an error: the
     * app keeps working through typed input (I-13).
     */
    fun setMicrophoneGranted(granted: Boolean) {
        microphoneGranted.set(granted)
        if (tts == null) {
            tts = TextToSpeech(context) { status ->
                val ok = status == TextToSpeech.SUCCESS
                if (ok) tts?.language = Locale.getDefault()
                ttsReady.set(ok)
            }
        }
    }

    fun microphonePermitted(): Boolean = microphoneGranted.get()

    // ---------------------------------------------------------------- model

    @JavascriptInterface
    fun modelAvailable(): Boolean = modelRuntime.isLoaded()

    /**
     * Blocking generation on the native runtime. Called from the WebView's JS thread, so it hands
     * off immediately and resolves through a callback the JS side awaits.
     */
    @JavascriptInterface
    fun modelGenerate(requestJson: String, callbackId: String) {
        val request = JSONObject(requestJson)
        modelRuntime.generate(
            prompt = request.optString("prompt"),
            system = request.optString("system", ""),
            maxTokens = request.optInt("maxTokens", 256),
            temperature = request.optDouble("temperature", 0.2).toFloat(),
        ) { result ->
            resolve(callbackId, result)
        }
    }

    // ---------------------------------------------------------------- data protection

    /**
     * ADR-0012 — the key that seals sensitive columns, base64, or "" when this device cannot supply
     * one. The JS side then stores unsealed and discloses it rather than failing to start.
     */
    @JavascriptInterface
    fun deviceKey(): String = deviceKeys.value.dataKeyBase64() ?: ""

    /** Remote wipe / sign-out: destroys the key so sealed data is unreadable. */
    @JavascriptInterface
    fun wipeDeviceKey(): Boolean = deviceKeys.value.destroy()

    // ---------------------------------------------------------------- sign-in

    @JavascriptInterface
    fun signInAvailable(): Boolean = auth != null

    @JavascriptInterface
    fun signedIn(): Boolean = auth?.isSignedIn() ?: false

    /**
     * Opens the issuer's login page in the system browser (RFC 8252). The result comes back through
     * [completeSignIn] when the browser redirects to the app, and reaches JS as an auth event.
     */
    @JavascriptInterface
    fun startSignIn(): Boolean {
        val session = auth ?: return false
        val url = session.beginSignIn()
        webView.post {
            try {
                context.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            } catch (e: ActivityNotFoundException) {
                emitAuth("error", "no browser is installed to sign in with")
            }
        }
        return true
    }

    /** Resolves `{status: token|signed_out|unavailable, token?, expiresAt?}`; refreshes when due. */
    @JavascriptInterface
    fun accessToken(callbackId: String) {
        val session = auth
        if (session == null) {
            resolve(callbackId, JSONObject().put("status", "signed_out").toString())
            return
        }
        io.execute {
            val payload = when (val r = session.accessToken()) {
                is TokenResult.Token ->
                    JSONObject().put("status", "token").put("token", r.accessToken).put("expiresAt", r.expiresAtMs)
                TokenResult.SignedOut -> JSONObject().put("status", "signed_out")
                TokenResult.Unavailable -> JSONObject().put("status", "unavailable")
            }
            resolve(callbackId, payload.toString())
        }
    }

    @JavascriptInterface
    fun signOut(callbackId: String) {
        io.execute {
            auth?.signOut()
            resolve(callbackId, "ok")
        }
    }

    /** Called by the activity with the redirect the browser delivered; not exposed to JS. */
    fun completeSignIn(redirect: String) {
        val session = auth ?: return
        io.execute {
            when (val outcome = session.completeSignIn(redirect)) {
                SignInOutcome.SignedIn -> emitAuth("signed_in", "")
                is SignInOutcome.Failed -> emitAuth("error", outcome.reason)
            }
        }
    }

    // ---------------------------------------------------------------- telephony

    /**
     * Part II §137 — the number of the call that just came in, handed over exactly once.
     *
     * `AgentCallScreeningService` records it; the session that starts next adopts it as its
     * subject, so the caller's memory scope is warm before the first word (Part II §14, §131).
     * Empty means no pending call, which is the ordinary case.
     */
    @JavascriptInterface
    fun pendingCaller(): String = CallerContext.consume() ?: ""

    // ---------------------------------------------------------------- speech probes

    /** True when *some* part of the speech stack is usable; see the finer probes below. */
    @JavascriptInterface
    fun speechAvailable(): Boolean = asrAvailable() || asrStreamingAvailable() || ttsAvailable()

    /** The buffered JNI path: needs the microphone and a loaded ASR model. */
    @JavascriptInterface
    fun asrAvailable(): Boolean = microphoneGranted.get() && SpeechRuntime.isLoaded()

    /** The platform path: needs the microphone and a recognition service on the device. */
    @JavascriptInterface
    fun asrStreamingAvailable(): Boolean = microphoneGranted.get() && recognizer.isAvailable()

    @JavascriptInterface
    fun ttsAvailable(): Boolean = ttsReady.get()

    // ---------------------------------------------------------------- speech

    @JavascriptInterface
    fun asrTranscribe(pcmBase64: String, callbackId: String) {
        SpeechRuntime.transcribe(context, pcmBase64) { text -> resolve(callbackId, text) }
    }

    /**
     * Streaming recognition. Partials and the final transcript arrive as events rather than as a
     * single resolved call, because the UI shows the hypothesis while the user is still speaking
     * (Part II §56) — and because only the final transcript may become a turn.
     */
    @JavascriptInterface
    fun asrStart(languageTag: String) {
        recognizer.start(languageTag, object : PlatformSpeechRecognizer.Events {
            override fun onPartial(text: String) = emitSpeech("partial", text)
            override fun onFinal(text: String) = emitSpeech("final", text)
            override fun onError(code: String) = emitSpeech("error", code)
            override fun onEnd() = emitSpeech("end", "")
        })
    }

    /** Ends the utterance; the engine still delivers whatever it heard. */
    @JavascriptInterface
    fun asrStop() {
        recognizer.stop()
    }

    /** Abandons the utterance — the user tapped the microphone off. */
    @JavascriptInterface
    fun asrCancel() {
        recognizer.cancel()
    }

    /** Playback stays native: audio never crosses the bridge (Part II §55). */
    @JavascriptInterface
    fun ttsSpeak(text: String, callbackId: String) {
        val engine = tts
        if (engine == null || !ttsReady.get()) {
            resolve(callbackId, "")
            return
        }
        engine.speak(text, TextToSpeech.QUEUE_ADD, null, callbackId)
        resolve(callbackId, "ok")
    }

    /** Part II §57 — barge-in: stop speaking the moment the caller starts. */
    @JavascriptInterface
    fun ttsCancel() {
        tts?.stop()
    }

    // ---------------------------------------------------------------- plumbing

    private fun resolve(callbackId: String, value: String) {
        val payload = JSONObject().put("id", callbackId).put("value", value).toString()
        webView.post {
            webView.evaluateJavascript("window.__lapResolve && window.__lapResolve($payload);", null)
        }
    }

    private fun emitSpeech(kind: String, text: String) {
        val payload = JSONObject().put("kind", kind).put("text", text).toString()
        webView.post {
            webView.evaluateJavascript(
                "window.__lapSpeechEvent && window.__lapSpeechEvent($payload);",
                null,
            )
        }
    }

    private fun emitAuth(kind: String, text: String) {
        val payload = JSONObject().put("kind", kind).put("text", text).toString()
        webView.post {
            webView.evaluateJavascript("window.__lapAuthEvent && window.__lapAuthEvent($payload);", null)
        }
    }

    fun shutdown() {
        (io as? ExecutorService)?.shutdownNow()
        recognizer.destroy()
        tts?.shutdown()
        tts = null
        ttsReady.set(false)
        modelRuntime.close()
    }
}
