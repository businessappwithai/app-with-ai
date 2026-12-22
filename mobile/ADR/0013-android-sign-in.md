# ADR-0013: Android sign-in is authorization code + PKCE in the system browser
Date: 2026-12-02
Status: accepted (implemented; not exercised against a real issuer or on a device)

## Context
ADR-0010 made the server verify a short-lived access token and left the login flow to the host app.
Until the shell can obtain a token, a production device can only talk to a `dev`-mode server.
The roadmap fixed the shape: PKCE in the system browser, the refresh token in the Keystore and never
in WebView JavaScript, an `AccessTokenProvider` handed to `buildPlatform`.

## Decision
1. **Authorization code with PKCE (S256) in the system browser** (RFC 8252, RFC 7636). No credential
   form in the app, no embedded WebView login. `plain` PKCE is never used. The verifier and `state`
   are 32 random bytes and live in private preferences for at most ten minutes, because the OS may
   kill the process while the user is in the browser.
2. **The redirect is checked, once.** Scheme, authority and path must equal the configured redirect;
   `state` must match (constant-time compare); an `error` response is surfaced; a redirect that finds
   nothing pending is refused, so it cannot be replayed.
3. **Tokens.** The refresh token is wrapped with a Keystore AES-GCM key (`lap-auth-key-v1`, separate
   from the data key of ADR-0012) and stored wrapped; it never crosses the JS bridge. The access token
   is held in memory and given to JS on request, refreshed when within a minute of expiry, one
   refresh at a time. A rotated refresh token replaces the old one. `invalid_grant` is a sign-out and
   is not retried; a transport failure or 5xx/429 is *unavailable*, which is not a sign-out (I-13).
4. **No issuer is chosen.** Endpoints, client id, redirect and scope come from the injected device
   configuration (`AUTH_AUTHORIZATION_ENDPOINT`, `AUTH_TOKEN_ENDPOINT`, `AUTH_CLIENT_ID`,
   `AUTH_REDIRECT_URI`, optional `AUTH_SCOPE`, `AUTH_REVOCATION_ENDPOINT`). Endpoints must be https.
   With none configured sign-in is not offered and the device runs as before (a `dev` server).
5. **JS side.** `nativeAuth()` exposes `accessToken` as the `AccessTokenProvider` the HTTP clients
   already take. Before anything opens, `main.tsx` signs the user in if needed and reads the tenant from
   the token's claim (`AUTH_TENANT_CLAIM`) to choose the tenant and the database (`idb://lap-agent-<tenant>`).
   The token is decoded, not verified, on the device: the server verifies it on every request, and a
   token edited to name another tenant is refused there.
6. **Failure is a screen, not a crash.** A refused sign-in shows the reason and a "Try again" that
   starts the next attempt directly; an unreachable issuer says so.

## Not covered (stated, not hidden)
- **Never run against an issuer or a browser.** The token exchange is tested against a scripted
  issuer; the manifest's redirect `intent-filter`, Custom-Tab-less `ACTION_VIEW`, and a real
  authorization server's behavior are unverified. `MainActivity` type-checks but nothing runs it.
- **Private-use scheme redirect** (`com.lap.agent:/oauth2redirect`) can be claimed by another app.
  PKCE makes an intercepted code useless, but a verified https App Link is the better redirect once an
  issuer and a domain exist.
- **No Custom Tabs.** The `androidx.browser` artifact is on Google's Maven, which the build cannot
  reach, so the flow uses `ACTION_VIEW` and the user's default browser.
- **Sign-out and wipe are one action in the UI** (`signOutAndWipe`), but the two native calls stay separate; a server-pushed wipe does not exist.
- **No sender-constrained tokens** (DPoP/mTLS): a stolen access token works until it expires.
- **Tenant switching** needs a restart: the tenant is fixed at boot.

## Consequences
Any issuer that supports the authorization code flow with PKCE, publishes a JWKS and can put a tenant
claim in the access token will work; `docs/identity-issuer.md` is the integration checklist.
