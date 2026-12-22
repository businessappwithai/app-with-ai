# ADR-0014: AppWithAI integration — dictionary-driven connectors, read as the signed-in person
Date: 2026-12-03
Status: accepted (implemented against a protocol-faithful fake; not run against a generated app)
Amended by ADR-0017 and ADR-0018: D1 (read-only) holds for every tool; the person may edit, add and move records.

## Context
The spec's live-data path (Part II §39–41) has one upstream, the shipping fixture, behind
`DefaultServiceRegistry`. The platform must also answer from an AppWithAI-generated application
(NestJS backend, `bus_*` records, lifecycle actions) and its Enterprise Reporting platform. Three
things the spec does not cover:

- **Identity.** AppWithAI enforces access per person (roles, `%%rbac`, field access). The device's
  verified identity is a tenant and a subject; nothing carried an e-mail the products can match.
- **What exists.** Record types and fields are not fixed: administrators change them through the
  Application Dictionary (`sys_table`, `sys_window`, `sys_tab`, `sys_field`, `sys_column`). A tool
  per entity would change the tool set whenever a window changes (I-11).
- **Wiring.** `AgentApi.fetchBusinessData` handed the *shipping* HTTP client (and its key) to every
  connector (I-12).

## Decision
1. **Delegation by verified e-mail (D3).** `AuthContext.email` is set only when the IdP marks it
   `email_verified: true` (`x-user-email` in `dev` mode). The server — never the request body —
   puts `ServiceContext.principal = { subjectId, email }`. The gateway signs a short statement
   (`<base64url(JSON)>.<base64url(HMAC-SHA256)>`, `aud`, `sub`, `exp`, `jti`; byte-compatible with
   AppWithAI's `intelligence` signer) and exchanges it at each product's `POST /api/chat/delegate`
   for that person's session. The application never creates an account. No verified e-mail →
   `unauthorized`, with no product call.
2. **Two secrets (D4).** `MOBILE_BRIDGE_SECRET` (`aud: app-delegate`) for the application;
   `CHAT_BRIDGE_SECRET` (`aud: report-delegate`) for reporting only, and they must differ. Both live in
   the server's environment only (I-12). Unset `APPWITHAI_APP_URL` = no connectors.
3. **One registry factory.** `createServiceRegistry` (service-gateway) gives each service its own HTTP;
   agent-api and the gateway both use it. AppWithAI and reporting never see the shipping client or key.
4. **Generic connectors, fixed tools.** `AppWithAIConnector` (`list_entities`, `describe_entity`,
   `search_records`, `get_record`, `list_actions`) and `ReportingConnector` (`search`, `run_report`,
   `chart_data`, `get_dashboard`) read the dictionary *as the person* at call time and project rows
   through the grid/form fields: labels, not columns; hidden and encrypted fields dropped; obscured
   fields masked. Nine versioned tools (`packages/tools/src/appwithai`), all read-only (D1).
5. **Errors (F7).** Product 403/404 → `not_found` (no oracle for records one may not see); delegate
   refused → `policy_denied`; 400/409/422 → `validation`; 5xx/429/timeout → `unavailable` (the only
   kind the breaker counts); a product 401 re-delegates once.
6. **Per-operation timeout (D5).** `ServiceOperation.timeoutMs` overrides the registry default; the
   AppWithAI and reporting operations take 8 s (a cold call is four sequential requests).
7. **Per-subject cache (F3).** These tools key the business cache by subject, and do not cache at all
   without one, so on a shared device one person's records never answer another.
8. **Agent package** `agents/business-application/` grants `appwithai:read` and `reporting:read` only.
   The planner routes record and report questions to these tools only when the agent declares them.

## Invariants affected
- I-4, I-6: answers come from tool results with provenance naming the system; refusals ("no record
  type called …") are stated, never filled in by the model.
- I-7: one deployment answers one tenant (`APPWITHAI_TENANT_ID`); any other tenant is refused.
- I-8: the principal is the verified subject; cache entries are per subject.
- I-9: every product call is under the operation timeout with a typed error and the cache fallback.
- I-11: the tool set is fixed; the dictionary varies underneath it.
- I-12: no secret in an agent package; each upstream's key reaches only its own connector.
- I-13: offline answers are served from the person's cache with a disclosure.

## Alternatives considered
- **Sync the dictionary to the device and generate a tool per entity.** Breaks ADR-0011 (devices never
  call Electric) and I-11 (tools change with every window edit). Rejected.
- **One shared bridge secret.** Any holder could open a session as any user of either product;
  reporting's delegate only reads `CHAT_BRIDGE_SECRET` and cannot change here. Rejected for the app.
- **A service account in the product.** Loses per-person access control. Rejected.

## Consequences
- AppWithAI's generated backend gains `POST /api/chat/delegate` (`app-with-ai`,
  `backend/src/common/app-delegate.ts`): `aud: app-delegate` under `MOBILE_BRIDGE_SECRET`, single use,
  existing active accounts only, 404 without the secret. Its test pins a statement signed by this
  repository's `signStatement`. Not yet built inside a generated application on Bun 1.4.6.
- Proven against `tests/support/appwithai-products.ts`, a fake of both products that verifies
  statements with `node:crypto`; not yet run against a generated application.
- Writes (pressing action buttons through the I-2 outbox) are a later decision.
- A reporting-specific delegation secret in `enterprise_reporting_tanstack` would retire the use of
  `CHAT_BRIDGE_SECRET` here.
- Sections of the specification affected: Part II §39–41 (service gateway and live data).
