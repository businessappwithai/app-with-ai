package com.lap.agent

import android.content.Context
import android.util.Log
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Part II §98–100 — the local LLM runtime (llama.cpp / onnxruntime via JNI).
 *
 * The contract with the JS side is deliberately narrow: "are you loaded?" and "generate this".
 * That is what lets `pickModel` in the composition root choose a fallback *before* a turn needs
 * one (I-9), and what lets a 2 GB device that has evicted the weights keep answering (I-13).
 *
 * The JNI implementation is loaded lazily and its absence is a supported state, not a crash:
 * `isLoaded()` returning false is how a device without weights reports itself.
 */
class NativeModelRuntime(private val context: Context) {

    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private var handle: Long = 0L

    private val modelFile: File
        get() = File(context.filesDir, "models/$MODEL_FILE")

    init {
        runCatching { System.loadLibrary("lapllm") }
            .onFailure { Log.i(TAG, "native LLM library not present; platform will use its fallback") }
    }

    fun isLoaded(): Boolean {
        if (handle != 0L) return true
        if (!modelFile.exists()) return false
        handle = runCatching { nativeLoad(modelFile.absolutePath, THREADS) }.getOrDefault(0L)
        return handle != 0L
    }

    /**
     * Runs off the WebView thread. Generation on a small device can take seconds; blocking the
     * UI thread would freeze the chat while the answer is produced (Part II §102).
     */
    fun generate(
        prompt: String,
        system: String,
        maxTokens: Int,
        temperature: Float,
        onResult: (String) -> Unit,
    ) {
        executor.execute {
            val result = runCatching {
                if (!isLoaded()) error("model runtime not loaded")
                nativeGenerate(handle, system, prompt, maxTokens, temperature)
            }.getOrElse { e ->
                Log.w(TAG, "generation failed: ${e.message}")
                ""      // an empty completion makes the JS side fall back (I-9)
            }
            onResult(result)
        }
    }

    fun close() {
        if (handle != 0L) runCatching { nativeFree(handle) }
        handle = 0L
        executor.shutdown()
    }

    private external fun nativeLoad(modelPath: String, threads: Int): Long
    private external fun nativeGenerate(
        handle: Long,
        system: String,
        prompt: String,
        maxTokens: Int,
        temperature: Float,
    ): String
    private external fun nativeFree(handle: Long)

    private companion object {
        const val TAG = "LapModel"
        const val MODEL_FILE = "qwen3-0.6b-q4_k_m.gguf"
        const val THREADS = 4          // Part II §96: leave headroom for PGlite and speech
    }
}
