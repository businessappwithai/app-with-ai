# Identity issuer integration guide

The platform verifies tokens; it does not issue them (ADR-0010). This is what an issuer must provide
and what to set so the server, the Android shell and the device agree. Nothing here has run against a
real issuer: `TestIssuer` and a scripted token endpoint stand in for it in tests.

## What the issuer must do
| Requirement | Why |
|---|---|
| OAuth 2.0 **authorization code with PKCE (S256)** for a public client | the Android flow (ADR-0013); there is no client secret on a phone |
| **Refresh tokens**, ideally rotating, returned to the public client (`offline_access` or equivalent) | the shell signs the user in once and refreshes silently |
| **Access tokens as signed JWTs** using ES256, RS256, PS* or EdDSA, **lifetime 5–15 minutes** | the Agent API verifies them locally against the JWKS (HMAC and `none` are never accepted) |
| A published **JWKS** document | `AUTH_JWKS_URL` |
| Claims: `iss`, `aud`, `sub`, `exp`, and a **tenant claim holding a UUID** | tenant and subject come from claims only (I-7, I-8) |
| `aud` that names the Agent API | `AUTH_AUDIENCE` must equal it, so a token for another API is refused |
| Optional **revocation endpoint** | sign-out tells the issuer when configured |

The tenant claim can be namespaced (`https://example.com/tenant`). Keycloak, Entra ID, Auth0 and
Better Auth (JWT plugin with an explicit `ES256` key) can all be configured to this; their claim
mapping differs and is the part to check first.

## Configuration
Server (agent-api and gateway), see `.env.example`:

```
AUTH_MODE=oidc
AUTH_ISSUER=https://idp.example.com/          # equals the token's iss
AUTH_AUDIENCE=lap-agent-api                   # equals the token's aud
AUTH_JWKS_URL=https://idp.example.com/.well-known/jwks.json
AUTH_TENANT_CLAIM=tenant_id
AUTH_MAX_TOKEN_AGE_S=900                      # optional: refuse tokens older than this
SHAPE_HANDLE_KEY=<32+ random chars>           # required with oidc (ADR-0011)
CORS_ALLOWED_ORIGINS=https://appassets.androidplatform.net
NODE_ENV=production                           # AUTH_MODE=dev is then refused
```

Device (compiled into the shell as `LAP_AGENT_CONFIG`, endpoints only, never a secret):

```json
{
  "AUTH_AUTHORIZATION_ENDPOINT": "https://idp.example.com/authorize",
  "AUTH_TOKEN_ENDPOINT": "https://idp.example.com/token",
  "AUTH_CLIENT_ID": "lap-mobile",
  "AUTH_REDIRECT_URI": "com.lap.agent:/oauth2redirect",
  "AUTH_SCOPE": "openid offline_access",
  "AUTH_TENANT_CLAIM": "tenant_id"
}
```

Register the redirect URI with the issuer exactly as written. A claimed https App Link is preferable
to the private-use scheme once there is a domain to host `assetlinks.json` (ADR-0013).

## Checklist for the first integration
1. Mint a token for a test user and decode it: do `iss`, `aud`, `exp` and the tenant claim hold what
   the server config expects? Start with `AUTH_ALGORITHMS` if the algorithm is not ES256/RS256.
2. `curl -H "Authorization: Bearer <token>" $API/api/v1/agents/<agent>/memory` returns 200, and 401 with
   the token's last character changed. A 503 means the server cannot reach the JWKS.
3. On a device or emulator: the sign-in screen appears, the browser opens the issuer, the redirect
   returns to the app, and the app opens. If the browser never returns, check the manifest
   `intent-filter` against the registered redirect.
4. Let the access token expire while the app is open; the next request must succeed without a prompt.
5. Revoke the user at the issuer; within one refresh the device must return to the sign-in screen
   (`invalid_grant`), and an offline device must keep working from local data without one.
6. Check that two users on one phone get separate databases (`idb://lap-agent-<tenant>`).

## Known gaps
No scope enforcement per route, no sender-constrained tokens (DPoP/mTLS), no service credential from
a standalone gateway to agent-api, and `subjectId` is verified but memory routes still read a
body-supplied subject. The roadmap (`production-readiness-plan.md`) tracks each.
