# ADR-0011: Shapes are requested by name through an authenticating proxy
Date: 2026-11-30
Status: accepted

## Context
Spec §4.3 has the phone receive only the subset it needs, and §III.10 / Playbook P-3 define each
subset as a `SyncShapeDef` in `infrastructure/electric/shapes.ts`. In the code, the *device* builds
that subset: `ElectricSyncStore` hands `HttpShapeTransport` a table name and a raw SQL `where`
string, which goes straight to Electric's `GET /v1/shape` with no credential.

That makes I-7 hold only by courtesy. Anyone who can reach Electric can name any table and any
predicate and read any tenant's rows; the device-side `uuidLiteral` validation protects nobody who
does not run our client. ADR-0010 closed the same hole for the Agent API and the gateway, and
Electric's own documentation says its HTTP API is public by default and should sit behind a proxy
that controls shape definitions ([auth guide](https://electric-sql.com/docs/guides/auth)).

## Decision
1. **A device never talks to Electric.** It requests `GET /api/v1/shapes/:name` on the Agent API
   with `agentId`, `offset`, `handle`, `live` and `cursor`. It does not send a table or a predicate.
2. **The server builds the predicate.** `:name` must be a key of `SHAPES`; `buildShape(name,
   { tenantId, agentId })` runs with the tenant from the verified `AuthContext` (ADR-0010). Any
   other query parameter, notably `table`, `where`, `columns` and `params`, is a 400. The upstream
   request is assembled by the proxy; nothing from the client is forwarded, including the bearer
   token. `agentId` can only narrow within the verified tenant.
3. **Handles are bound to the caller.** The handle returned to the device is
   `<electricHandle>.<mac>` with `mac = HMAC-SHA256(SHAPE_HANDLE_KEY, tenant, shape, agentId,
   electricHandle)`. A handle that is unsigned, altered, or minted for a different tenant, shape or
   agent is answered with a 409 `must-refetch` and never reaches Electric. We do not know whether
   Electric would re-check a replayed handle against the shape definition (ADR-0001: it has never
   been run), and tenant isolation should not depend on the answer.
4. **Responses are not shareable.** `Cache-Control: private, no-store` and `Vary: Authorization`,
   because the URL no longer identifies the tenant and a shared cache would serve one tenant's shape
   to another. Only `electric-*` and content headers are passed on, and exposed to browsers via
   `Access-Control-Expose-Headers`.
5. **Electric is network-private.** It listens only to the Agent API. `ELECTRIC_SECRET`, when set, is
   added by the proxy as the `secret` query parameter. The parameter name is unconfirmed for a
   self-hosted Electric and is marked `TODO(agent)` to verify at ADR-0001 gate 3.
6. **Failure is offline, not an error (I-9, I-13).** An unconfigured, unreachable, slow or failing
   Electric is a 503/504, and the device keeps working from its local data.

The proxy is a route in `agent-api` (it reuses the `Authenticator` and the one origin the device
already uses); `HttpShapeTransport` remains for tests and the protocol-faithful fake server.

## Invariants affected
- **I-7** enforced at the sync boundary: tenant is a verified fact, and shape predicates no longer
  come from the caller. The device's `uuidLiteral` checks stay as defence in depth.
- **I-1** preserved: only `packages/sync` knows the shape protocol on the device; the server side
  reaches Electric over plain HTTP from `agent-api`.
- **I-9** preserved: bounded upstream calls, aborted when the client goes away, typed errors.
- **I-12** preserved: the Electric secret and the handle key live in the server's environment.

## Alternatives considered
- **Gatekeeper tokens** (Electric's other documented pattern: an endpoint checks access, then
  issues a shape-scoped token that the client presents to Electric through a thin proxy): a second
  token lifecycle for little gain when every request already carries a verified identity.
- **Keep the client-built `where` and verify it server-side:** requires parsing arbitrary SQL
  predicates to prove they imply `tenant_id = <verified>`. Building the predicate ourselves is
  simpler and cannot be subverted.
- **A separate `services/shape-proxy` process:** better isolation of many long-polling devices from
  request/response traffic, at the cost of a third service to configure and operate. Revisit when
  long-poll load justifies it; the proxy is one class and moves unchanged.
- **Rely on Electric for handle checks:** unverified; see decision 3.

## Consequences
- Positive: no unauthenticated path to tenant data remains in the sync design; the shape catalogue
  is the single source of truth for what a device may receive, enforced server-side.
- Negative: every shape poll now passes through agent-api (one long-poll connection per shape per
  device), so the Agent API's connection capacity matters and rate limiting is needed (edge
  hardening slice). Restarting the Agent API with a different `SHAPE_HANDLE_KEY` invalidates all
  handles; devices refetch.
- **Not closed here:** per-subject scoping (a verified app user is not the caller on a call, so
  `local_business_cache` is still tenant-wide), per-route scopes, and the real-Electric checks in
  ADR-0001 gate 3, which should now also confirm the parameter names this proxy relies on.
- Sections of this document updated: spec §4.3 gains a pointer here; `CLAUDE.md` ADR table and
  known-state notes.
