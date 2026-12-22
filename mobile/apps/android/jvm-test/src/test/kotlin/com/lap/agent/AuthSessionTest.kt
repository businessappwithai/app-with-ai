package com.lap.agent

import android.app.Activity
import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.WebView
import java.security.SecureRandom
import java.util.concurrent.Executor
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Part II §89 — the sign-in flow that ships, run against a fake issuer.
 *
 * What this proves: the PKCE and state handling, that the refresh token is only ever stored wrapped,
 * refresh and rotation, what a revoked or unreachable issuer does to the session, and what reaches
 * JavaScript. What it cannot: that a real issuer accepts these requests, that a real browser returns
 * to the app through the manifest's intent filter, or that the Keystore wrapper works on a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AuthSessionTest {

    private class JceWrapper : KeyWrapper {
        var key: SecretKey? = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        override fun wrap(plain: ByteArray): ByteArray {
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
            return c.iv + c.doFinal(plain)
        }
        override fun unwrap(wrapped: ByteArray): ByteArray {
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, key ?: error("destroyed"), GCMParameterSpec(128, wrapped, 0, 12))
            }
            return c.doFinal(wrapped, 12, wrapped.size - 12)
        }
        override fun destroy() { key = null }
    }

    /** A scripted issuer: records every request and answers from a queue. */
    private class FakeIssuer : TokenHttp {
        val requests = mutableListOf<Pair<String, Map<String, String>>>()
        val answers = ArrayDeque<() -> HttpResult>()
        override fun postForm(url: String, form: Map<String, String>): HttpResult {
            requests += url to form
            return (answers.removeFirstOrNull() ?: error("unexpected request to $url"))()
        }
        fun answer(status: Int, body: String) { answers += { HttpResult(status, body) } }
        fun fail() { answers += { throw java.io.IOException("offline") } }
        fun tokens(access: String, refresh: String? = "r1", expiresIn: Int = 300, type: String = "Bearer") =
            answer(200, JSONObject().put("access_token", access).put("token_type", type)
                .put("expires_in", expiresIn).apply { if (refresh != null) put("refresh_token", refresh) }.toString())
    }

    private val config = AuthConfig(
        "https://idp.example/authorize", "https://idp.example/token", "lap-mobile",
        "com.lap.agent:/oauth2redirect", "openid offline_access", "https://idp.example/revoke",
    )
    private lateinit var context: Context
    private lateinit var issuer: FakeIssuer
    private lateinit var wrapper: JceWrapper
    private var now = 1_000_000L

    @Before
    fun setUp() {
        context = Robolectric.buildActivity(Activity::class.java).setup().get()
        context.getSharedPreferences("lap_auth", Context.MODE_PRIVATE).edit().clear().commit()
        issuer = FakeIssuer()
        wrapper = JceWrapper()
        now = 1_000_000L
    }

    private fun session() = AuthSession(
        config, context.getSharedPreferences("lap_auth", Context.MODE_PRIVATE), wrapper, issuer,
        SecureRandom(), nowMs = { now },
    )

    private fun signIn(s: AuthSession, code: String = "the-code"): SignInOutcome {
        val url = Uri.parse(s.beginSignIn())
        return s.completeSignIn("com.lap.agent:/oauth2redirect?code=$code&state=${url.getQueryParameter("state")}")
    }

    // ------------------------------------------------------------------ PKCE and configuration

    @Test
    fun `S256 challenge matches the RFC 7636 appendix B vector`() {
        assertEquals(
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            Pkce.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
        )
    }

    @Test
    fun `verifiers are 43 characters, url safe and never repeat`() {
        val a = Pkce.newVerifier()
        assertEquals(43, a.length)
        assertTrue(a.all { it.isLetterOrDigit() || it == '-' || it == '_' })
        assertTrue(a != Pkce.newVerifier())
    }

    @Test
    fun `sign-in is not offered without an issuer, and never over plain http`() {
        assertNull(AuthConfig.fromJson("""{"AGENT_API_URL":"https://x"}"""))
        assertNull(AuthConfig.fromJson("not json"))
        val full = """{"AUTH_AUTHORIZATION_ENDPOINT":"https://i/a","AUTH_TOKEN_ENDPOINT":"https://i/t",
            "AUTH_CLIENT_ID":"c","AUTH_REDIRECT_URI":"com.lap.agent:/oauth2redirect"}"""
        assertNotNull(AuthConfig.fromJson(full))
        assertEquals("openid offline_access", AuthConfig.fromJson(full)?.scope)
        assertNull(AuthConfig.fromJson(full.replace("https://i/t", "http://i/t")))
        assertNull(AuthConfig.fromJson(full.replace("https://i/a", "http://i/a")))
        assertNull(AuthConfig.fromJson(full.replace("}", ""","AUTH_REVOCATION_ENDPOINT":"http://i/r"}""")))
    }

    // ------------------------------------------------------------------ authorization request

    @Test
    fun `the authorization request carries PKCE S256 and a state, and never the verifier`() {
        val s = session()
        val uri = Uri.parse(s.beginSignIn())
        assertEquals("code", uri.getQueryParameter("response_type"))
        assertEquals("lap-mobile", uri.getQueryParameter("client_id"))
        assertEquals("S256", uri.getQueryParameter("code_challenge_method"))
        assertEquals("com.lap.agent:/oauth2redirect", uri.getQueryParameter("redirect_uri"))
        assertTrue((uri.getQueryParameter("state") ?: "").length >= 43)
        val verifier = context.getSharedPreferences("lap_auth", Context.MODE_PRIVATE).getString("pending_verifier", null)!!
        assertEquals(Pkce.challenge(verifier), uri.getQueryParameter("code_challenge"))
        assertFalse(uri.toString().contains(verifier))
    }

    // ------------------------------------------------------------------ completing sign-in

    @Test
    fun `exchanges the code with the matching verifier and keeps the refresh token wrapped`() {
        val s = session()
        issuer.tokens("access-1", refresh = "refresh-secret")
        val verifierBefore = { context.getSharedPreferences("lap_auth", Context.MODE_PRIVATE).getString("pending_verifier", null) }
        val url = Uri.parse(s.beginSignIn())
        val verifier = verifierBefore()!!
        val outcome = s.completeSignIn("com.lap.agent:/oauth2redirect?code=abc&state=${url.getQueryParameter("state")}")

        assertEquals(SignInOutcome.SignedIn, outcome)
        val (endpoint, form) = issuer.requests.single()
        assertEquals("https://idp.example/token", endpoint)
        assertEquals("authorization_code", form["grant_type"])
        assertEquals("abc", form["code"])
        assertEquals(verifier, form["code_verifier"])
        assertEquals("com.lap.agent:/oauth2redirect", form["redirect_uri"])
        assertFalse(form.containsKey("client_secret"))   // a public client has no secret to leak

        val stored = context.getSharedPreferences("lap_auth", Context.MODE_PRIVATE).all.values.joinToString()
        assertFalse(stored.contains("refresh-secret"))
        assertTrue(s.isSignedIn())
        assertNull(verifierBefore())                       // the one-time material is gone
    }

    @Test
    fun `refuses a redirect whose state is not ours, without calling the issuer`() {
        val s = session()
        s.beginSignIn()
        val outcome = s.completeSignIn("com.lap.agent:/oauth2redirect?code=abc&state=forged")
        assertEquals(SignInOutcome.Failed("state mismatch"), outcome)
        assertTrue(issuer.requests.isEmpty())
        assertFalse(s.isSignedIn())
    }

    @Test
    fun `a redirect can be used once`() {
        val s = session()
        issuer.tokens("a")
        val url = Uri.parse(s.beginSignIn())
        val redirect = "com.lap.agent:/oauth2redirect?code=abc&state=${url.getQueryParameter("state")}"
        assertEquals(SignInOutcome.SignedIn, s.completeSignIn(redirect))
        assertEquals(SignInOutcome.Failed("no sign-in in progress"), s.completeSignIn(redirect))
        assertEquals(1, issuer.requests.size)
    }

    @Test
    fun `refuses a redirect to somewhere else, an error, or nothing in progress`() {
        val s = session()
        assertEquals(SignInOutcome.Failed("no sign-in in progress"),
            s.completeSignIn("com.lap.agent:/oauth2redirect?code=x&state=y"))

        val url = Uri.parse(s.beginSignIn())
        val state = url.getQueryParameter("state")
        assertEquals(SignInOutcome.Failed("unexpected redirect"),
            s.completeSignIn("com.evil.app:/oauth2redirect?code=x&state=$state"))

        val again = Uri.parse(s.beginSignIn()).getQueryParameter("state")
        assertEquals(SignInOutcome.Failed("access_denied"),
            s.completeSignIn("com.lap.agent:/oauth2redirect?error=access_denied&state=$again"))
        assertTrue(issuer.requests.isEmpty())
    }

    @Test
    fun `a sign-in left in the browser for ten minutes is abandoned`() {
        val s = session()
        val url = Uri.parse(s.beginSignIn())
        now += 11 * 60 * 1000
        assertEquals(SignInOutcome.Failed("sign-in timed out"),
            s.completeSignIn("com.lap.agent:/oauth2redirect?code=x&state=${url.getQueryParameter("state")}"))
    }

    @Test
    fun `fails cleanly when the issuer is unreachable, rejects the code, or sends no refresh token`() {
        val s = session()
        issuer.fail()
        assertTrue(signIn(s) is SignInOutcome.Failed)
        issuer.answer(400, """{"error":"invalid_grant"}""")
        assertEquals(SignInOutcome.Failed("invalid_grant"), signIn(s))
        issuer.tokens("a", refresh = null)
        assertEquals(SignInOutcome.Failed("the issuer returned no refresh token"), signIn(s))
        issuer.tokens("a", type = "MAC")
        assertEquals(SignInOutcome.Failed("unsupported token type"), signIn(s))
    }

    // ------------------------------------------------------------------ access tokens

    @Test
    fun `serves the cached token and refreshes only inside the last minute`() {
        val s = session()
        issuer.tokens("access-1", expiresIn = 300)
        signIn(s)
        assertEquals("access-1", (s.accessToken() as TokenResult.Token).accessToken)
        assertEquals(1, issuer.requests.size)              // cached: no second call

        now += 250_000                                      // 50 s left: inside the margin
        issuer.tokens("access-2", refresh = "r2")
        assertEquals("access-2", (s.accessToken() as TokenResult.Token).accessToken)
        val (_, form) = issuer.requests.last()
        assertEquals("refresh_token", form["grant_type"])
        assertEquals("r1", form["refresh_token"])
    }

    @Test
    fun `a rotated refresh token replaces the old one`() {
        val s = session()
        issuer.tokens("a1", refresh = "r1", expiresIn = 1)
        signIn(s)
        issuer.tokens("a2", refresh = "r2", expiresIn = 1)
        s.accessToken()
        issuer.tokens("a3", refresh = "r3")
        s.accessToken()
        assertEquals("r2", issuer.requests.last().second["refresh_token"])
    }

    @Test
    fun `a revoked session is signed out, and an unreachable issuer is not`() {
        val s = session()
        issuer.tokens("a1", expiresIn = 1)
        signIn(s)

        issuer.fail()
        assertEquals(TokenResult.Unavailable, s.accessToken())
        assertTrue(s.isSignedIn())                          // offline is not signed out (I-13)

        issuer.answer(503, "")
        assertEquals(TokenResult.Unavailable, s.accessToken())
        assertTrue(s.isSignedIn())

        issuer.answer(400, """{"error":"invalid_grant"}""")
        assertEquals(TokenResult.SignedOut, s.accessToken())
        assertFalse(s.isSignedIn())                         // a dead refresh token is not retried forever
    }

    @Test
    fun `is signed out when the keystore key is gone`() {
        val s = session()
        issuer.tokens("a1")
        signIn(s)
        wrapper.key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertFalse(session().isSignedIn())
        assertEquals(TokenResult.SignedOut, session().accessToken())
    }

    @Test
    fun `sign-out forgets the session and tells the issuer, but never fails on it`() {
        val s = session()
        issuer.tokens("a1")
        signIn(s)
        issuer.fail()
        s.signOut()
        assertFalse(s.isSignedIn())
        assertEquals("https://idp.example/revoke", issuer.requests.last().first)
        assertEquals("r1", issuer.requests.last().second["token"])
        assertEquals(TokenResult.SignedOut, s.accessToken())
    }

    // ------------------------------------------------------------------ the bridge

    private fun bridgeWith(auth: AuthSession?): Pair<AgentBridge, WebView> {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val webView = WebView(activity).also { activity.setContentView(it) }
        val direct = Executor { it.run() }
        return AgentBridge(activity, webView, auth = auth, io = direct) to webView
    }

    private fun resolved(webView: WebView): JSONObject {
        shadowOf(android.os.Looper.getMainLooper()).idle()
        val js = shadowOf(webView).lastEvaluatedJavascript!!
        return JSONObject(js.substringAfter("__lapResolve(").substringBeforeLast(")"))
    }

    @Test
    fun `the bridge reports no sign-in when the build has no issuer`() {
        val (bridge, webView) = bridgeWith(null)
        assertFalse(bridge.signInAvailable())
        assertFalse(bridge.startSignIn())
        bridge.accessToken("cb1")
        assertEquals("signed_out", JSONObject(resolved(webView).getString("value")).getString("status"))
        bridge.shutdown()
    }

    @Test
    fun `the bridge hands JS the access token and never the refresh token`() {
        val s = session()
        issuer.tokens("access-xyz", refresh = "refresh-secret")
        signIn(s)
        val (bridge, webView) = bridgeWith(s)
        bridge.accessToken("cb7")
        val r = resolved(webView)
        assertEquals("cb7", r.getString("id"))
        val value = JSONObject(r.getString("value"))
        assertEquals("token", value.getString("status"))
        assertEquals("access-xyz", value.getString("token"))
        assertFalse(r.toString().contains("refresh-secret"))
        bridge.shutdown()
    }

    @Test
    fun `starting sign-in opens the issuer in the system browser`() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val webView = WebView(activity).also { activity.setContentView(it) }
        val bridge = AgentBridge(activity, webView, auth = session(), io = Executor { it.run() })
        assertTrue(bridge.startSignIn())
        shadowOf(android.os.Looper.getMainLooper()).idle()
        val intent = shadowOf(activity).nextStartedActivity
        assertNotNull(intent)
        assertEquals(android.content.Intent.ACTION_VIEW, intent.action)
        assertTrue(intent.dataString!!.startsWith("https://idp.example/authorize?"))
        bridge.shutdown()
    }

    @Test
    fun `a completed redirect reaches JS as an auth event`() {
        val s = session()
        issuer.tokens("a")
        val (bridge, webView) = bridgeWith(s)
        val url = Uri.parse(s.beginSignIn())
        bridge.completeSignIn("com.lap.agent:/oauth2redirect?code=c&state=${url.getQueryParameter("state")}")
        shadowOf(android.os.Looper.getMainLooper()).idle()
        val js = shadowOf(webView).lastEvaluatedJavascript!!
        assertTrue(js.contains("__lapAuthEvent"))
        assertEquals("signed_in", JSONObject(js.substringAfter("__lapAuthEvent(").substringBeforeLast(")")).getString("kind"))
        bridge.shutdown()
    }
}
