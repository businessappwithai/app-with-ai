package com.lap.agent

import android.content.SharedPreferences
import android.net.Uri
import android.util.Base64
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import org.json.JSONObject

/**
 * Part II §89, ADR-0010 — the sign-in flow: OAuth 2.0 authorization code with PKCE in the system
 * browser (RFC 8252), never a credential form inside the app and never inside the WebView.
 *
 * What lives where:
 *  - the refresh token never reaches JavaScript. It is wrapped by the Android Keystore (the same
 *    [KeyWrapper] as the data key, ADR-0012) and stored wrapped;
 *  - the access token is short-lived, held in memory, and handed to JS on request. It is what the
 *    Agent API verifies (ADR-0010); a leaked one expires in minutes;
 *  - the issuer is not chosen here. Endpoints and client id come from the shell's injected
 *    configuration (I-12), so any OIDC provider that does PKCE works.
 *
 * Every network call is bounded (I-9). Being unable to reach the issuer is not being signed out:
 * the app keeps working from local data (I-13) and the answer says so.
 */
data class AuthConfig(
    val authorizationEndpoint: String,
    val tokenEndpoint: String,
    val clientId: String,
    val redirectUri: String,
    val scope: String,
    val revocationEndpoint: String? = null,
) {
    companion object {
        /** Null when sign-in is not configured, which is how a dev build with `AUTH_MODE=dev` runs. */
        fun fromJson(json: String): AuthConfig? {
            val o = try { JSONObject(json) } catch (e: Exception) { return null }
            fun get(name: String): String = o.optString(name, "").trim()
            val authorize = get("AUTH_AUTHORIZATION_ENDPOINT")
            val token = get("AUTH_TOKEN_ENDPOINT")
            val client = get("AUTH_CLIENT_ID")
            val redirect = get("AUTH_REDIRECT_URI")
            if (authorize.isEmpty() || token.isEmpty() || client.isEmpty() || redirect.isEmpty()) return null
            // RFC 8252 §8.3 and RFC 6749 §3.1: the endpoints carry credentials and codes, so TLS only.
            if (!authorize.startsWith("https://") || !token.startsWith("https://")) return null
            val revoke = get("AUTH_REVOCATION_ENDPOINT").ifEmpty { null }
            if (revoke != null && !revoke.startsWith("https://")) return null
            return AuthConfig(
                authorize, token, client, redirect,
                get("AUTH_SCOPE").ifEmpty { "openid offline_access" }, revoke,
            )
        }
    }
}

object Pkce {
    private val encoder = { bytes: ByteArray ->
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    /** RFC 7636 §4.1: 43–128 characters of entropy. 32 random bytes encode to 43. */
    fun newVerifier(random: SecureRandom = SecureRandom()): String =
        encoder(ByteArray(32).also { random.nextBytes(it) })

    /** `S256` only. `plain` offers no protection against an intercepted code and is never used. */
    fun challenge(verifier: String): String =
        encoder(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
}

class HttpResult(val status: Int, val body: String)

/** The one thing the flow needs from the network; swapped for a fake in tests. */
fun interface TokenHttp {
    /** POSTs a form. Throws on a transport failure; a non-2xx answer is a result, not an exception. */
    fun postForm(url: String, form: Map<String, String>): HttpResult
}

class UrlConnectionHttp(private val timeoutMs: Int = 10_000) : TokenHttp {
    override fun postForm(url: String, form: Map<String, String>): HttpResult {
        val conn = java.net.URI(url).toURL().openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            conn.doOutput = true
            conn.setRequestProperty("content-type", "application/x-www-form-urlencoded")
            conn.setRequestProperty("accept", "application/json")
            val body = form.entries.joinToString("&") { (k, v) ->
                "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
            }
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            return HttpResult(conn.responseCode, text.take(MAX_BODY))
        } finally {
            conn.disconnect()
        }
    }

    private companion object { const val MAX_BODY = 64 * 1024 }
}

sealed class TokenResult {
    data class Token(val accessToken: String, val expiresAtMs: Long) : TokenResult()
    /** No usable session: never signed in, signed out, or the issuer revoked it. Sign in again. */
    object SignedOut : TokenResult()
    /** Could not reach the issuer. The session may still be valid; try again later (I-13). */
    object Unavailable : TokenResult()
}

class AuthSession(
    private val config: AuthConfig,
    private val prefs: SharedPreferences,
    private val wrapper: KeyWrapper,
    private val http: TokenHttp = UrlConnectionHttp(),
    private val random: SecureRandom = SecureRandom(),
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private var accessToken: String? = null
    private var accessExpiresAtMs = 0L

    /** Builds the authorization URL and remembers the verifier and state for the redirect. */
    @Synchronized
    fun beginSignIn(): String {
        val verifier = Pkce.newVerifier(random)
        val state = Pkce.newVerifier(random)
        // commit(), and in prefs rather than memory: the OS may kill this process while the user is
        // in the browser, and the redirect must still be completable.
        check(
            prefs.edit()
                .putString(PENDING_VERIFIER, verifier)
                .putString(PENDING_STATE, state)
                .putLong(PENDING_AT, nowMs())
                .commit(),
        )
        return Uri.parse(config.authorizationEndpoint).buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", config.clientId)
            .appendQueryParameter("redirect_uri", config.redirectUri)
            .appendQueryParameter("scope", config.scope)
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", Pkce.challenge(verifier))
            .appendQueryParameter("code_challenge_method", "S256")
            .build().toString()
    }

    /** Completes the flow from the redirect the browser handed back. */
    @Synchronized
    fun completeSignIn(redirect: String): SignInOutcome {
        val verifier = prefs.getString(PENDING_VERIFIER, null)
        val state = prefs.getString(PENDING_STATE, null)
        val startedAt = prefs.getLong(PENDING_AT, 0L)
        // One attempt per sign-in: a replayed redirect finds nothing pending.
        clearPending()
        if (verifier == null || state == null) return SignInOutcome.Failed("no sign-in in progress")
        if (nowMs() - startedAt > PENDING_TTL_MS) return SignInOutcome.Failed("sign-in timed out")

        val uri = try { Uri.parse(redirect) } catch (e: Exception) { return SignInOutcome.Failed("bad redirect") }
        if (!sameRedirect(uri, Uri.parse(config.redirectUri))) return SignInOutcome.Failed("unexpected redirect")
        // RFC 6749 §10.12: a response whose state is not ours is someone else's.
        val returned = uri.getQueryParameter("state") ?: ""
        if (!MessageDigest.isEqual(returned.toByteArray(), state.toByteArray())) {
            return SignInOutcome.Failed("state mismatch")
        }
        uri.getQueryParameter("error")?.let { return SignInOutcome.Failed(it.take(64)) }
        val code = uri.getQueryParameter("code") ?: return SignInOutcome.Failed("no authorization code")

        val answer = try {
            http.postForm(
                config.tokenEndpoint,
                mapOf(
                    "grant_type" to "authorization_code",
                    "code" to code,
                    "redirect_uri" to config.redirectUri,
                    "client_id" to config.clientId,
                    "code_verifier" to verifier,
                ),
            )
        } catch (e: Exception) {
            return SignInOutcome.Failed("could not reach the sign-in service")
        }
        return when (val parsed = parseTokens(answer)) {
            is Parsed.Tokens -> {
                accept(parsed)
                if (parsed.refreshToken == null) SignInOutcome.Failed("the issuer returned no refresh token")
                else SignInOutcome.SignedIn
            }
            is Parsed.Rejected -> SignInOutcome.Failed(parsed.reason)
            Parsed.Transient -> SignInOutcome.Failed("the sign-in service is unavailable")
        }
    }

    /** A usable access token, refreshing when it is within a minute of expiring. Single-flight. */
    @Synchronized
    fun accessToken(): TokenResult {
        val cached = accessToken
        if (cached != null && accessExpiresAtMs - nowMs() > REFRESH_MARGIN_MS) {
            return TokenResult.Token(cached, accessExpiresAtMs)
        }
        val refresh = storedRefreshToken() ?: return TokenResult.SignedOut
        val answer = try {
            http.postForm(
                config.tokenEndpoint,
                mapOf("grant_type" to "refresh_token", "refresh_token" to refresh, "client_id" to config.clientId),
            )
        } catch (e: Exception) {
            return TokenResult.Unavailable
        }
        return when (val parsed = parseTokens(answer)) {
            is Parsed.Tokens -> {
                accept(parsed)
                TokenResult.Token(parsed.accessToken, accessExpiresAtMs)
            }
            // invalid_grant: revoked, expired or rotated away. Keeping it would retry forever.
            is Parsed.Rejected -> { clearSession(); TokenResult.SignedOut }
            Parsed.Transient -> TokenResult.Unavailable
        }
    }

    fun isSignedIn(): Boolean = synchronized(this) { storedRefreshToken() != null }

    /** Drops the session locally, and tells the issuer when it offers revocation (best effort). */
    @Synchronized
    fun signOut() {
        val refresh = storedRefreshToken()
        clearSession()
        val endpoint = config.revocationEndpoint ?: return
        if (refresh == null) return
        try {
            http.postForm(endpoint, mapOf("token" to refresh, "client_id" to config.clientId))
        } catch (e: Exception) {
            // Signing out never fails because the issuer is unreachable; the local copy is gone.
        }
    }

    // ------------------------------------------------------------------ internals

    private sealed class Parsed {
        class Tokens(val accessToken: String, val refreshToken: String?, val expiresInS: Long) : Parsed()
        class Rejected(val reason: String) : Parsed()
        object Transient : Parsed()
    }

    private fun parseTokens(r: HttpResult): Parsed {
        if (r.status >= 500 || r.status == 429) return Parsed.Transient
        val o = try { JSONObject(r.body) } catch (e: Exception) {
            return if (r.status in 200..299) Parsed.Rejected("unreadable token response") else Parsed.Rejected("rejected")
        }
        if (r.status !in 200..299) return Parsed.Rejected(o.optString("error", "rejected").take(64))
        val access = o.optString("access_token", "")
        if (access.isEmpty()) return Parsed.Rejected("no access token")
        // RFC 6749 §7.1: anything but a bearer token is something we would send wrongly.
        if (!o.optString("token_type", "Bearer").equals("Bearer", ignoreCase = true)) {
            return Parsed.Rejected("unsupported token type")
        }
        val refresh = o.optString("refresh_token", "").ifEmpty { null }
        return Parsed.Tokens(access, refresh, o.optLong("expires_in", DEFAULT_LIFETIME_S))
    }

    private fun accept(t: Parsed.Tokens) {
        accessToken = t.accessToken
        accessExpiresAtMs = nowMs() + t.expiresInS * 1000
        // Issuers that rotate send a new refresh token; the old one is dead the moment this lands.
        t.refreshToken?.let {
            check(prefs.edit().putString(REFRESH, Base64.encodeToString(wrapper.wrap(it.toByteArray()), Base64.NO_WRAP)).commit())
        }
    }

    private fun storedRefreshToken(): String? {
        val stored = prefs.getString(REFRESH, null) ?: return null
        return try {
            String(wrapper.unwrap(Base64.decode(stored, Base64.NO_WRAP)))
        } catch (e: Exception) {
            // A key that no longer opens it (reset keystore, restored backup) is a signed-out device.
            null
        }
    }

    private fun clearSession() {
        accessToken = null
        accessExpiresAtMs = 0L
        prefs.edit().remove(REFRESH).commit()
    }

    private fun clearPending() {
        prefs.edit().remove(PENDING_VERIFIER).remove(PENDING_STATE).remove(PENDING_AT).commit()
    }

    private fun sameRedirect(actual: Uri, expected: Uri): Boolean =
        actual.scheme == expected.scheme && actual.authority == expected.authority && actual.path == expected.path

    companion object {
        private const val REFRESH = "wrapped_refresh_token"
        private const val PENDING_VERIFIER = "pending_verifier"
        private const val PENDING_STATE = "pending_state"
        private const val PENDING_AT = "pending_at"
        private const val PENDING_TTL_MS = 10 * 60 * 1000L
        private const val REFRESH_MARGIN_MS = 60_000L
        private const val DEFAULT_LIFETIME_S = 300L
    }
}

sealed class SignInOutcome {
    object SignedIn : SignInOutcome()
    data class Failed(val reason: String) : SignInOutcome()
}
