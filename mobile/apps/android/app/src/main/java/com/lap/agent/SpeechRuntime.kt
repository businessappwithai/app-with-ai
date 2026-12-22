package com.lap.agent

import android.content.Context
import android.util.Base64
import android.util.Log
import java.util.concurrent.Executors

/**
 * Part II §99 — on-device ASR (Sherpa-ONNX-class runtime behind JNI).
 *
 * TTS is handled by the platform engine in `AgentBridge`; only recognition needs a model here.
 * Like the LLM runtime, a missing library is reported rather than thrown: the app falls back to
 * typed input, which is a degraded mode, not a failure (I-13).
 */
object SpeechRuntime {

    private const val TAG = "LapSpeech"
    private val executor = Executors.newSingleThreadExecutor()
    private var loaded = false

    init {
        loaded = runCatching { System.loadLibrary("lapasr") }.isSuccess
        if (!loaded) Log.i(TAG, "native ASR library not present; voice input unavailable")
    }

    /** Whether the buffered JNI path can actually transcribe; false is a supported state. */
    fun isLoaded(): Boolean = loaded

    fun transcribe(context: Context, pcmBase64: String, onResult: (String) -> Unit) {
        executor.execute {
            val text = runCatching {
                if (!loaded) error("ASR runtime not loaded")
                val pcm = Base64.decode(pcmBase64, Base64.DEFAULT)
                nativeTranscribe(context.filesDir.absolutePath, pcm)
            }.getOrElse { e ->
                Log.w(TAG, "transcription failed: ${e.message}")
                ""
            }
            onResult(text)
        }
    }

    @JvmStatic
    private external fun nativeTranscribe(modelDir: String, pcm: ByteArray): String
}
