package com.lap.agent

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log

/**
 * Part II §56 — streaming recognition through the platform's own engine.
 *
 * The WebView does **not** implement the Web Speech API: `webkitSpeechRecognition` exists in
 * Chrome, not in a WebView, so the browser path `apps/web/src/platform/voice.ts` falls back to is
 * simply absent on the device this app targets. Without this class the microphone button reaches
 * the end of its fallback chain and tells the user their browser cannot listen — on a phone that
 * has listened perfectly well since Android 5.
 *
 * Recognition is preferred on-device (API 33+) and asks for offline handling below that, so voice
 * keeps working with no network (I-13). Audio never crosses the bridge: the engine owns the
 * microphone and only transcripts travel to JS (Part II §55).
 *
 * Every `SpeechRecognizer` call must happen on the main looper, which is why each entry point
 * posts rather than assuming its caller's thread — the bridge is called from the WebView's JS
 * thread.
 */
class PlatformSpeechRecognizer(private val context: Context) {

    /** Mirrors the Web Speech event vocabulary so the JS side has one set of codes to handle. */
    interface Events {
        fun onPartial(text: String)
        fun onFinal(text: String)
        fun onError(code: String)
        fun onEnd()
    }

    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var events: Events? = null
    private var delivered = false

    fun isAvailable(): Boolean =
        onDeviceAvailable() || SpeechRecognizer.isRecognitionAvailable(context)

    private fun onDeviceAvailable(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    fun start(languageTag: String, listener: Events) {
        main.post { startOnMain(languageTag, listener) }
    }

    /** Ends the utterance and lets the engine emit whatever it has. */
    fun stop() {
        main.post { runCatching { recognizer?.stopListening() } }
    }

    /** Abandons the utterance. `onEnd` still fires so the microphone never looks stuck. */
    fun cancel() {
        main.post {
            runCatching { recognizer?.cancel() }
            finish()
        }
    }

    fun destroy() {
        main.post { release() }
    }

    private fun startOnMain(languageTag: String, listener: Events) {
        release()
        events = listener
        delivered = false

        val engine = runCatching { createRecognizer() }.getOrElse { e ->
            Log.w(TAG, "no recognizer: ${e.message}")
            null
        }
        if (engine == null) {
            listener.onError("audio-capture")
            listener.onEnd()
            events = null
            return
        }

        recognizer = engine
        engine.setRecognitionListener(RecognitionEvents())
        runCatching { engine.startListening(intentFor(languageTag)) }.onFailure { e ->
            Log.w(TAG, "startListening failed: ${e.message}")
            listener.onError("audio-capture")
            finish()
        }
    }

    /**
     * The version check is repeated inline rather than delegated to [onDeviceAvailable] because
     * Android Lint's `NewApi` analysis is flow-sensitive within a single expression and does not
     * follow the guard into a helper.
     */
    private fun createRecognizer(): SpeechRecognizer =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        ) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } else {
            SpeechRecognizer.createSpeechRecognizer(context)
        }

    private fun intentFor(languageTag: String): Intent =
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(
                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
            )
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            // Offline is a preference below API 33 and the default above it; either way a device
            // out of coverage still hears its user (I-13).
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }

    /** Releases the engine and reports the end of the utterance exactly once. */
    private fun finish() {
        val listener = events
        events = null
        release()
        listener?.onEnd()
    }

    private fun release() {
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private inner class RecognitionEvents : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit

        override fun onPartialResults(partialResults: Bundle?) {
            val text = firstResult(partialResults)
            if (text.isNotEmpty()) events?.onPartial(text)
        }

        override fun onResults(results: Bundle?) {
            val text = firstResult(results)
            if (text.isNotEmpty()) {
                delivered = true
                events?.onFinal(text)
            }
            finish()
        }

        override fun onError(error: Int) {
            // A recognizer that already produced a final transcript sometimes reports a timeout
            // on the way out; surfacing that would put an error in front of a user who was just
            // answered correctly.
            if (delivered) {
                finish()
                return
            }
            events?.onError(errorCode(error))
            finish()
        }
    }

    private fun firstResult(bundle: Bundle?): String {
        val results = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
        return results?.firstOrNull()?.trim().orEmpty()
    }

    private companion object {
        const val TAG = "LapRecognizer"

        /** Platform error ints, translated to the Web Speech codes the JS layer already maps. */
        fun errorCode(error: Int): String = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
            SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
            SpeechRecognizer.ERROR_NO_MATCH -> "no-speech"
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
            SpeechRecognizer.ERROR_NETWORK -> "network"
            SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
            SpeechRecognizer.ERROR_SERVER -> "network"
            SpeechRecognizer.ERROR_CLIENT -> "aborted"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "aborted"
            else -> "unknown"
        }
    }
}
