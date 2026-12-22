# ADR-0010: Authentication — verified claims, a new `packages/auth` adapter
Date: 2026-11-30
Status: accepted

## Context
Spec §89 requires `Phone → Identity Provider → Short-Lived Access Token → Agent API → Service
Gateway`, and §38 lists authentication and tenant isolation among the gateway's duties. The code
does none of it: `services/agent-api/src/server.ts` and `services/service-gateway/src/server.ts`
take the tenant from an `x-tenant-id` header and only check that it looks like a UUID. Anyone who
can reach the port can read any tenant's data, which defeats I-7 at its root: the filter is
applied faithfully to a value the caller chose.

The spec fixes the model but not the token format, the verification library or where the code
lives. Both servers need it, and `packages/` is the layer where shared adapters live (as `sync`
does for Electric). A new package departs from the Part III layout, hence this ADR (P-7).

## Decision
1. **Port.** `Authenticator` and `AuthContext` live in `agent-domain` (`ports/auth.ts`), with a
   `TestAuthenticator` fake in `agent-domain/testing`. `AuthContext` is `{ tenantId, subjectId,
   scopes, expiresAt }`. `AccessTokenProvider` (a function returning the current short-lived
   token) lives beside it for the device's HTTP clients.
2. **Adapter package `packages/auth`** (may import `agent-domain` and `shared-kernel` only):
   - `JwtAuthenticator`: verifies a `Bearer` JWT against the issuer's published keys (JWKS) with
     the `jose` library. Checks signature, `iss`, `aud`, `exp`/`nbf` (with a small clock
     tolerance) and requires `sub`. The algorithm is allow-listed (default `ES256`, `RS256`;
     never `none`, never an HMAC algorithm) so an attacker cannot pick one. The tenant comes from
     a configurable claim (default `tenant_id`) and must be a UUID. Optional `AUTH_MAX_TOKEN_AGE_S`
     rejects tokens whose issuer was configured with a long lifetime.
   - `DevHeaderAuthenticator`: the old `x-tenant-id` behaviour, kept so local development and the
     fixtures need no identity provider.
   - `createAuthenticator(config)`: builds one from `AUTH_*` environment variables. Mode `dev` is
     refused when `NODE_ENV=production`, and a missing or unknown mode is a startup error. There
     is no default mode, so a deployment that forgets to configure auth fails to start instead of
     running open.
3. **Error taxonomy (I-9).** An absent, malformed, expired or mis-signed token is `unauthorized`
   (HTTP 401 with `WWW-Authenticate: Bearer`). An issuer that cannot be reached is `unavailable`
   (503): the caller is not at fault and must not be told their token is bad. JWKS fetches have a
   timeout and are cached with jose's cooldown. The credential is never logged.
4. **Servers require an `Authenticator`.** `AgentApi` and `GatewayServer` take it as a mandatory
   option, so there is no code path that silently skips it. `/health` stays open. Tenant and
   subject are taken from the `AuthContext` only; a header or body that names a tenant is ignored
   or rejected, never trusted.
5. **Device clients** (`HttpRemoteAgentStore`, `HttpSyncPusher`) accept an `AccessTokenProvider`
   and send `Authorization: Bearer …`. They map 401/403 to `unauthorized` (the sync pusher
   previously reported a 401 as a `conflict`). The login flow and refresh token belong to the
   host app (the Android shell, a later slice), never to the platform (I-12).
6. **The issuer is not chosen here.** Any standards-based issuer that publishes a JWKS and can
   put a tenant claim in the token works: Better Auth (JWT plugin with an explicit `ES256` key),
   Keycloak, Entra ID, Auth0 and so on. Choosing and operating one is a separate decision.

## Invariants affected
- **I-1** preserved: `jose` may be imported only by `packages/auth` (added to `SDK_OWNERS` in
  `scripts/check-deps.ts`), so the SDK cannot leak into use-case packages.
- **I-7** strengthened: the tenant is now a verified fact, not a request parameter.
- **I-8** enabled: a verified `subjectId` exists to scope memory by; routes still need to use it
  (follow-up).
- **I-9** preserved: bounded JWKS fetch, typed errors, fail closed.
- **I-12** preserved: no credential is stored in an agent package or logged.

## Alternatives considered
- **Opaque tokens with introspection (RFC 7662):** easier revocation but a round trip to the issuer
  on every request, against the offline-tolerant, 2 GB-device design. Revisit if revocation latency
  becomes a requirement.
- **Shared-secret HS256:** simplest, but the server would hold a key able to mint any tenant's
  token, and it contradicts §89's identity-provider model.
- **Auth code inside `services/service-gateway`:** no new package, but agent-api would import
  identity handling from the gateway library, blurring what each owns.
- **Standing up an issuer (e.g. Better Auth) in this repo now:** a separate service with its own
  user and session tables and operations; deferred until an issuer is chosen.

## Consequences
- Positive: tenancy is enforced against a verified identity; local development is unchanged; the
  issuer can be chosen or swapped without touching the servers.
- Negative: every deployment must configure `AUTH_*` (documented in `.env.example`); devices cannot
  talk to a production server until the Android shell supplies tokens (a later slice).
- **Known gaps this ADR does not close** (tracked in `docs/production-readiness-plan.md`):
  Electric shape requests go straight to Electric with a client-built `where` clause, so shape
  access is still client-asserted. Closing it needs an authenticating shape proxy that derives the
  predicate from the verified claims. Sender-constrained tokens (DPoP/mTLS), per-route scope
  enforcement, and using `subjectId` for I-8 scoping and audit actors are follow-ups.
- Sections of this document updated: spec §89 gains a pointer here; `CLAUDE.md` layout and ADR
  table.
