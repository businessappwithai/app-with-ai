# ADR-0009: Electric Cloud is winding down — self-host the sync service
Date: 2026-11-30
Status: proposed

## Context
Spec §112 (Deployment Architecture) places an Electric sync service in front of Postgres and
assumes it is something we can run. `packages/sync` (`ElectricSyncStore`, `HttpShapeTransport`)
speaks the Electric shape protocol, and ADR-0001 proves it against a protocol-faithful fake
(`tests/support/electric-shape-server.ts`), not against Electric itself.

On 2026-08-11 Electric announced that it is joining Neon at Databricks and that **Electric Cloud
is winding down**. Cloud users must self-host or move to another provider. The open-source
projects (Postgres Sync, PGlite, TanStack DB, Durable Streams) remain open source.
Sources: [Electric announcement](https://electric.ax/blog/2026/08/11/electric-joining-databricks),
[TechTarget](https://www.techtarget.com/data-technologies/news/366649200/Databricks-Electric-acquisition-adds-embeddable-PostgreSQL).
See `docs/research/mobile-business-ai-landscape.md` §3.

This ADR removes managed Electric Cloud as a hosting option and records a vendor-concentration
risk: PGlite (our device database, ADR-0001/0005) and the sync engine now share one corporate owner.

## Decision
1. **Self-host the open-source Electric sync service** in every deployed environment (staging and
   production), next to the authoritative Postgres, exactly as §112 draws it. Do not depend on
   Electric Cloud.
2. Keep `ElectricSyncStore` behind the `SyncStore` port unchanged. No code moves.
3. Close ADR-0001 gate 3 (a real round-trip including `must-refetch`) against the **self-hosted**
   service. That gate now also validates our own operation of it.
4. Re-evaluate only on a trigger: if self-hosted Electric fails gate 3, is too costly to operate,
   or the open-source project stalls (no release for two consecutive quarters). PowerSync is the
   most likely alternative. It implies SQLite on the device instead of PGlite, so it would need its
   own ADR covering I-10 (pgvector) and the `local-store` adapter.

## Invariants affected
- **I-1**: preserved, and it is what makes this cheap. Only the `sync` adapter knows Electric
  exists. Any later swap replaces one adapter and leaves the runtime alone.
- **I-2**: preserved. The server stays authoritative and device writes still go through the outbox.
- **I-7**: preserved. Shape predicates in `infrastructure/electric/shapes.ts` are unchanged.

## Alternatives considered
- **Stay on Electric Cloud:** not possible; it is shutting down.
- **Migrate to PowerSync now:** premature. Our sync code works against the protocol, the open-source
  engine remains available, and moving means replacing PGlite + pgvector on the device (I-10),
  which is the most expensive change the architecture allows.
- **Build our own sync:** reimplements solved problems (resumable shape logs, must-refetch) for no
  product gain.

## Consequences
- Positive: no change to code or to the spec's topology; deployment ownership is explicit.
- Negative: we now operate the sync service ourselves (upgrades, monitoring, capacity), and the
  device database and the sync engine share a single vendor.
- Follow-up: containerize Electric and add it to IaC (production-readiness plan, Phase 6); add sync
  lag and backlog metrics (Phase 5); run ADR-0001 gate 3 (Phase 2).
- Sections of this document updated: spec §112 gains a note pointing here; `CLAUDE.md` ADR table.
