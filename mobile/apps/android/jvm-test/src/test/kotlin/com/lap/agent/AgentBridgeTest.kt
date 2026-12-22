package com.lap.agent

import android.app.Activity
import android.os.Bundle
import android.os.Looper
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.WebView
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSpeechRecognizer

/**
 * Runs `AgentBridge` and `PlatformSpeechRecognizer` — the classes the APK ships — on the JVM under
 * Robolectric, against the real Android framework.
 *
 * This is the one layer no other gate in the repository can reach. The browser suite cannot (there
 * is no bridge in Chromium, which is the whole reason the recognizer exists); the TypeScript tests
 * stub the bridge; the Kotlin type-check only proves it compiles. What runs here is behavior: what
 * the probes answer, what JSON actually arrives at the WebView, how platform error codes are
 * translated, and whether a screened caller is handed over exactly once.
 *
 * It is still not a device. Real recognition, real audio, real permission dialogs, resources, dex
 * and the RAM budget are all outside what Robolectric can tell us — see `ADR/0001-spike-results.md`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AgentBridgeTest {

    private lateinit var activity: Activity
    private lateinit var webView: WebView
    private lateinit var bridge: AgentBridge

    @Before
    fun setUp() {
        // The WebView is attached to a window, as it is in `MainActivity`. This matters: `View.post`
        // on a detached view queues the runnable until attachment, so a bridge callback would never
        // reach JS. Testing against a detached view would be testing a arrangement that never ships.
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        webView = WebView(activity)
        activity.setContentView(webView)

        bridge = AgentBridge(activity, webView)
        CallerContext.consume()
    }

    @After
    fun tearDown() {
        bridge.shutdown()
        ShadowSpeechRecognizer.reset()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    /**
     * Runs exactly one queued task and returns the event it produced.
     *
     * Each event is posted to the WebView separately, and `ShadowWebView` remembers only the last
     * script it was given — so draining the queue wholesale would hide every event but the final
     * one. Stepping through it is what makes "the transcript reached JS" an assertion rather than
     * a hope.
     */
    private fun nextSpeechEvent(): JSONObject? {
        shadowOf(Looper.getMainLooper()).runOneTask()
        return lastSpeechEvent()
    }

    /** The payload the JS side actually receives, parsed back out of the evaluated script. */
    private fun lastSpeechEvent(): JSONObject? {
        val js = shadowOf(webView).lastEvaluatedJavascript ?: return null
        if (!js.contains("__lapSpeechEvent(")) return null
        return JSONObject(js.substringAfter("__lapSpeechEvent(").substringBeforeLast(")"))
    }

    private fun resultsBundle(text: String): Bundle = Bundle().apply {
        putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(text))
    }

    // ------------------------------------------------------------------ capability probes

    @Test
    fun `claims nothing before the microphone is granted`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)

        // The defect this pins down: a bridge that answers "speech works" because a permission was
        // granted, on a device with no recognizer and no ASR model.
        assertFalse(bridge.asrStreamingAvailable())
        assertFalse(bridge.asrAvailable())
        assertFalse(bridge.speechAvailable())
    }

    @Test
    fun `claims streaming recognition once the microphone and a recognizer are both present`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)

        assertTrue(bridge.asrStreamingAvailable())
        // The JNI path is a different capability and is still absent: `liblapasr` is not loaded.
        assertFalse(bridge.asrAvailable())
    }

    @Test
    fun `withdraws the claim when the microphone is revoked`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)
        assertTrue(bridge.asrStreamingAvailable())

        bridge.setMicrophoneGranted(false)
        assertFalse(bridge.asrStreamingAvailable())
        assertFalse(bridge.microphonePermitted())
    }

    // ------------------------------------------------------------------ recognition, end to end

    @Test
    fun `asks the platform for partials, offline, in the requested language`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)

        bridge.asrStart("en-GB")
        idle()

        val intent = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer()).lastRecognizerIntent
        assertEquals("en-GB", intent.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE))
        assertTrue(
            "partials are what the UI shows while the user is still speaking (§56)",
            intent.getBooleanExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false),
        )
        assertTrue(
            "voice must survive a device with no coverage (I-13)",
            intent.getBooleanExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false),
        )
    }

    @Test
    fun `carries a whole utterance from the platform recognizer to the WebView`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)
        bridge.asrStart("en-US")
        idle()

        val shadow = shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())

        shadow.triggerOnPartialResults(resultsBundle("where is"))
        val partial = nextSpeechEvent()
        assertEquals("partial", partial?.getString("kind"))
        assertEquals("where is", partial?.getString("text"))

        shadow.triggerOnResults(resultsBundle("where is MSCU1234567"))

        // The final transcript must arrive, and it must arrive before the end of the utterance:
        // only a final transcript may become a turn (§56).
        val final = nextSpeechEvent()
        assertEquals("final", final?.getString("kind"))
        assertEquals("where is MSCU1234567", final?.getString("text"))

        assertEquals("end", nextSpeechEvent()?.getString("kind"))
    }

    @Test
    fun `translates platform error codes into the Web Speech vocabulary`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)
        bridge.asrStart("en-US")
        idle()

        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
            .triggerOnError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS)

        // One vocabulary for both engines is what lets `voiceErrorMessage` be the single place
        // that decides what a user is told. `not-allowed` is the Web Speech spelling of this.
        val error = nextSpeechEvent()
        assertEquals("error", error?.getString("kind"))
        assertEquals("not-allowed", error?.getString("text"))

        // And the microphone is released either way, or the UI would stay lit forever.
        assertEquals("end", nextSpeechEvent()?.getString("kind"))
    }

    @Test
    fun `escapes a transcript that would otherwise break the injected script`() {
        ShadowSpeechRecognizer.setIsOnDeviceRecognitionAvailable(true)
        bridge.setMicrophoneGranted(true)
        bridge.asrStart("en-US")
        idle()

        // A transcript is user input crossing into a JS eval. Quotes and backslashes in it must not
        // be able to terminate the string — JSONObject is what guarantees that, and this is the
        // test that would fail if someone replaced it with string concatenation.
        shadowOf(ShadowSpeechRecognizer.getLatestSpeechRecognizer())
            .triggerOnPartialResults(resultsBundle("""say "hello" \ then stop"""))

        assertEquals("""say "hello" \ then stop""", nextSpeechEvent()?.getString("text"))
    }

    @Test
    @Config(sdk = [26])
    fun `falls back to the networked recognizer below API 33`() {
        bridge.setMicrophoneGranted(true)

        // `createOnDeviceSpeechRecognizer` does not exist here; the code must not reach for it.
        bridge.asrStart("en-US")
        idle()

        assertTrue("a recognizer must still be created", ShadowSpeechRecognizer.getLatestSpeechRecognizer() != null)
    }

    // ------------------------------------------------------------------ bridge plumbing

    @Test
    fun `resolves the TTS callback even when it cannot speak`() {
        // A promise that never settles hangs the turn that produced the text (I-9).
        bridge.ttsSpeak("hello", "cb1")
        idle()

        val js = shadowOf(webView).lastEvaluatedJavascript
        assertTrue("the callback must be resolved: $js", js != null && js.contains("__lapResolve"))

        val payload = JSONObject(js.substringAfter("__lapResolve(").substringBeforeLast(")"))
        assertEquals("cb1", payload.getString("id"))
        assertEquals("", payload.getString("value"))
    }

    @Test
    fun `reports no model when the native library is absent`() {
        // A device with no weights is a supported state, not an error: the platform falls back
        // (I-13, ADR-0002).
        assertFalse(bridge.modelAvailable())
    }

    // ------------------------------------------------------------------ telephony hand-over

    @Test
    fun `hands a screened caller to the WebView exactly once`() {
        CallerContext.remember("+441234567890")

        assertEquals("+441234567890", bridge.pendingCaller())
        // Twice would make a later session adopt a caller who is no longer on the line.
        assertEquals("", bridge.pendingCaller())
    }

    @Test
    fun `reports no pending caller as empty rather than null`() {
        // This crosses a `@JavascriptInterface`, where null and the string "null" are equally
        // unhelpful on the other side.
        assertEquals("", bridge.pendingCaller())
        assertNull(CallerContext.consume())
    }

    @Test
    fun `shutting down twice is safe`() {
        bridge.setMicrophoneGranted(true)
        bridge.shutdown()
        bridge.shutdown()
        assertFalse(bridge.ttsAvailable())
    }
}
