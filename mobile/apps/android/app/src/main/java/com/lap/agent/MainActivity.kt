package com.lap.agent

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * Part II §58–60 — the Android shell.
 *
 * The Kotlin side owns exactly what the JS side cannot: lifecycle, permissions, audio routing,
 * telecom, and the native model/speech runtimes. It owns no agent logic. The agent runtime,
 * PGlite, RAG, memory and sync all live in the WebView payload, which is why the same code that
 * passes the browser end-to-end suite is what ships here.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var bridge: AgentBridge

    /** Set only when the WebView is too old for document-start scripts; see [injectEnvironment]. */
    private var fallbackEnvScript: String? = null

    private val requestPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
            // Voice degrades to chat rather than failing: a denied microphone is a supported
            // state, not an error (I-13).
            bridge.setMicrophoneGranted(granted[Manifest.permission.RECORD_AUDIO] == true)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Serving the bundle over https://appassets.androidplatform.net gives the WebView a real
        // origin, which IndexedDB (and therefore PGlite persistence) requires. A file:// origin
        // has no durable storage.
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_DOMAIN)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true          // IndexedDB, and therefore PGlite
            // Deprecated since API 33 and a no-op on any Chromium WebView, but WebView 55-era
            // builds gated IndexedDB behind it and `minSdk` is 26. Cheap insurance, deliberately
            // suppressed rather than silently carried.
            @Suppress("DEPRECATION")
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            // No remote content: everything the app needs is in the APK (I-13, I-12).
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.cacheMode = android.webkit.WebSettings.LOAD_DEFAULT

            webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                ) = assetLoader.shouldInterceptRequest(request.url)

                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                    fallbackEnvScript?.let { view.evaluateJavascript(it, null) }
                }
            }

            webChromeClient = AppChromeClient()
        }

        // Part II §89: sign-in is offered only when the build names an issuer (I-12).
        val auth = AuthConfig.fromJson(BuildConfig.AGENT_CONFIG_JSON)?.let {
            AuthSession(
                it, getSharedPreferences("lap_auth", MODE_PRIVATE), AndroidKeystoreWrapper("lap-auth-key-v1"),
            )
        }
        bridge = AgentBridge(this, webView, auth = auth)
        webView.addJavascriptInterface(bridge, "LapNativeBridge")

        setContentView(webView)
        injectEnvironment()
        webView.loadUrl("https://$APP_DOMAIN/assets/www/index.html")
        ensurePermissions()
    }

    /** The browser redirected back to the app with the authorization code (RFC 8252 §7). */
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        intent.data?.let { bridge.completeSignIn(it.toString()) }
    }

    /**
     * Configuration is injected before the bundle runs, so the app never reads a hard-coded
     * endpoint and never carries a credential in its assets (I-12).
     *
     * It has to be a *document-start* script. Calling `evaluateJavascript` before `loadUrl` runs
     * against the WebView's empty starting document, and the navigation that follows replaces
     * that window — the assignment is discarded, and the bundle silently falls back to the
     * localhost defaults in `loadConfig`. A device configured that way looks healthy while
     * reaching nothing: no sync, no Agent API, no sign that anything is wrong.
     *
     * `onPageStarted` is the fallback for WebViews without `DOCUMENT_START_SCRIPT`. It runs before
     * the page's own scripts for the main frame, which is enough here, but it is best-effort where
     * the injected script is guaranteed.
     */
    private fun injectEnvironment() {
        val script = "window.__LAP_ENV__ = ${BuildConfig.AGENT_CONFIG_JSON};"
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, script, setOf(APP_ORIGIN))
        } else {
            fallbackEnvScript = script
        }
    }

    private fun ensurePermissions() {
        val audio = Manifest.permission.RECORD_AUDIO
        if (ContextCompat.checkSelfPermission(this, audio) == PackageManager.PERMISSION_GRANTED) {
            bridge.setMicrophoneGranted(true)
            return
        }
        requestPermissions.launch(arrayOf(audio))
    }

    /**
     * A default `WebChromeClient` denies every `getUserMedia` request, so any browser-side audio
     * path inside the WebView fails without explanation. This grants the microphone — and only
     * the microphone, and only to the app's own origin, and only once Android itself has granted
     * it to the app.
     */
    private inner class AppChromeClient : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
            val ownOrigin = request.origin?.host == APP_DOMAIN
            if (wantsAudio && ownOrigin && bridge.microphonePermitted()) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            } else {
                request.deny()
            }
        }
    }

    override fun onDestroy() {
        // Give the JS side a chance to close PGlite cleanly; an unclosed WASM database can leave
        // a stale lock in IndexedDB.
        webView.evaluateJavascript("window.dispatchEvent(new Event('pagehide'));", null)
        bridge.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        const val APP_DOMAIN = "appassets.androidplatform.net"
        const val APP_ORIGIN = "https://appassets.androidplatform.net"
    }
}
