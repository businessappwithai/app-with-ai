# ADR-0015: AppWithAI session sign-in — a mobile app for every generated application
Date: 2026-12-03
Status: accepted (implemented and tested against the protocol-faithful fake; the image and a
generated application have not been built here — see Consequences)

## Context
AppWithAI generates an application (NestJS + TanStack, Better Auth) and, with `--with-mobile`, must
also produce a mobile app that works with it. ADR-0014 lets the server read that application and its
reporting platform as a person with a verified e-mail. But a generated application has **no identity
provider**: its people sign in with an e-mail and password, and the session is Better Auth's cookie.
The Agent API knows only `AUTH_MODE=oidc` (JWT + JWKS) and `dev` (refused in production). The spec
(§89) assumes an IdP. Other facts the design had to meet:

- Better Auth's `get-session` does not read `sys_user.is_active` and answers from a five-minute
  cookie cache; the generated application's session guard refuses a deactivated account on every
  request. `GET /api/me` passes through that guard. Chat-only mode refuses calls that do not carry a
  genuine `x-chat-bridge` header.
- The phone web app runs in a browser with no Keystore, where ADR-0012 left data unsealed.
- MobileAI is a private repository; a generated project builds it at a pinned ref.

## Decision
1. **`AUTH_MODE=appwithai`** (`packages/auth/src/AppSessionAuthenticator.ts`). The server forwards
   the request's cookie to the application's `GET /api/me` with an `x-chat-bridge` statement
   (`aud: bridge`, `CHAT_BRIDGE_SECRET`) under a timeout (I-9). 200 → tenant `APPWITHAI_TENANT_ID`
   (I-7), subject = the application's user id, e-mail = the session's. 401/403 → `unauthorized`.
   5xx, 429, a timeout or a refused connection → `unavailable`, never "signed out" (I-13). Allowed in
   production; needs `APPWITHAI_APP_URL` and a uuid tenant.
2. **Cache 30 s** (`AUTH_SESSION_CACHE_MS`), keyed by SHA-256 of the cookie, at most 1000 entries;
   a refusal is never cached. A deactivation reaches the phone within that bound (D5).
3. **One origin** (`deploy/`). nginx serves the web bundle, proxies only
   `/api/auth/{sign-in/email,sign-out,get-session}` to the application and `/api/v1/*` to the Agent
   API. The person signs in with the application's own password; the cookie is HttpOnly and set for
   this origin; script never holds a token. No CORS is needed.
4. **The application's e-mail is trusted for one thing**: delegating back to that same deployment
   (ADR-0014's connectors, configured by the same `APPWITHAI_*` variables). The application vouches
   for its own accounts; no third system relies on it. This mode must not be combined with connectors
   to any other system.
5. **`GET /api/v1/session`** tells the device who it is, so it can tell signed out (wipe the device,
   then the sign-in form) from unreachable (open the last person's sealed data offline, I-13). A
   different person signing in on the same device wipes it first.
6. **Browser device key** — see the ADR-0012 addendum (D3).
7. **Configurable agents.** `ENABLED_AGENTS` and `DEFAULT_AGENT` (device config) choose which
   installed packages the picker offers and which opens; unset, nothing changes.
8. **The recipe lives here** (D1). `deploy/Dockerfile` (`api` and `web` targets) is built from a git
   context at `MOBILE_REF`, the deployment's agent package as the `agent` build context (copied into
   `agents/` and bundled by `bun run gen:agents`, so I-12's loader check applies). The repository token
   is the BuildKit secret `GIT_AUTH_TOKEN` (D2), never an ARG, ENV or layer. `env.js`, written at
   container start from an allow-list of names, configures the bundle without a rebuild.

## Invariants affected
- I-7: one tenant per deployment; the subject is the application's verified user.
- I-9: one bounded call per check, typed errors, the cache as the bound on load.
- I-12: no secret in `env.js` (allow-list, tested) or in the agent package (loader check).
- I-13: an application outage is `unavailable`; the device keeps working offline.

## Alternatives considered
- **Better Auth `get-session`.** Ignores deactivation and caches for five minutes. Rejected (D4).
- **Make the generated application an OIDC issuer.** A large change to every generated app for one
  client. Rejected for now.
- **Bearer tokens minted by the application.** A token in script and a new issuing route. Rejected.
- **Publish images per ref.** Needs registry credentials and CI here. Rejected for v1 (D2).

## Consequences
- AppWithAI's generator writes, with `--with-mobile`, the agent package, a compose overlay that
  builds this recipe, the Android shell config and a local launcher (`app-with-ai`,
  `generators/tanstack-start-nestjs/mobile.ts`).
- Not verified here: building the image (Docker Hub pulls were rate limited), BuildKit fetching a
  private git context with `GIT_AUTH_TOKEN` through compose, and a generated application on
  Bun 1.4.6. The sign-in path is proven against `tests/support/appwithai-products.ts`.
- Spec §89 carries a note pointing here.
