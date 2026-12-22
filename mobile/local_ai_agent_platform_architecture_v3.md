# Local AI Agent Platform — Canonical Engineering Specification

## PGlite + pgvector (mobile) · PostgreSQL + pgvector (server) · Electric sync · Voice + Chat

**Version:** 3.0
**Document status:** **CANONICAL — Single Source of Truth for all coding agents and human engineers.**
**Supersedes:** all prior architecture notes, chat transcripts, and ad-hoc design docs.
**Primary device target:** Android ARM64, ~2 GB RAM.
**Deployment model:** Local-first, server-authoritative, selectively synchronized.
**Example domain:** Shipping / logistics.
**Channels:** Phone/VoIP voice, mobile chat, web chat, API.
**Local DB:** PGlite + pgvector · **Server DB:** PostgreSQL + pgvector · **Sync:** Electric.
**Local LLM target:** Qwen3-0.6B-class · **Speech:** local VAD/ASR/TTS (Sherpa-ONNX-class runtimes under evaluation).

> **How to read this document.** Parts 0 and III–IV are *normative* for implementation: they tell you **how to build and how to behave**. Part II (Sections 1–148) is the *architecture reference*: it tells you **what the system is and why**. When Part 0 and Part II appear to disagree, Part 0's invariants win, and you MUST open a change request (see §0.9) rather than silently reinterpret the reference.

---

## 0. Coding Agent Operating Guide (READ FIRST)

This part is the contract between the platform and any agent — human or AI — that writes code in this repository. It is deliberately prescriptive. If you are a coding agent, treat everything in this Part as **hard constraints**, not suggestions.

### 0.1 Authority and precedence

This document is the sole source of truth. When you need a decision, resolve it in this order and stop at the first source that answers:

1. **This document, Part 0 invariants** (§0.4) — non-negotiable.
2. **This document, Parts III–IV** — normative code structure, plumbing, and playbooks.
3. **This document, Part II** (Sections 1–148) — architecture reference.
4. **In-repo `ADR/` decision records** accepted after this document's date.
5. **Pinned upstream docs** for the exact installed versions of PGlite, pgvector, Electric, and the model/speech runtimes.

Never resolve a design decision from model priors, a Stack Overflow pattern, or a different project's conventions when a higher source above answers it. If nothing above answers, you MUST record a new ADR (§0.9) rather than inventing an undocumented convention.

### 0.2 What "done" means (Definition of Done)

A unit of work is complete only when **all** of the following hold. Do not report a task finished otherwise.

- Code compiles with **zero** TypeScript errors under the repo `tsconfig` and passes `pnpm lint` with zero warnings.
- Every new port (interface) has: (a) at least one production adapter, (b) at least one `Test*` fake, (c) unit tests exercising the port through the fake.
- No layer violates the dependency rules in §0.5. The dependency-lint script (`scripts/check-deps.ts`, Part III) passes.
- All database access goes through a repository/port — **no raw PGlite or `pg` handle escapes the `local-store` / `agent-api` packages**.
- New synchronized tables are declared in the sync manifest (§III scaffolding) **and** exist in both the server and mobile migration sets with matching column semantics.
- Vector columns declare a dimension that matches the configured embedding model, enforced by the `EMBEDDING_DIM` constant (§III). No hard-coded `384` outside that constant.
- Every LLM/tool/service call path has a timeout, a typed error, and a defined fallback (§0.4 invariant I-9).
- Tests pass: `pnpm test` green; new behavior covered.
- Public behavior changes are reflected back into this document (Part II reference and/or a new ADR).

### 0.3 Task intake checklist (run before writing any code)

For every task, answer these in your working notes before editing files:

1. **Which package(s)** does this touch? (See §0.5 map.) If more than three packages, split the task.
2. **Which ports** are involved? Am I adding a port, an adapter, or just wiring?
3. **Does it cross the sync boundary?** If it reads/writes data that must reach the phone, it is a sync concern — follow Playbook P-3 (§IV).
4. **Does it touch authority ordering?** (§Data Authority Hierarchy, Part II §12.) Live service data outranks memory outranks model priors — never invert this.
5. **What is the offline behavior?** Every feature MUST degrade gracefully with no network (Part II §94).
6. **What is the 2 GB-RAM cost?** New in-memory caches, model loads, or large result sets must justify their footprint (Part II §96–97).
7. **Which tests prove it?** Name them before writing them.

### 0.4 Non-negotiable invariants (the "constitution")

These are the invariants a coding agent must never violate. Each has an ID so ADRs and code comments can reference it.

- **I-1 — Storage is abstracted.** The Agent Runtime and all domain logic depend on the `LocalAgentStore`, `RemoteAgentStore`, and `SyncStore` **ports only**. PGlite, `pg`, and Electric client types never appear outside their adapter packages.
- **I-2 — Server is authoritative.** PostgreSQL is the system of record. The phone holds a *subset*, never the master. Conflicts resolve toward the server per Part II §124.
- **I-3 — Four data classes stay separate.** Memory, Knowledge, Live Data, and Conversation Context are distinct stores with distinct lifecycles (Part II §11). Do not merge them for convenience.
- **I-4 — The Agent Runtime owns orchestration, not the LLM.** The model proposes; the runtime, policy engine, and tools dispose. The model never directly executes tools, writes memory, or emits an answer that bypasses the Policy Engine.
- **I-5 — Authority ordering is enforced.** Lower tiers in the Data Authority Hierarchy (Part II §12) MUST NOT silently override higher tiers. Live service truth beats synced cache beats knowledge beats memory beats model priors.
- **I-6 — No hallucinated facts.** Any business-fact answer must be grounded in a tool result, live data, or cited knowledge with provenance (Part II §133–136). If evidence is missing, the agent says so; it does not guess.
- **I-7 — Tenancy is mandatory.** Every query that reads tenant data filters by `tenant_id`. There is no cross-tenant read path. (Part II §88.)
- **I-8 — Memory scoping is explicit.** Memory never leaks across agents, tenants, or subjects without an explicit policy grant (Part II §14).
- **I-9 — Every external call is defended.** LLM, ASR/TTS, tools, services, and sync all run behind a timeout, typed error, retry/circuit policy, and a defined fallback. No unbounded awaits.
- **I-10 — Vector dimension is single-sourced.** `EMBEDDING_DIM` is defined once and referenced everywhere. Server and mobile embedding models must agree or retrieval is invalid.
- **I-11 — Deterministic & reproducible.** Every conversation records the versions it ran under (Part II §116). Prompts, policies, and tool contracts are versioned, not edited in place.
- **I-12 — Secrets never ship in agent packages.** Agent packages carry configuration only (Part II §8). Credentials live in the server/service layer.
- **I-13 — Offline is a first-class mode**, not an error state (Part II §94, §123).

### 0.5 Layering and dependency rules (enforced)

The repository is a Clean-Architecture monorepo. Dependencies point **inward only**:

```text
        apps/ (android, web)              <-- compose everything, own no logic
              |
        channels/  (voice, chat)          <-- adapt I/O to the runtime
              |
        agent-runtime/                     <-- orchestration
        context/  memory/  rag/            <-- use-case packages
        tools/    policies/
              |
        agent-domain/                      <-- pure types + ports, ZERO deps
              ^
              |  (adapters implement ports, depend inward)
        local-store/  sync/  model-runtime/  speech/   services/*
```

Hard rules (lint-enforced by `scripts/check-deps.ts`):

- `agent-domain` imports **nothing** from other workspace packages and nothing from `@electric-sql/*`, `pg`, HTTP clients, or Node built-ins beyond types.
- Use-case packages (`agent-runtime`, `context`, `memory`, `rag`, `tools`, `policies`) import `agent-domain` and each other's **ports**, never concrete adapters.
- Adapter packages (`local-store`, `sync`, `model-runtime`, `speech`, `services/*`) implement domain ports and may import infra SDKs.
- Only `apps/*` and the composition root (`agent-core`) may import concrete adapters to wire them.
- No cycles. `pnpm ls --depth Infinity` and the dep-check script must be acyclic.

### 0.6 Canonical vocabulary

Use these terms exactly; do not introduce synonyms.

| Term | Meaning |
|---|---|
| **AgentType** | A versioned specialist definition (config, prompts, RAG profile, tools, policies). |
| **Agent** | A tenant-scoped instance of an AgentType. |
| **AgentRuntime** | The orchestrator that turns user input into a governed response. |
| **Port** | A TypeScript interface in `agent-domain` defining a capability. |
| **Adapter** | A concrete implementation of a port in an infra package. |
| **LocalAgentStore** | Port over the on-device PGlite database. |
| **RemoteAgentStore** | Port over server data (via Agent API). |
| **SyncStore** | Port over the Electric synchronization layer. |
| **ContextManager** | Assembles the evidence-bounded context passed to the model. |
| **EvidencePack** | The provenance-tagged bundle of memory + knowledge + live data for one turn. |
| **Tool** | A typed, permissioned capability the runtime may execute (not the model). |
| **Memory / Knowledge / Live Data / Context** | The four data classes (Part II §11). Never conflated. |
| **Sync shape** | An Electric-defined subset of a table synced to a device. |

### 0.7 Coding standards

- **Language/versions:** TypeScript (strict) for all shared/runtime/infra packages; Kotlin for Android-native shells only. Node ≥ 20, pnpm workspaces. Pin exact versions in `package.json`; no `^`/`~` on `@electric-sql/*`, `pg`, model/speech runtimes.
- **Errors:** No thrown strings. Use the typed `AppError` taxonomy (§III). Fallible operations return `Result<T>` at package boundaries; throw only for programmer errors.
- **Async:** Every `await` on I/O is wrapped by a timeout helper (`withTimeout`, §III). No floating promises (lint-enforced).
- **SQL:** Parameterized only. No string interpolation of user data into SQL, ever. Migrations are append-only, numbered, and reversible where feasible.
- **Naming:** `snake_case` for SQL, `camelCase` for TS values, `PascalCase` for types/classes. Ports are nouns (`MemoryManager`), adapters are `<Tech><Port>` (`PGliteAgentStore`, `ElectricSyncStore`).
- **Determinism:** Model temperature, top-p, and seeds are config, not literals. Prompt templates live in agent packages, versioned.
- **Comments:** Reference invariant IDs (`// I-5: never override live data`) where a rule is being upheld.
- **No TODO without an owner tag:** `// TODO(agent): flesh out — see Playbook P-2`.

### 0.8 Testing standards

- Every port ships a `Test<Port>` fake in the same domain package's `testing/` folder.
- Unit tests use fakes; **integration tests** use a real ephemeral PGlite instance and a Dockerized Postgres+pgvector (Part II §106–111, Part III harness).
- RAG changes require a retrieval-eval run (Part II §108). Agent behavior changes require a scripted agent-eval (Part II §109).
- Golden tests pin prompt/context assembly so context regressions are visible in diffs.

### 0.9 Change protocol (how to change this truth)

This document changes only through **Architecture Decision Records**:

1. Add `ADR/NNNN-title.md` using the template in Appendix D.
2. State the invariant(s) affected, the decision, alternatives, and consequences.
3. Update the relevant Part II section and/or Part III scaffolding in the same change.
4. Reference the ADR id in code comments where behavior diverges from prior text.

A coding agent that discovers a conflict between reality (installed API, device limit) and this document MUST stop, write an ADR proposing the reconciliation, and implement only after the ADR states the resolution. Silent divergence is a defect.

### 0.10 Document map

- **Part 0 (this part)** — operating contract, invariants, standards. *Normative.*
- **Part II — Sections 1–148** — full architecture reference (data model, memory, RAG, context, runtime, channels, Android, security, performance, testing, deployment). *Reference.*
- **Part III — Implementation Scaffolding & Plumbing** — canonical workspace layout, config files, shared kernel, ports catalog, composition root, migrations, and fleshable adapter skeletons. *Normative.*
- **Part IV — Coding Agent Playbooks** — exact step-by-step recipes for the common tasks (new agent, new tool, new synced table, new migration, new channel). *Normative.*
- **Appendices** — invariant quick-reference, file→responsibility map, glossary, ADR template, upstream version pins.

---

# Part II — Architecture Reference (Sections 1–148)

> The following is the canonical architecture reference. It is authoritative for *what the system is and why*. Where implementation detail is needed, defer to Part III. Where a rule conflicts, defer to Part 0 invariants.

# 1. Executive Summary

This architecture defines a reusable **Local AI Agent Platform** for
mobile devices that can:

-   answer phone calls automatically;
-   conduct natural voice conversations;
-   provide a full chat interface;
-   operate with a small local LLM;
-   run useful portions of the system without network connectivity;
-   maintain persistent agent memory;
-   retrieve specialist knowledge using local and server-side RAG;
-   obtain current business data through service APIs;
-   synchronize selected server state to the device;
-   support multiple specialist Agent Types;
-   share the same agent brain between voice and chat;
-   scale from a single mobile assistant to an enterprise multi-agent
    platform.

The key architectural decision is:

> **Use PostgreSQL + pgvector as the authoritative server data platform
> and PGlite + pgvector as the local mobile data platform. Use Electric
> to synchronize selected PostgreSQL state to the device.**

PGlite is PostgreSQL compiled to WebAssembly and packaged as a
JavaScript/TypeScript client. Its current documentation explicitly
supports pgvector and positions PGlite for on-device/edge AI and RAG. It
supports persistence in supported filesystem/browser environments and
exposes PostgreSQL query APIs.
turn0search7turn0search6

This creates a highly attractive symmetry:

``` text
SERVER                              MOBILE

PostgreSQL                          PGlite
    |                                   |
pgvector                             pgvector
    |                                   |
Memory                              Local Memory
Knowledge                           Local RAG
Business Data                       Cached Business Data
Conversations                       Conversations
Agent State                         Agent State
```

The architecture deliberately separates four kinds of information:

1.  **Memory** --- what the agent remembers about users, organizations,
    tasks and interactions.
2.  **Knowledge** --- documents, SOPs, FAQs, procedures and other domain
    information.
3.  **Live Data** --- current facts obtained from authoritative service
    APIs.
4.  **Conversation Context** --- temporary information required for the
    current interaction.

The LLM does not own these data sources. The **Agent Runtime**
orchestrates them.

------------------------------------------------------------------------

# 2. Core Architectural Principle

The system is built around:

``` text
                 AGENT
                   |
       +-----------+-----------+
       |           |           |
    MEMORY      KNOWLEDGE    LIVE DATA
       |           |           |
    PGlite       pgvector    Service API
       |           |           |
       +-----------+-----------+
                   |
             CONTEXT MANAGER
                   |
                   v
                  LLM
                   |
            +------+------+
            |             |
          VOICE          CHAT
```

The rule is:

> **Memory remembers. Knowledge explains. Live services tell the agent
> what is true now. The Agent Runtime decides how those sources may be
> used.**

------------------------------------------------------------------------

# 3. Why PGlite + pgvector

PGlite is not a SQLite compatibility layer. It is an embedded PostgreSQL
build running in WebAssembly. The current project describes it as a
lightweight embedded PostgreSQL database and explicitly lists
on-device/edge AI and RAG as a use case through pgvector.
turn0search7

PGlite exposes PostgreSQL queries and supports extensions, including the
PGlite pgvector extension. turn0search6

This is valuable because the platform can use a common relational/vector
model:

``` text
Server:
PostgreSQL + pgvector

Mobile:
PGlite + pgvector
```

rather than:

``` text
Server:
PostgreSQL + pgvector

Mobile:
SQLite + FTS + separate vector extension
```

The common PostgreSQL model simplifies:

-   schema design;
-   SQL;
-   migrations;
-   repository interfaces;
-   data modeling;
-   semantic retrieval;
-   testing;
-   server/local parity;
-   agent memory;
-   knowledge storage.

------------------------------------------------------------------------

# 4. Current Technology Baseline

## 4.1 PGlite

Current PGlite documentation states that PGlite:

-   runs PostgreSQL in WebAssembly;
-   is available through a TypeScript/JavaScript client;
-   can run in Node/Bun/Deno and browser environments;
-   supports persistence through supported filesystem/browser storage
    mechanisms;
-   supports PostgreSQL extensions;
-   supports pgvector;
-   is intended for local/edge application use;
-   explicitly supports on-device/edge AI and RAG.
    turn0search7

The current API supports `PGlite.create()`, PostgreSQL queries,
transactions and extension loading. turn0search6

### Android qualification

The production Android integration must be treated as an engineering
validation item because PGlite's documented runtime model is centered on
JavaScript/TypeScript environments. The architecture therefore isolates
PGlite behind `LocalAgentStore`.

If PGlite runs through the selected Android JS/WASM embedding strategy,
it becomes the canonical local database. If a native integration
limitation is discovered, the Agent Runtime remains unchanged because
storage is abstracted.

------------------------------------------------------------------------

## 4.2 pgvector

pgvector provides vector similarity search inside PostgreSQL and
supports exact and approximate nearest-neighbor search, including HNSW
and IVFFlat, as well as multiple vector representations and distance
functions. The current repository identifies version 0.8.6 as the
current release line. turn0search0

The same conceptual vector model can therefore exist in:

``` text
PostgreSQL
PGlite
```

with the mobile implementation constrained by the target PGlite/pgvector
build.

------------------------------------------------------------------------

## 4.3 Electric

Electric is used as the synchronization layer between authoritative
PostgreSQL state and selected local state.

The design principle is:

``` text
PostgreSQL
    |
    v
Electric synchronization
    |
    v
PGlite
```

The phone does **not** replicate the enterprise database.

> **ADR-0011 (accepted):** a device never calls Electric directly. It requests a shape *by name*
> from the Agent API, which authenticates the caller and builds the predicate from the verified
> tenant. See `ADR/0011-electric-shape-proxy.md`.

It receives only the subset needed by:

-   the user;
-   the active agent;
-   current conversations;
-   permitted memories;
-   relevant cached knowledge;
-   selected business data.

------------------------------------------------------------------------

# 5. Complete System Architecture

``` text
                                USERS
                                  |
                    +-------------+-------------+
                    |                           |
                 MOBILE                       WEB
                    |                           |
             +------+-------+            +------+-------+
             |              |            |              |
           VOICE           CHAT        VOICE           CHAT
             |              |            |              |
             +--------------+------------+--------------+
                            |
                       AGENT GATEWAY
                            |
                       AGENT RUNTIME
                            |
          +-----------------+------------------+
          |                 |                  |
          v                 v                  v
       MEMORY            KNOWLEDGE           TOOLS
          |                 |                  |
          v                 v                  v
       PGlite            pgvector        Service Gateway
          |                 |                  |
          +-----------------+------------------+
                            |
                       CONTEXT MANAGER
                            |
                            v
                    LOCAL / REMOTE LLM
                            |
                    +-------+-------+
                    |               |
                  VOICE            CHAT
```

Server:

``` text
+----------------------------------------------------------------+
|                         SERVER                                 |
|                                                                |
|                     PostgreSQL                                 |
|                         |                                      |
|       +-----------------+------------------+                   |
|       |                 |                  |                   |
|       v                 v                  v                   |
|   Agent Config       Memory            Knowledge               |
|                                           |                    |
|                                        pgvector                |
|                                                                |
| Service Gateway                                                 |
|       |                                                        |
|       +-- ERP                                                   |
|       +-- CRM                                                   |
|       +-- TMS                                                   |
|       +-- WMS                                                   |
|       +-- Shipping APIs                                         |
|       +-- Port/Vessel APIs                                      |
|                                                                |
| Electric Sync                                                   |
+-----------------------------+----------------------------------+
                              |
                              v
                           MOBILE
                              |
                           PGlite
                              |
                          pgvector
```

------------------------------------------------------------------------

# 6. Five Major Platform Abstractions

The platform is organized around five fundamental concepts:

``` text
AGENT
KNOWLEDGE
MEMORY
SERVICES
CHANNELS
```

They are joined by:

``` text
Agent Runtime
Context Manager
Policy Engine
Tool Registry
Synchronization Layer
```

------------------------------------------------------------------------

# 7. Agent Type

An `AgentType` defines a specialist.

Example:

``` yaml
agent_type:
  id: shipping_information
  version: 1.0.0

  identity:
    name: Shipping Information Agent
    description: >
      Specialist for shipping, containers, bookings,
      vessels, ports, schedules and logistics procedures.

  model:
    provider: local
    model: qwen3-0.6b
    runtime: llama.cpp
    temperature: 0.2
    max_output_tokens: 256

  knowledge:
    rag_profile: shipping_information

  memory:
    enabled: true
    scopes:
      - caller
      - organization
      - conversation
      - task

  capabilities:
    - answer_shipping_questions
    - lookup_container
    - lookup_booking
    - lookup_vessel
    - lookup_schedule
    - take_message
    - schedule_callback

  channels:
    - voice
    - chat

  services:
    - shipping_service
    - customer_service

  policies:
    hallucination: strict
    require_sources: true
    minimum_rag_confidence: 0.72
```

------------------------------------------------------------------------

# 8. Agent Package

Every specialist should be distributable as an Agent Package.

``` text
shipping-information/
|
+-- agent.yaml
|
+-- prompts/
|   +-- system.md
|   +-- greeting.md
|   +-- policies.md
|
+-- rag/
|   +-- rag.yaml
|   +-- knowledge.manifest.yaml
|
+-- tools/
|   +-- container.lookup.yaml
|   +-- booking.lookup.yaml
|   +-- vessel.lookup.yaml
|
+-- services/
|   +-- shipping.yaml
|
+-- policies/
|   +-- data-access.yaml
|   +-- safety.yaml
|
+-- schemas/
|   +-- shipping.yaml
|
+-- tests/
```

Agent packages contain configuration, not secrets.

------------------------------------------------------------------------

# 9. Core Domain Model

``` text
AgentType
AgentVersion
AgentPackage
Agent
AgentInstance

Memory
MemoryFact
MemoryEvent
MemorySource
MemoryPolicy

KnowledgeSource
Document
DocumentVersion
DocumentChunk
Embedding
RAGProfile

Tool
ToolVersion
ToolPermission

Service
ServiceOperation
ServiceConnector

Conversation
ConversationParticipant
ConversationTurn
ConversationContext
ContextItem

Channel
VoiceSession
ChatSession
CallSession

Policy
PolicyRule
Permission
AuditEvent
```

------------------------------------------------------------------------

# 10. Domain Relationships

``` text
AgentType
   |
   +-- AgentVersion
   +-- RAGProfile
   +-- Tool
   +-- Policy
   +-- ServiceConnector
   +-- MemoryPolicy
   +-- ChannelConfig
```

``` text
Agent
   |
   +-- Conversations
   +-- Memories
   +-- Tasks
   +-- Installed Knowledge
```

``` text
Conversation
   |
   +-- ConversationTurn
   +-- ContextItem
   +-- ToolCall
   +-- MemoryEvent
```

``` text
KnowledgeSource
   |
   +-- Document
          |
          +-- DocumentVersion
                  |
                  +-- DocumentChunk
                          |
                          +-- Embedding
```

------------------------------------------------------------------------

# 11. Four Data Classes

## 11.1 Memory

What the agent remembers.

Examples:

``` text
Caller prefers English
Caller works for ABC Logistics
Caller frequently asks about export shipments
Caller previously discussed container MSCU1234567
```

## 11.2 Knowledge

What the agent has been taught.

Examples:

``` text
Shipping SOP
Carrier documentation rules
Port procedures
FAQ
Tariff explanation
Shipping terminology
```

## 11.3 Live Data

What is true now.

Examples:

``` text
Container status
Vessel ETA
Booking status
Gate appointment
Yard position
Shipment status
```

## 11.4 Conversation Context

What is required to answer the current interaction.

Examples:

``` text
Current intent
Current entities
Recent dialogue
Current task
Current tool result
Current RAG evidence
```

------------------------------------------------------------------------

# 12. Data Authority Hierarchy

When information conflicts:

``` text
1. Authoritative live service data
2. Verified transactional database data
3. Fresh local synchronized business data
4. Versioned domain knowledge
5. Persistent agent memory
6. Current conversational inference
7. LLM prior knowledge
```

Lower levels MUST NOT silently override higher levels.

------------------------------------------------------------------------

# 13. Persistent Agent Memory

Memory is stored durably on the server and selectively synchronized to
the phone.

Example:

``` yaml
memory:
  scope: caller
  subject_id: john-smith
  facts:

    - key: organization
      value: ABC Logistics
      confidence: 0.99

    - key: role
      value: Operations Manager
      confidence: 0.91

    - key: preferred_language
      value: en
      confidence: 0.95

    - key: common_topic
      value: export documentation
      confidence: 0.87
```

------------------------------------------------------------------------

# 14. Memory Scopes

``` text
GLOBAL
AGENT_TYPE
AGENT_INSTANCE
TENANT
USER
ORGANIZATION
CALLER
CUSTOMER
CONVERSATION
TASK
DOMAIN
```

Agent-specific memory must not automatically leak into another agent.

Shared user memory requires explicit policy.

------------------------------------------------------------------------

# 15. Memory Lifecycle

``` text
Conversation
    |
    v
Observation
    |
    v
Candidate memory
    |
    v
Validation / confidence
    |
    +---- low confidence ---> discard
    |
    v
Local memory
    |
    v
Sync queue
    |
    v
Server
    |
    v
PostgreSQL
```

Not every sentence should become persistent memory.

------------------------------------------------------------------------

# 16. Memory Enrichment

This is a core requirement.

``` text
Persistent Memory
       |
       v
Memory Enricher
       |
       +---- CRM
       +---- ERP
       +---- TMS
       +---- WMS
       +---- Shipping API
       +---- Port API
       |
       v
Enriched Context
```

Example:

``` text
MEMORY

John Smith
ABC Logistics
Container: MSCU1234567

LIVE ENRICHMENT

Status: DISCHARGED
Terminal: Chennai
Last Event: 08:32 IST
Booking: CONFIRMED
```

------------------------------------------------------------------------

# 17. Memory API

``` http
GET    /api/v1/agents/{agentId}/memory
GET    /api/v1/agents/{agentId}/memory/{memoryId}
POST   /api/v1/agents/{agentId}/memory
PATCH  /api/v1/agents/{agentId}/memory/{memoryId}
DELETE /api/v1/agents/{agentId}/memory/{memoryId}

POST   /api/v1/agents/{agentId}/memory/enrich
POST   /api/v1/agents/{agentId}/context
```

The API exposes business-safe operations, not arbitrary database access.

------------------------------------------------------------------------

# 18. PostgreSQL Server Schema

``` sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE agent_type (
    id              uuid PRIMARY KEY,
    code            text NOT NULL UNIQUE,
    name            text NOT NULL,
    version         text NOT NULL,
    configuration   jsonb NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent (
    id              uuid PRIMARY KEY,
    agent_type_id   uuid NOT NULL REFERENCES agent_type(id),
    tenant_id       uuid NOT NULL,
    name            text NOT NULL,
    status          text NOT NULL,
    configuration   jsonb NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
```

------------------------------------------------------------------------

# 19. Memory Schema

``` sql
CREATE TABLE agent_memory (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL,
    agent_id        uuid NOT NULL REFERENCES agent(id),
    scope           text NOT NULL,
    subject_type    text,
    subject_id      text,
    memory_type     text NOT NULL,
    key             text NOT NULL,
    value           jsonb NOT NULL,
    confidence      numeric(5,4),
    source_type     text,
    source_id       text,
    valid_from      timestamptz,
    valid_until     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_agent_memory_subject
ON agent_memory(agent_id, subject_type, subject_id);

CREATE INDEX idx_agent_memory_scope
ON agent_memory(agent_id, scope);
```

------------------------------------------------------------------------

# 20. Memory Embeddings

``` sql
CREATE TABLE memory_embedding (
    memory_id       uuid PRIMARY KEY
        REFERENCES agent_memory(id)
        ON DELETE CASCADE,

    embedding       vector(384) NOT NULL,

    model_name      text NOT NULL,

    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX memory_embedding_hnsw
ON memory_embedding
USING hnsw (embedding vector_cosine_ops);
```

The vector dimension MUST match the selected embedding model.

------------------------------------------------------------------------

# 21. Knowledge Schema

``` sql
CREATE TABLE knowledge_source (
    id                 uuid PRIMARY KEY,
    tenant_id          uuid NOT NULL,
    agent_type_id      uuid NOT NULL REFERENCES agent_type(id),
    code               text NOT NULL,
    name               text NOT NULL,
    source_type        text NOT NULL,
    version            text NOT NULL,
    status             text NOT NULL,
    metadata           jsonb NOT NULL DEFAULT '{}',
    created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document (
    id                    uuid PRIMARY KEY,
    knowledge_source_id   uuid NOT NULL
        REFERENCES knowledge_source(id),
    title                 text NOT NULL,
    document_type         text,
    language              text,
    external_uri          text,
    checksum              text,
    created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_chunk (
    id              uuid PRIMARY KEY,
    document_id     uuid NOT NULL REFERENCES document(id),
    sequence_no     integer NOT NULL,
    content         text NOT NULL,
    section         text,
    page_no         integer,
    metadata        jsonb NOT NULL DEFAULT '{}'
);
```

------------------------------------------------------------------------

# 22. Knowledge Embeddings

``` sql
CREATE TABLE document_embedding (
    chunk_id        uuid PRIMARY KEY
        REFERENCES document_chunk(id)
        ON DELETE CASCADE,

    embedding       vector(384) NOT NULL,

    model_name      text NOT NULL,

    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX document_embedding_hnsw
ON document_embedding
USING hnsw (embedding vector_cosine_ops);
```

------------------------------------------------------------------------

# 23. PostgreSQL + pgvector Strategy

The server should use PostgreSQL for:

``` text
Relational data
Transactions
Business entities
Memory
Conversation
Knowledge metadata
Documents
Embeddings
Permissions
Audit
```

pgvector should be used for:

``` text
Semantic knowledge retrieval
Semantic memory retrieval
Conversation memory retrieval
Similarity matching
Potential recommendation use cases
```

pgvector supports exact and approximate nearest-neighbor search and can
combine vector search with normal PostgreSQL data operations.
turn0search0

------------------------------------------------------------------------

# 24. Mobile PGlite Data Plane

The phone uses PGlite as the local database.

Conceptually:

``` text
PGlite
 |
 +-- PostgreSQL relational tables
 |
 +-- JSONB
 |
 +-- PostgreSQL queries
 |
 +-- pgvector
 |
 +-- local agent memory
 |
 +-- local conversation
 |
 +-- local knowledge cache
 |
 +-- local business cache
 |
 +-- agent state
```

PGlite's API supports parameterized PostgreSQL queries and extension
loading. turn0search6

------------------------------------------------------------------------

# 25. Mobile Schema

The local schema should mirror the server domain model where useful.

``` text
agent
agent_type
agent_version

agent_memory
memory_embedding

conversation
conversation_turn
conversation_context

knowledge_source
document
document_chunk
document_embedding

local_business_cache

sync_state
sync_queue
task
caller
```

Only relevant rows are synchronized.

------------------------------------------------------------------------

# 26. Local PGlite Initialization

Conceptual TypeScript:

``` ts
import { PGlite } from "@electric-sql/pglite";
import { live } from "@electric-sql/pglite/live";
import { vector } from "@electric-sql/pglite/vector";

export async function createLocalDatabase(
  dataDir: string
) {
  const db = await PGlite.create(dataDir, {
    extensions: {
      live,
      vector
    }
  });

  await db.exec(`
    CREATE EXTENSION IF NOT EXISTS vector;
  `);

  return db;
}
```

The exact vector package/import should be pinned to the PGlite version
used by the implementation; current PGlite documentation demonstrates
loading the `vector` extension through the PGlite extension mechanism.
turn0search6

------------------------------------------------------------------------

# 27. Local Database Abstraction

Do not let the Agent Runtime directly depend on PGlite.

``` ts
export interface LocalAgentStore {

  query<T>(
    sql: string,
    params?: unknown[]
  ): Promise<T[]>;

  execute(
    sql: string,
    params?: unknown[]
  ): Promise<void>;

  transaction<T>(
    callback: () => Promise<T>
  ): Promise<T>;

  vectorSearch(
    request: VectorSearchRequest
  ): Promise<EvidenceItem[]>;

  close(): Promise<void>;
}
```

Implementation:

``` ts
export class PGliteAgentStore
  implements LocalAgentStore {

  constructor(
    private readonly db: PGlite
  ) {}

  async query<T>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {

    const result =
      await this.db.query<T>(
        sql,
        params
      );

    return result.rows;
  }

  async execute(
    sql: string,
    params: unknown[] = []
  ) {
    await this.db.query(
      sql,
      params
    );
  }

  async transaction<T>(
    callback: () => Promise<T>
  ): Promise<T> {

    await this.db.exec("BEGIN");

    try {
      const result = await callback();

      await this.db.exec("COMMIT");

      return result;

    } catch (error) {

      await this.db.exec("ROLLBACK");

      throw error;
    }
  }

  async close() {
    await this.db.close();
  }
}
```

------------------------------------------------------------------------

# 28. Server Repository Abstraction

``` ts
export interface RemoteAgentStore {

  queryMemory(
    request: MemoryQuery
  ): Promise<MemoryItem[]>;

  saveMemory(
    memory: MemoryItem
  ): Promise<void>;

  retrieveKnowledge(
    request: KnowledgeQuery
  ): Promise<EvidenceItem[]>;

  fetchBusinessData(
    request: DataRequest
  ): Promise<unknown>;
}
```

Implementations:

``` text
PostgresAgentStore
AgentApiStore
TestAgentStore
```

------------------------------------------------------------------------

# 29. Synchronization Abstraction

``` ts
export interface SyncStore {

  subscribe(
    shape: SyncShape
  ): Promise<SyncSubscription>;

  unsubscribe(
    subscriptionId: string
  ): Promise<void>;

  getStatus(): Promise<SyncStatus>;

  flushPendingChanges(): Promise<void>;
}
```

Implementation:

``` text
ElectricSyncStore
OfflineSyncStore
TestSyncStore
```

------------------------------------------------------------------------

# 30. Local + Remote + Sync

``` text
                 Agent Runtime
                      |
              +-------+-------+
              |               |
         LocalAgentStore   RemoteAgentStore
              |               |
           PGlite          Agent API
              |               |
              +-------+-------+
                      |
                  SyncStore
                      |
                   Electric
```

This is the core local-first plumbing.

------------------------------------------------------------------------

# 31. What Gets Synchronized

Good candidates:

``` text
Agent configuration
Agent permissions
Caller profile
Recent memory
Relevant persistent memory
Current conversation
Recent conversation turns
Relevant tasks
Selected knowledge chunks
Frequently used reference data
```

Do not synchronize:

``` text
Entire enterprise database
Entire pgvector index
All customers
All documents
All conversations
All embeddings
```

------------------------------------------------------------------------

# 32. Synchronization Model

``` text
                PostgreSQL
                     |
              Authoritative
                     |
                     v
                  Electric
                     |
          +----------+----------+
          |                     |
          v                     v
       Device A              Device B
        PGlite                PGlite
```

The server is the durable cross-device source of truth.

------------------------------------------------------------------------

# 33. Local RAG

The phone can perform RAG locally using PGlite + pgvector.

``` text
User Query
    |
    v
Local Query Analyzer
    |
    +--> exact lookup
    |
    +--> full-text lookup
    |
    +--> pgvector
    |
    v
Local Evidence
```

If local evidence is insufficient:

``` text
Local RAG miss
      |
      v
Server RAG
      |
      v
Relevant evidence
      |
      v
Local cache
```

------------------------------------------------------------------------

# 34. Hybrid RAG

Use:

``` text
SQL
+
Full-text search
+
pgvector
+
Metadata filtering
+
Optional reranking
```

Exact identifiers:

``` text
MSCU1234567
INMAA
BOOKING123
IMO1234567
```

should use structured/exact retrieval first.

Conceptual questions:

``` text
"What happens when documentation misses the cutoff?"
```

should use semantic retrieval.

------------------------------------------------------------------------

# 35. RAG Profile

``` yaml
rag_profile:
  id: shipping_information

  knowledge_sources:
    - shipping_manual
    - carrier_procedures
    - port_sop
    - shipping_faq

  retrieval:
    strategy: hybrid
    keyword_weight: 0.4
    semantic_weight: 0.6
    candidate_k: 12
    final_k: 4

  filters:
    tenant: required
    agent_type: required
    carrier: optional
    port: optional

  context:
    max_chunks: 4
    max_tokens: 1200

  policy:
    require_source: true
    minimum_confidence: 0.72
```

------------------------------------------------------------------------

# 36. Knowledge Ingestion

``` text
Document
   |
   v
Parser
   |
   v
Cleaner
   |
   v
Structure Detector
   |
   v
Domain-Aware Chunker
   |
   +------------+
   |            |
   v            v
Full Text     Embedding
                  |
                  v
               pgvector
```

Shipping chunk metadata:

``` yaml
metadata:
  domain: shipping
  topic: booking
  subtopic: documentation_cutoff
  carrier: MSC
  port: INMAA
  terminal: CCT
  document_version: 2026.08
  effective_from: 2026-08-01
  language: en
```

------------------------------------------------------------------------

# 37. Live Business Data

RAG does not replace live business systems.

Example:

``` text
Knowledge:
"Documentation must normally be submitted before cutoff."

Live Data:
"Booking ABC123 documentation cutoff is 18:00 today."
```

The second statement MUST come from an authoritative service.

------------------------------------------------------------------------

# 38. Service Gateway

The mobile agent should not directly connect to every enterprise system.

``` text
PHONE
  |
  v
Agent Service Gateway
  |
  +-- ERP
  +-- CRM
  +-- TMS
  +-- WMS
  +-- Shipping
  +-- Port
  +-- Vessel
```

The gateway handles:

-   authentication;
-   authorization;
-   tenant isolation;
-   rate limiting;
-   caching;
-   retries;
-   circuit breaking;
-   response normalization;
-   audit.

------------------------------------------------------------------------

# 39. Service Connector

``` ts
export interface ServiceConnector {

  id(): string;

  operations(): ServiceOperation[];

  execute(
    operation: string,
    input: unknown,
    context: ServiceContext
  ): Promise<unknown>;
}
```

Registry:

``` ts
export class ServiceRegistry {

  private connectors =
    new Map<string, ServiceConnector>();

  register(
    connector: ServiceConnector
  ) {
    this.connectors.set(
      connector.id(),
      connector
    );
  }

  get(id: string) {

    const connector =
      this.connectors.get(id);

    if (!connector) {
      throw new Error(
        `Service connector not found: ${id}`
      );
    }

    return connector;
  }
}
```

------------------------------------------------------------------------

# 40. Shipping Connector

``` ts
export class ShippingServiceConnector
  implements ServiceConnector {

  id() {
    return "shipping";
  }

  operations() {
    return [
      {
        id: "get_container",
        permission: "shipping.read"
      },
      {
        id: "get_booking",
        permission: "shipping.read"
      },
      {
        id: "get_vessel",
        permission: "shipping.read"
      }
    ];
  }

  async execute(
    operation: string,
    input: any,
    context: ServiceContext
  ) {

    switch (operation) {

      case "get_container":
        return context.http.get(
          `/containers/${input.containerNo}`
        );

      case "get_booking":
        return context.http.get(
          `/bookings/${input.bookingNo}`
        );

      case "get_vessel":
        return context.http.get(
          `/vessels/${input.vesselId}`
        );

      default:
        throw new Error(
          `Unsupported operation: ${operation}`
        );
    }
  }
}
```

------------------------------------------------------------------------

# 41. Live Data Freshness Policy

``` yaml
freshness:

  caller_profile:
    max_age: 24h

  shipping_sop:
    max_age: 7d

  container_status:
    max_age: 0s

  vessel_position:
    max_age: 5m

  booking_status:
    max_age: 1m
```

The Context Manager decides whether local data is fresh enough.

------------------------------------------------------------------------

# 42. Context Architecture

``` text
+--------------------------------+
| SYSTEM                         |
| Agent identity + policies      |
+--------------------------------+
| SESSION                        |
| Channel + session state       |
+--------------------------------+
| CALLER                         |
| Profile + preferences         |
+--------------------------------+
| TASK                           |
| Intent + entities + state     |
+--------------------------------+
| MEMORY                         |
| Relevant persistent facts      |
+--------------------------------+
| KNOWLEDGE                      |
| RAG evidence                   |
+--------------------------------+
| LIVE DATA                      |
| Current verified information  |
+--------------------------------+
| RECENT DIALOGUE                |
| Last N turns                   |
+--------------------------------+
```

------------------------------------------------------------------------

# 43. Context Planner

``` ts
export interface ContextPlanner {

  plan(
    input: string,
    state: ConversationState
  ): Promise<ContextPlan>;
}

export interface ContextPlan {

  intent: string;

  entities:
    Record<string, unknown>;

  memoryQueries:
    MemoryQuery[];

  knowledgeQuery?:
    KnowledgeQuery;

  serviceCalls:
    ServiceCallPlan[];
}
```

Example:

``` json
{
  "intent": "container_status",
  "entities": {
    "containerNo": "MSCU1234567"
  },
  "memoryQueries": [
    {
      "scope": "caller"
    }
  ],
  "serviceCalls": [
    {
      "service": "shipping",
      "operation": "get_container",
      "arguments": {
        "containerNo": "MSCU1234567"
      }
    }
  ]
}
```

------------------------------------------------------------------------

# 44. Context Manager

``` ts
export interface ContextRequest {
  agentId: string;
  conversationId: string;
  input: string;
  channel: "voice" | "chat";
}

export interface ContextPack {
  system: string;
  caller: unknown;
  memory: MemoryItem[];
  knowledge: EvidenceItem[];
  liveData: LiveDataItem[];
  task: TaskContext;
  recentTurns: ConversationTurn[];
}

export interface ContextManager {

  build(
    request: ContextRequest
  ): Promise<ContextPack>;
}
```

------------------------------------------------------------------------

# 45. Context Manager Implementation

``` ts
export class DefaultContextManager
  implements ContextManager {

  constructor(
    private readonly planner: ContextPlanner,
    private readonly memory: MemoryManager,
    private readonly rag: RagService,
    private readonly services: ServiceRegistry,
    private readonly conversation: ConversationRepository
  ) {}

  async build(
    request: ContextRequest
  ): Promise<ContextPack> {

    const state =
      await this.conversation.getState(
        request.conversationId
      );

    const plan =
      await this.planner.plan(
        request.input,
        state
      );

    const memory =
      await this.memory.retrieve(
        plan.memoryQueries
      );

    const knowledge =
      plan.knowledgeQuery
        ? await this.rag.search(
            plan.knowledgeQuery
          )
        : { items: [] };

    const liveData =
      await this.executeLiveCalls(
        plan.serviceCalls
      );

    return {
      system: state.systemPrompt,
      caller: state.caller,
      memory,
      knowledge: knowledge.items,
      liveData,
      task: plan.task,
      recentTurns:
        await this.conversation.recentTurns(
          request.conversationId,
          12
        )
    };
  }
}
```

------------------------------------------------------------------------

# 46. Agent Runtime

``` ts
export interface AgentRuntime {

  startSession(
    input: SessionInput
  ): Promise<AgentSession>;

  process(
    session: AgentSession,
    input: UserInput
  ): Promise<AgentResponse>;

  endSession(
    session: AgentSession
  ): Promise<void>;
}
```

Implementation:

``` ts
export class DefaultAgentRuntime
  implements AgentRuntime {

  constructor(
    private readonly stateMachine:
      ConversationStateMachine,

    private readonly contextManager:
      ContextManager,

    private readonly model:
      LanguageModel,

    private readonly policy:
      PolicyEngine,

    private readonly tools:
      ToolRegistry,

    private readonly memory:
      MemoryManager
  ) {}

  async process(
    session: AgentSession,
    input: UserInput
  ): Promise<AgentResponse> {

    const state =
      this.stateMachine.current(session);

    const context =
      await this.contextManager.build({
        agentId: session.agentId,
        conversationId:
          session.conversationId,
        input: input.text,
        channel: input.channel
      });

    const proposal =
      await this.model.generateStructured({
        context,
        state
      });

    const decision =
      await this.policy.validate(
        proposal,
        session
      );

    if (!decision.allowed) {
      return this.handlePolicyRejection(
        session,
        decision
      );
    }

    const result =
      await this.tools.execute(
        decision.action
      );

    await this.memory.observe(
      session,
      input,
      proposal,
      result
    );

    return this.composeResponse(
      proposal,
      result
    );
  }
}
```

------------------------------------------------------------------------

# 47. Language Model Abstraction

``` ts
export interface LanguageModel {

  generate(
    request: GenerationRequest
  ): Promise<ModelResponse>;

  generateStream(
    request: GenerationRequest
  ): AsyncIterable<ModelDelta>;

  generateStructured<T>(
    request: StructuredGenerationRequest
  ): Promise<T>;
}
```

Implementations:

``` text
LocalQwenLlamaCpp
LocalQwenOnnx
RemoteLLM
TestLLM
```

The Agent Runtime does not care which model is used.

------------------------------------------------------------------------

# 48. Tool Architecture

``` ts
export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  inputSchema: object;
  permissions: string[];
}

export interface Tool {

  definition():
    ToolDefinition;

  execute(
    input: unknown,
    context: ToolContext
  ): Promise<ToolResult>;
}
```

Example:

``` ts
export class GetContainerStatusTool
  implements Tool {

  definition() {
    return {
      id: "shipping.container.status",
      name: "Get container status",
      description:
        "Returns latest container status",
      inputSchema: {
        type: "object",
        required: ["containerNo"],
        properties: {
          containerNo: {
            type: "string"
          }
        }
      },
      permissions: [
        "shipping.read"
      ]
    };
  }

  async execute(
    input: any,
    context: ToolContext
  ) {

    validateContainerInput(input);

    return context.services.shipping
      .getContainer(
        input.containerNo
      );
  }
}
```

------------------------------------------------------------------------

# 49. Policy Engine

The LLM proposes an action.

The Policy Engine decides whether it is allowed.

``` text
LLM
 |
 v
Structured proposal
 |
 v
Schema validation
 |
 v
Permission check
 |
 v
Business policy
 |
 v
Tool execution
```

Never allow arbitrary LLM-generated SQL, shell commands or HTTP
requests.

------------------------------------------------------------------------

# 50. Conversation State Machine

``` ts
export enum ConversationState {

  START,

  GREETING,

  IDENTIFYING_CALLER,

  UNDERSTANDING_PURPOSE,

  RETRIEVING_CONTEXT,

  ANSWERING,

  EXECUTING_TOOL,

  CONFIRMING,

  ESCALATING,

  ENDING,

  ENDED
}
```

State transitions are deterministic.

------------------------------------------------------------------------

# 51. Conversation Model

``` sql
CREATE TABLE conversation (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL,
    agent_id        uuid NOT NULL REFERENCES agent(id),
    channel         text NOT NULL,
    status          text NOT NULL,
    started_at      timestamptz NOT NULL DEFAULT now(),
    ended_at        timestamptz
);

CREATE TABLE conversation_turn (
    id              uuid PRIMARY KEY,
    conversation_id uuid NOT NULL
        REFERENCES conversation(id),

    sequence_no     integer NOT NULL,
    speaker         text NOT NULL,
    content         text NOT NULL,
    intent          text,
    metadata        jsonb NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now()
);
```

------------------------------------------------------------------------

# 52. Voice and Chat Are Equal Channels

The most important application design rule is:

``` text
                 Agent Runtime
                      |
          +-----------+-----------+
          |                       |
        Voice                    Chat
          |                       |
       ASR/TTS                  Text UI
          |                       |
          +-----------+-----------+
                      |
                 Same Context
                 Same Memory
                 Same RAG
                 Same Tools
                 Same Policies
```

Do not build a separate chatbot brain and telephone brain.

------------------------------------------------------------------------

# 53. Chat Interface

Conceptual UI:

``` text
+------------------------------------------------+
| Shipping Information Agent                     |
+------------------------------------------------+
|                                                |
| User: Where is MSCU1234567?                    |
|                                                |
| AI: The latest status is Discharged at         |
|     Chennai Container Terminal.                |
|                                                |
| Source: Shipping Service                       |
| Updated: 08:32 IST                             |
|                                                |
+------------------------------------------------+
| Type a message...               [Send] [🎙]    |
+------------------------------------------------+
```

The microphone button switches to the voice channel while preserving
conversation context.

------------------------------------------------------------------------

# 54. Chat Adapter

``` ts
class ChatChannelAdapter {

  constructor(
    private readonly runtime:
      AgentRuntime
  ) {}

  async send(
    session: AgentSession,
    text: string
  ) {

    return this.runtime.process(
      session,
      {
        channel: "chat",
        text
      }
    );
  }
}
```

------------------------------------------------------------------------

# 55. Voice Architecture

``` text
Phone / VoIP
    |
    v
Telecom Integration
    |
    v
Audio Engine
    |
    v
VAD
    |
    v
Streaming ASR
    |
    v
Agent Runtime
    |
    v
Streaming LLM
    |
    v
Streaming TTS
    |
    v
Audio Engine
    |
    v
Caller
```

------------------------------------------------------------------------

# 56. Voice Channel Adapter

``` ts
class VoiceChannelAdapter {

  constructor(
    private readonly asr: SpeechRecognizer,
    private readonly tts: SpeechSynthesizer,
    private readonly runtime: AgentRuntime
  ) {}

  async handle(
    session: AgentSession
  ) {

    for await (
      const utterance of this.asr.listen()
    ) {

      const response =
        await this.runtime.process(
          session,
          {
            channel: "voice",
            text: utterance.text
          }
        );

      await this.tts.speak(
        response.text
      );
    }
  }
}
```

Production implementation must support:

-   partial transcripts;
-   cancellation;
-   barge-in;
-   audio buffering;
-   turn detection;
-   interruption;
-   streaming response.

------------------------------------------------------------------------

# 57. Barge-In

``` text
TTS speaking
     |
     v
VAD detects caller
     |
     v
STOP TTS
     |
     v
Flush output
     |
     v
ASR
     |
     v
Agent Runtime
```

This is necessary for natural telephone interaction.

------------------------------------------------------------------------

# 58. Android Architecture

``` text
android/
|
+-- app/
|
+-- feature-agent/
|
+-- feature-chat/
|
+-- feature-call/
|
+-- feature-memory/
|
+-- feature-settings/
|
+-- telecom/
|
+-- audio/
|
+-- sync/
|
+-- database/
|
+-- agent-runtime/
|
+-- model-runtime/
|
+-- speech/
|
+-- security/
|
+-- diagnostics/
```

------------------------------------------------------------------------

# 59. Android Responsibility Split

Kotlin/native side:

``` text
Android lifecycle
Telecom
Permissions
Contacts
Notifications
Audio routing
Application state
Native bridges
```

JS/WASM/application side:

``` text
PGlite
Agent Runtime
Context
RAG
Memory
Electric integration
Agent configuration
Chat state
```

Native model/speech runtimes may be connected through JNI/FFI where
appropriate.

------------------------------------------------------------------------

# 60. PGlite Integration Strategy

The architecture should NOT hard-code the assumption that PGlite is
directly instantiated from arbitrary Kotlin code.

Instead:

``` text
Android Application
       |
       v
Agent Data API
       |
       v
LocalAgentStore
       |
       v
PGlite
```

The PGlite implementation can be hosted through the chosen JS/WASM
execution environment.

The production spike MUST validate:

-   PGlite startup time;
-   persistence;
-   file storage;
-   WebAssembly runtime compatibility;
-   Android lifecycle;
-   background behavior;
-   memory;
-   pgvector;
-   Electric integration;
-   database corruption/recovery behavior.

------------------------------------------------------------------------

# 61. PGlite Live Queries

PGlite has a `live` extension that can subscribe to queries and receive
updated results when underlying tables change. It supports basic live
queries, incremental queries and lower-level change streams.
turn0search10

This can be useful for:

``` text
Agent state
Chat UI
Conversation updates
Memory updates
Synchronization updates
Task lists
```

Example:

``` ts
const subscription =
  pg.live.query(`
    SELECT *
    FROM agent_memory
    WHERE agent_id = $1
    ORDER BY updated_at DESC
  `, [agentId]);
```

Use the exact current API for the pinned PGlite version.

------------------------------------------------------------------------

# 62. Local Memory + Live Queries

``` text
PostgreSQL
     |
 Electric
     |
 PGlite
     |
 live query
     |
 Context / UI
```

When synchronized memory changes, the local agent can react without
manually polling.

------------------------------------------------------------------------

# 63. Local Agent Store

``` ts
export interface LocalAgentStore {

  getAgent(
    agentId: string
  ): Promise<Agent>;

  getMemory(
    query: MemoryQuery
  ): Promise<MemoryItem[]>;

  saveMemory(
    item: MemoryItem
  ): Promise<void>;

  getConversation(
    id: string
  ): Promise<Conversation>;

  appendTurn(
    turn: ConversationTurn
  ): Promise<void>;

  searchKnowledge(
    query: KnowledgeQuery
  ): Promise<EvidenceItem[]>;

  searchMemory(
    query: MemorySemanticQuery
  ): Promise<MemoryItem[]>;
}
```

------------------------------------------------------------------------

# 64. Memory Manager

``` ts
export interface MemoryManager {

  retrieve(
    queries: MemoryQuery[]
  ): Promise<MemoryItem[]>;

  observe(
    session: AgentSession,
    input: UserInput,
    proposal: unknown,
    result: unknown
  ): Promise<void>;

  enrich(
    request: EnrichmentRequest
  ): Promise<EnrichmentResult>;
}
```

Implementation:

``` text
MemoryManager
 |
 +-- LocalMemoryRepository
 |
 +-- RemoteMemoryRepository
 |
 +-- MemoryEnricher
 |
 +-- MemoryPolicy
 |
 +-- MemoryConflictResolver
```

------------------------------------------------------------------------

# 65. Memory Conflict Resolution

Every memory carries:

``` text
source
confidence
observed_at
updated_at
valid_from
valid_until
```

Example:

``` json
{
  "key": "preferred_language",
  "value": "en",
  "source": "caller_preference",
  "confidence": 0.95,
  "observed_at": "2026-08-12T08:30:00Z"
}
```

New explicit facts should supersede older inferred facts according to
policy.

------------------------------------------------------------------------

# 66. Service Data Overrides Memory

Example:

``` text
Memory:
Container status = Loaded

Live Service:
Container status = Discharged
```

Answer:

``` text
Discharged
```

Then optionally update memory.

------------------------------------------------------------------------

# 67. Context Source Selection

``` ts
async function resolveData(
  requirement: DataRequirement
) {

  const local =
    await localStore.get(requirement);

  if (
    local &&
    local.age <= requirement.maxAge
  ) {
    return local;
  }

  if (
    requirement.allowRemote &&
    network.isAvailable()
  ) {
    return remoteService.fetch(
      requirement
    );
  }

  return local ?? {
    status: "unavailable"
  };
}
```

------------------------------------------------------------------------

# 68. Evidence Pack

Do not dump the whole RAG database into the prompt.

``` json
{
  "query": "MSC documentation cutoff Chennai",
  "sources": [
    {
      "title": "MSC Export Documentation Procedure",
      "section": "Documentation Cutoff",
      "content": "...",
      "confidence": 0.94
    },
    {
      "title": "Chennai Export SOP",
      "section": "Documentation",
      "content": "...",
      "confidence": 0.88
    }
  ]
}
```

The Context Manager compresses this into the model's context budget.

------------------------------------------------------------------------

# 69. Context Budget

Example:

``` yaml
context_budget:
  max_tokens: 3000

  system: 500
  memory: 400
  knowledge: 1000
  live_data: 500
  recent_dialogue: 600
```

Actual values should be benchmarked against the selected model.

------------------------------------------------------------------------

# 70. Context Compression

Long conversations:

``` text
Turn 1
Turn 2
...
Turn 30
```

become:

``` text
Conversation Summary
+
Last 6 turns
+
Relevant semantic memory
```

This prevents context growth from overwhelming a small model.

------------------------------------------------------------------------

# 71. RAG Compression

``` text
Retrieve 12
     |
     v
Rerank
     |
     v
Select 4
     |
     v
Compress
     |
     v
800–1200 tokens
```

This is especially important for a 0.6B-class model.

------------------------------------------------------------------------

# 72. Local RAG Cache

The phone should cache the most useful knowledge.

``` yaml
cache:
  max_documents: 5000
  max_size_mb: 150
  ttl_days: 30

  priority:
    current_agent: high
    recent_topics: high
    frequent_topics: high
    old_topics: low
```

These are initial engineering targets.

------------------------------------------------------------------------

# 73. Knowledge Update Flow

``` text
New Document
      |
      v
Ingestion
      |
      v
Chunk
      |
      v
Embedding
      |
      v
PostgreSQL + pgvector
      |
      v
Knowledge Version
      |
      v
Relevant device cache
      |
      v
PGlite
```

Use checksums to avoid reprocessing unchanged documents.

------------------------------------------------------------------------

# 74. Agent Runtime Dependency Graph

``` text
Application
 |
 +-- AgentRuntime
 |     |
 |     +-- ContextManager
 |     +-- PolicyEngine
 |     +-- ToolRegistry
 |     +-- MemoryManager
 |     +-- LanguageModel
 |
 +-- Channels
 |     +-- Voice
 |     +-- Chat
 |
 +-- Infrastructure
       +-- PGlite
       +-- Electric
       +-- Agent API
       +-- Service Gateway
       +-- Model Runtime
       +-- Speech Runtime
```

------------------------------------------------------------------------

# 75. Clean Architecture

``` text
+------------------------------------------------+
| Presentation                                   |
| Chat / Call / Agent UI                         |
+------------------------+-----------------------+
                         |
+------------------------v-----------------------+
| Application                                     |
| Agent Runtime / Use Cases / Context            |
+------------------------+-----------------------+
                         |
+------------------------v-----------------------+
| Domain                                          |
| Agent / Memory / RAG / Tool / Policy            |
+------------------------+-----------------------+
                         |
+------------------------v-----------------------+
| Infrastructure                                  |
| PGlite / Electric / PostgreSQL / APIs / AI     |
+------------------------------------------------+
```

The domain layer should not depend on PGlite, PostgreSQL, Android or a
particular LLM.

------------------------------------------------------------------------

# 76. Plugin Architecture

``` ts
export interface AgentPlugin {

  id(): string;

  register(
    container: ServiceContainer
  ): void;
}
```

Possible plugins:

``` text
QwenModelPlugin
PGlitePlugin
ElectricPlugin
ShippingAgentPlugin
YardAgentPlugin
CalendarPlugin
CRMPlugin
VoicePlugin
ChatPlugin
```

------------------------------------------------------------------------

# 77. Shipping Agent Plugin

``` ts
export class ShippingAgentPlugin
  implements AgentPlugin {

  id() {
    return "shipping-agent";
  }

  register(
    container: ServiceContainer
  ) {

    container.register(
      "shipping.service",
      () =>
        new ShippingServiceConnector()
    );

    container.register(
      "shipping.container.tool",
      () =>
        new GetContainerStatusTool()
    );
  }
}
```

------------------------------------------------------------------------

# 78. Application Bootstrap

``` ts
const container =
  new ServiceContainer();

container.register(
  "localStore",
  () =>
    new PGliteAgentStore(
      localDatabase
    )
);

container.register(
  "sync",
  () =>
    new ElectricSyncStore(
      electricClient
    )
);

container.register(
  "model",
  () =>
    new LlamaCppQwenRuntime(
      modelConfig
    )
);

container.register(
  "memory",
  () =>
    new MemoryManagerImpl(
      container.get("localStore"),
      container.get("remoteStore"),
      container.get("memoryEnricher")
    )
);

container.register(
  "rag",
  () =>
    new HybridRagService(
      container.get("keywordSearch"),
      container.get("vectorSearch"),
      container.get("reranker")
    )
);

container.register(
  "context",
  () =>
    new DefaultContextManager(
      container.get("planner"),
      container.get("memory"),
      container.get("rag"),
      container.get("services"),
      container.get("conversation")
    )
);

container.register(
  "agentRuntime",
  () =>
    new DefaultAgentRuntime(
      container.get("stateMachine"),
      container.get("context"),
      container.get("model"),
      container.get("policy"),
      container.get("tools"),
      container.get("memory")
    )
);
```

------------------------------------------------------------------------

# 79. Starting an Agent

``` ts
const agent =
  await agentRegistry.load(
    "shipping_information"
  );

const session =
  await agentRuntime.startSession({
    agentId: agent.id,
    channel: "chat",
    userId
  });

const response =
  await agentRuntime.process(
    session,
    {
      channel: "chat",
      text:
        "Where is MSCU1234567?"
    }
  );
```

The same runtime is used by voice.

------------------------------------------------------------------------

# 80. Example Shipping Interaction

Caller:

> "Where is container MSCU1234567?"

Pipeline:

``` text
ASR
 |
 v
Intent extraction
 |
 v
Entity:
MSCU1234567
 |
 v
Local PGlite
 |
 +-- Caller memory
 +-- Cached container data
 |
 v
Context Planner
 |
 +-- local memory
 +-- local RAG
 +-- live shipping service
 |
 v
Latest container status
 |
 v
Context Manager
 |
 v
Qwen3-0.6B
 |
 v
Response
 |
 +-- Chat text
 |
 +-- TTS
```

------------------------------------------------------------------------

# 81. Example Context

``` text
SYSTEM

You are the Shipping Information Agent.
Never invent current shipment information.

CALLER

John Smith
ABC Logistics

MEMORY

John frequently handles export shipments.

TASK

Intent: container_status
Container: MSCU1234567

LIVE DATA

Status: DISCHARGED
Terminal: Chennai Container Terminal
Last event: 08:32 IST

KNOWLEDGE

Terminal gate-out procedure...

RECENT DIALOGUE

...
```

------------------------------------------------------------------------

# 82. Agent Router

Eventually:

``` text
Incoming interaction
       |
       v
Agent Router
       |
       +--> Shipping Agent
       |
       +--> Yard Agent
       |
       +--> ERP Agent
       |
       +--> Personal Agent
       |
       +--> Customer Support
```

The router can use deterministic classification before invoking a model.

------------------------------------------------------------------------

# 83. Multiple Agents

The same platform can run:

``` text
Shipping Information Agent
Container Tracking Agent
Yard Operations Agent
ERP Support Agent
Customer Service Agent
Personal Secretary
Travel Agent
```

Each has its own:

``` text
Knowledge
Memory policy
Tools
Services
Permissions
Prompt
Voice
Model configuration
```

------------------------------------------------------------------------

# 84. Yard Management Agent

Example:

``` yaml
id: yard_operations

knowledge:
  rag_profile: yard_operations

services:
  - yard_management
  - container
  - equipment

tools:
  - yard.lookup_container
  - yard.lookup_slot
  - yard.get_move_status
  - yard.create_move_request

policies:
  operational_commands:
    require_confirmation: true
```

This aligns naturally with a container-yard domain.

------------------------------------------------------------------------

# 85. Personal Secretary Agent

``` yaml
id: personal_secretary

services:
  - calendar
  - contacts
  - messaging

tools:
  - calendar.find
  - calendar.create
  - messaging.send
  - contacts.lookup

policies:
  message_send:
    require_confirmation: true
```

------------------------------------------------------------------------

# 86. Agent-to-Agent Communication

Future support:

``` text
Shipping Agent
      |
      v
Yard Agent
      |
      v
Shipping Agent
      |
      v
Caller
```

Use typed requests:

``` ts
interface AgentRequest {

  fromAgent: string;

  toAgent: string;

  task: string;

  context:
    Record<string, unknown>;

  permissions:
    string[];
}
```

Agents should not receive unrestricted shared memory.

------------------------------------------------------------------------

# 87. Security Model

Every tool has permissions.

``` yaml
tool:
  id: shipping.container.lookup

  permissions:
    - shipping.read
```

Agent instance:

``` yaml
permissions:
  - shipping.read
  - caller.read
  - calendar.read
```

Authorization is enforced outside the LLM.

------------------------------------------------------------------------

# 88. Tenant Isolation

Every major server table should contain:

``` text
tenant_id
```

Tenant filtering must be enforced in:

-   API layer;
-   service layer;
-   database policies where appropriate;
-   RAG queries;
-   memory queries;
-   synchronization shapes.

Never depend on the prompt to enforce tenant isolation.

------------------------------------------------------------------------

# 89. Authentication

``` text
Phone
 |
 v
Identity Provider
 |
 v
Short-Lived Access Token
 |
 v
Agent API
 |
 v
Service Gateway
```

Do not embed long-lived enterprise credentials in the phone.

> **ADR-0010 (accepted):** the Agent API and the Service Gateway verify the short-lived access
> token as a JWT against the identity provider's published keys (`packages/auth`). The tenant and
> subject come from the verified claims. See `ADR/0010-authentication-adapter.md`.
>
> **ADR-0015 (accepted):** a deployment in front of an AppWithAI-generated application has no
> identity provider; `AUTH_MODE=appwithai` takes the caller from the application's own session.
> The phone signs in with the application's password on one origin shared with the application's
> `/api/auth/*`, the session is the application's HttpOnly cookie (no token in script), and the
> server checks it at the application's `GET /api/me` (cached 30 s; an outage is `unavailable`,
> never signed out). See `ADR/0015-appwithai-session-sign-in.md`.

------------------------------------------------------------------------

# 90. RAG Security

Semantic similarity does not imply authorization.

Every RAG query must enforce:

``` text
tenant_id
agent_type_id
access_scope
document_permissions
```

before semantic results are returned.

------------------------------------------------------------------------

# 91. Tool Security

LLM output:

``` text
JSON proposal
    |
    v
Schema validation
    |
    v
Permission validation
    |
    v
Policy validation
    |
    v
Tool execution
```

Never:

``` text
LLM -> arbitrary SQL
LLM -> arbitrary shell
LLM -> arbitrary HTTP
```

------------------------------------------------------------------------

# 92. Privacy

Recommended defaults:

``` yaml
privacy:
  local_inference: true
  cloud_llm: false
  raw_audio_retention: false
  transcript_retention: configurable
  memory_retention: configurable
```

------------------------------------------------------------------------

# 93. Data Retention

Example:

``` yaml
retention:
  raw_audio: 0d
  raw_transcript: 7d
  conversation_summary: 365d
  persistent_memory: until_deleted
  audit_events: 365d
```

Production values depend on business/legal requirements.

------------------------------------------------------------------------

# 94. Offline Mode

When offline:

``` text
Local Agent Configuration
+
PGlite Memory
+
PGlite Knowledge
+
Cached Business Data
+
Local LLM
+
Local ASR
+
Local TTS
```

If live information is unavailable:

``` text
Agent:
"I don't currently have a connection to the
shipping system, so I can't reliably provide
the latest container status."
```

Do not hallucinate.

------------------------------------------------------------------------

# 95. Online Mode

When online:

``` text
Electric synchronization
+
Remote memory
+
Server RAG
+
Live APIs
+
Knowledge updates
+
Agent updates
```

The Context Manager chooses the cheapest source satisfying the freshness
requirement.

------------------------------------------------------------------------

# 96. 2 GB RAM Strategy

The 2 GB constraint requires the architecture to treat memory as a
first-class resource.

Initial targets:

``` text
Application/runtime     300–500 MB
LLM runtime/model       300–500 MB
ASR                     100–250 MB
TTS                     100–200 MB
Database/cache           20–150 MB
Headroom                200–400 MB
```

These are engineering targets, not guarantees.

The actual device must be benchmarked.

------------------------------------------------------------------------

# 97. PGlite Memory Considerations

PGlite's packaged runtime is small, but the database runtime, WASM
memory, indexes, cached pages, knowledge data, model and speech runtimes
all contribute to the application's real memory footprint.

Therefore:

``` text
PGlite binary size
      !=
complete application RAM usage
```

The implementation must measure resident memory while:

``` text
PGlite
+
pgvector
+
Qwen
+
ASR
+
TTS
+
Chat
```

are simultaneously active.

------------------------------------------------------------------------

# 98. Model Strategy

Initial candidate:

``` text
Qwen3-0.6B
4-bit quantization
GGUF
llama.cpp
ARM64
```

The model runtime must remain replaceable.

Possible implementations:

``` text
LlamaCppRuntime
OnnxRuntime
MLC
RemoteRuntime
TestRuntime
```

The final runtime should be selected through device benchmarks.

------------------------------------------------------------------------

# 99. Speech Strategy

Initial candidate stack:

``` text
VAD
 |
 v
Streaming ASR
 |
 v
Agent Runtime
 |
 v
TTS
```

Sherpa-ONNX is a strong candidate for local speech processing.

The speech layer should remain behind:

``` ts
interface SpeechRecognizer {}
interface SpeechSynthesizer {}
interface VoiceActivityDetector {}
```

so models can be replaced.

------------------------------------------------------------------------

# 100. Model Lifecycle

Do not necessarily keep every model resident.

``` text
IDLE
 |
 v
Incoming call/message
 |
 v
Load required runtime
 |
 v
Conversation
 |
 v
Unload/release
 |
 v
IDLE
```

However, preloading should be benchmarked because repeated model startup
may hurt voice latency.

------------------------------------------------------------------------

# 101. Performance Architecture

Primary optimization rules:

``` text
Small quantized model
+
Streaming inference
+
Short responses
+
Small context
+
Local retrieval
+
SQL first for exact identifiers
+
Metadata filtering
+
Cached service results
+
Selective synchronization
```

------------------------------------------------------------------------

# 102. Latency Targets

Initial engineering targets:

``` text
Local PGlite lookup       1–20 ms
Local retrieval           5–50 ms
Remote RAG               30–150 ms
Reranking                10–50 ms
Service API              30–300 ms
Context assembly          5–30 ms
LLM first token          device dependent
TTS startup              device dependent
```

These are targets for benchmarking, not guarantees.

------------------------------------------------------------------------

# 103. Service Resilience

Use:

``` text
Timeout
Retry
Circuit breaker
Cache
Fallback
```

Example:

``` text
Service unavailable
       |
       v
Cached value?
       |
   +---+---+
   |       |
  yes      no
   |       |
   v       v
answer   disclose
freshness limitation
```

------------------------------------------------------------------------

# 104. Observability

Track:

``` text
ASR latency
LLM first-token latency
LLM tokens/sec
TTS startup latency
RAG latency
PGlite query latency
Electric sync latency
Service API latency
Tool success rate
Memory usage
CPU usage
Battery usage
Thermal state
RAG confidence
Fallback rate
Task completion
```

------------------------------------------------------------------------

# 105. Trace Model

Each interaction gets a trace ID.

``` text
trace_id
 |
 +-- ASR
 +-- context planning
 +-- memory retrieval
 +-- RAG
 +-- service API
 +-- tool
 +-- LLM
 +-- TTS
```

This allows end-to-end debugging.

------------------------------------------------------------------------

# 106. Testing Strategy

All infrastructure must be replaceable.

Production:

``` text
PGliteStore
PgVectorRag
QwenRuntime
ShippingService
ElectricSync
```

Testing:

``` text
FakeLocalStore
FakeRag
DeterministicModel
FakeShippingService
FakeSync
```

------------------------------------------------------------------------

# 107. Agent Test

``` yaml
test:
  name: container_status

  input:
    text: "Where is MSCU1234567?"

  expected:
    intent: container_status

    entities:
      containerNo: MSCU1234567

    service:
      operation: get_container

    answer_contains:
      - MSCU1234567
      - Discharged
```

------------------------------------------------------------------------

# 108. RAG Evaluation

Measure:

``` text
Recall@K
Precision@K
MRR
citation accuracy
answer faithfulness
retrieval latency
```

Maintain a benchmark corpus of shipping questions and expected sources.

------------------------------------------------------------------------

# 109. Agent Evaluation

Measure:

``` text
Intent accuracy
Entity extraction accuracy
Tool selection accuracy
Policy compliance
Hallucination rate
Escalation accuracy
Task completion
Conversation recovery
```

------------------------------------------------------------------------

# 110. Voice Evaluation

Measure:

``` text
Word Error Rate
Turn detection accuracy
Barge-in latency
ASR latency
LLM first-token latency
TTS startup latency
End-to-end response latency
```

------------------------------------------------------------------------

# 111. Chat Evaluation

Measure:

``` text
First-token latency
Streaming smoothness
RAG grounding
Tool correctness
Context continuity
Conversation recovery
```

------------------------------------------------------------------------

# 112. Deployment Architecture

> **ADR-0009 (proposed):** Electric Cloud is winding down; the Electric sync service below is
> self-hosted in every environment. See `ADR/0009-electric-cloud-shutdown.md`.

Server:

``` text
Load Balancer
      |
      v
API Gateway
      |
      +--------------------+
      |                    |
      v                    v
Agent Service          Service Gateway
      |                    |
      +--------+-----------+
               |
               v
          PostgreSQL
               |
             pgvector

Electric
   |
   v
PostgreSQL
```

Mobile:

``` text
Android App
 |
 +-- Agent Runtime
 +-- PGlite
 +-- pgvector
 +-- Electric
 +-- Qwen
 +-- ASR
 +-- TTS
 +-- Telecom
 +-- Chat
```

------------------------------------------------------------------------

# 113. Repository Structure

``` text
local-agent-platform/
|
+-- apps/
|   +-- android/
|   +-- web/
|
+-- packages/
|   +-- agent-core/
|   +-- agent-domain/
|   +-- agent-runtime/
|   +-- context/
|   +-- memory/
|   +-- rag/
|   +-- tools/
|   +-- policies/
|   +-- channels/
|   +-- model-runtime/
|   +-- speech/
|   +-- local-store/
|   +-- sync/
|
+-- services/
|   +-- agent-api/
|   +-- service-gateway/
|   +-- rag-service/
|   +-- memory-service/
|   +-- ingestion-service/
|
+-- infrastructure/
|   +-- postgres/
|   +-- pgvector/
|   +-- electric/
|
+-- agents/
|   +-- shipping-information/
|   +-- yard-operations/
|   +-- personal-secretary/
|
+-- docs/
|
+-- tests/
```

------------------------------------------------------------------------

# 114. Module Dependency Rules

``` text
agent-domain
    |
    +-- no infrastructure dependency

agent-runtime
    |
    +-- agent-domain
    +-- interfaces

infrastructure
    |
    +-- implements interfaces

channels
    |
    +-- AgentRuntime

apps
    |
    +-- compose everything
```

------------------------------------------------------------------------

# 115. API Surface

``` text
/api/v1/agents
/api/v1/agent-types
/api/v1/conversations
/api/v1/memory
/api/v1/rag
/api/v1/tools
/api/v1/services
/api/v1/sync
/api/v1/knowledge
/api/v1/tasks
```

------------------------------------------------------------------------

# 116. Agent Versioning

Every conversation should record:

``` text
agent_type_version
agent_version
model_version
rag_version
policy_version
tool_version
```

This makes historical behavior reproducible.

------------------------------------------------------------------------

# 117. Agent Package Manifest

``` yaml
package:
  id: shipping-information
  version: 1.4.0

  agent:
    version: 1.4.0

  model:
    name: qwen3-0.6b

  rag:
    profile: shipping_information
    version: 2026.08.12

  tools:
    - shipping.container.lookup@1
    - shipping.booking.lookup@1

  policies:
    version: 3

  minimum_runtime:
    version: 1.0.0
```

------------------------------------------------------------------------

# 118. Chat UI Architecture

``` text
ChatScreen
   |
   v
ChatViewModel
   |
   v
ChatUseCase
   |
   v
AgentRuntime
   |
   +-- Context
   +-- Memory
   +-- RAG
   +-- Tools
   +-- Model
```

The UI never calls the LLM directly.

> **ADR-0008.** On the device the layers map to CopilotKit's headless React hooks: `ChatScreen`
> renders with `useAgent` / `useRenderToolCall`; `DeviceChat` is the ChatViewModel/UseCase seam,
> and each agent package is a `LocalRuntimeAgent` (an AG-UI `AbstractAgent`) that calls
> `AgentRuntime` in-process. Executed tools reach the UI as completed AG-UI tool calls; there is
> no CopilotRuntime and no network hop between the screen and the runtime.

------------------------------------------------------------------------

# 119. Chat Features

Initial:

-   agent selector;
-   conversation list;
-   streaming messages;
-   microphone button;
-   source/evidence display;
-   tool/action indicators;
-   connection status;
-   offline indicator.

Future:

-   attachments;
-   voice playback;
-   knowledge ingestion;
-   task management;
-   memory inspection;
-   agent switching;
-   multi-agent delegation.

------------------------------------------------------------------------

# 120. Shared Conversation Across Chat and Voice

``` text
Conversation
   |
   +-- chat turn
   +-- chat turn
   +-- voice turn
   +-- voice turn
   +-- tool call
   +-- assistant response
```

The user can begin in chat and continue by voice.

------------------------------------------------------------------------

# 121. Agent Selector

``` text
Choose Agent

[ Shipping Information ]
[ Yard Operations       ]
[ Container Tracking    ]
[ Personal Secretary    ]
[ ERP Assistant         ]
```

The active agent determines:

``` text
Model
Knowledge
Memory
Tools
Services
Policies
Voice
```

------------------------------------------------------------------------

# 122. Memory Sharing

Shared memory should be explicit.

Example shared user preferences:

``` text
preferred_language
preferred_voice
timezone
communication_preferences
```

Domain memory should remain isolated:

``` text
Shipping Agent Memory
        X
Personal Secretary Memory
```

unless explicitly authorized.

------------------------------------------------------------------------

# 123. Offline/Online State Machine

``` text
ONLINE
  |
  | network lost
  v
DEGRADED
  |
  +-- local RAG available
  +-- local memory available
  +-- live services unavailable
  |
  v
OFFLINE
  |
  | network restored
  v
SYNCING
  |
  v
ONLINE
```

------------------------------------------------------------------------

# 124. Synchronization Conflict Policy

When local and server state conflict:

``` text
Authoritative server transaction
        >
Explicit user action
        >
Fresh local action
        >
Inferred local memory
```

Conflict rules should be entity-specific.

------------------------------------------------------------------------

# 125. Agent Memory Synchronization

``` text
Local observation
       |
       v
Candidate memory
       |
       v
Policy validation
       |
       v
Local PGlite
       |
       v
Electric/API
       |
       v
PostgreSQL
```

For sensitive facts, server validation may be required.

------------------------------------------------------------------------

# 126. Live Query Architecture

PGlite live queries can be used to update local application state when
local tables change. The current PGlite documentation provides
`live.query()`, `live.incrementalQuery()` and `live.changes()`.
turn0search10

Example:

``` text
Electric update
      |
      v
PGlite
      |
      v
Live query
      |
      +-- Chat UI
      +-- Memory Manager
      +-- Agent Runtime
```

------------------------------------------------------------------------

# 127. Local Business Cache

A local cache should store only data with useful offline value.

Examples:

``` text
Port master
Terminal master
Carrier master
Vessel master
Recently accessed containers
Recent bookings
Recent customer profile
Recent schedules
```

Volatile data gets strict TTLs.

------------------------------------------------------------------------

# 128. Freshness Disclosure

If the agent answers from cached information:

``` text
"Based on the information last synchronized
at 08:20 IST, the container was discharged."
```

If the information is live:

``` text
"The shipping system currently reports the
container as discharged at 08:32 IST."
```

The user should not be misled about freshness.

------------------------------------------------------------------------

# 129. Shipping Agent Architecture

``` text
                 SHIPPING AGENT
                       |
       +---------------+----------------+
       |               |                |
     Memory         Knowledge          Tools
       |               |                |
       v               v                v
   Caller facts     SOPs/FAQs       Container API
   Organization     Carrier docs    Booking API
   Prior calls      Port docs       Vessel API
                                   Schedule API
                       |
                       v
                    pgvector
```

------------------------------------------------------------------------

# 130. Shipping Query Router

``` text
Question
   |
   v
Intent Classifier
   |
   +-- Definition
   |      |
   |     RAG
   |
   +-- Procedure
   |      |
   |     RAG
   |
   +-- Container Status
   |      |
   |     API
   |
   +-- Vessel Schedule
   |      |
   |     API
   |
   +-- Booking
   |      |
   |     API
   |
   +-- Unknown
          |
      Clarification
```

------------------------------------------------------------------------

# 131. Example: Shipping Call

Caller:

> "What's happening with my container?"

Pipeline:

``` text
Caller
 |
 v
ASR
 |
 v
Entity extraction
 |
 v
MSCU1234567
 |
 v
PGlite memory
 |
 v
Context Planner
 |
 +--> live shipping service
 |
 +--> local RAG if explanation needed
 |
 v
Context Pack
 |
 v
Qwen3
 |
 v
Response
 |
 +--> Chat
 |
 +--> TTS
```

------------------------------------------------------------------------

# 132. Service Result Contract

``` json
{
  "containerNo": "MSCU1234567",
  "status": "DISCHARGED",
  "terminal": {
    "code": "CCT",
    "name": "Chennai Container Terminal"
  },
  "lastEvent": {
    "type": "DISCHARGED",
    "timestamp": "2026-08-12T08:32:00+05:30"
  },
  "source": "shipping-service",
  "retrievedAt": "2026-08-12T08:32:05+05:30"
}
```

------------------------------------------------------------------------

# 133. Evidence Provenance

Every RAG result:

``` ts
interface EvidenceItem {

  id: string;

  sourceId: string;

  title: string;

  section?: string;

  content: string;

  score: number;

  version: string;

  effectiveFrom?: string;

  effectiveUntil?: string;
}
```

Every live result:

``` ts
interface LiveDataItem {

  source: string;

  retrievedAt: string;

  expiresAt?: string;

  authority: string;

  data: unknown;
}
```

------------------------------------------------------------------------

# 134. Unified Context Item

``` ts
interface ContextItem {

  type:
    | "memory"
    | "knowledge"
    | "live_data"
    | "conversation";

  source: string;

  authority: number;

  freshness?: number;

  confidence?: number;

  content: unknown;
}
```

This lets the Context Manager apply consistent ranking and token
budgeting.

------------------------------------------------------------------------

# 135. Response Policy

``` text
If live data exists:
    use live data.

Else if trusted RAG exists:
    use RAG.

Else if memory is sufficient:
    use memory.

Else:
    state uncertainty or ask clarification.
```

------------------------------------------------------------------------

# 136. Hallucination Policy

System instruction:

``` text
You are a specialist agent.

Rules:

1. Never invent current business data.
2. Use live service data for current state.
3. Use retrieved knowledge for procedures.
4. Treat memory as contextual, not authoritative.
5. If evidence is insufficient, say so.
6. Do not invent citations.
7. Do not execute actions without validated tools.
```

------------------------------------------------------------------------

# 137. Cellular and VoIP

The channel layer should support:

``` text
Cellular
VoIP
Chat
API
```

Cellular call automation depends on Android/device/carrier capabilities
and must be validated separately from the core agent architecture.

The Agent Runtime remains channel-independent.

------------------------------------------------------------------------

# 138. Implementation Phases

## Phase 1 --- Agent Core

Build:

``` text
AgentType
AgentRuntime
StateMachine
PolicyEngine
ToolRegistry
Chat
Local model
```

## Phase 2 --- PGlite

Build:

``` text
PGlite local store
Schema
Migrations
Local memory
Local conversations
Local RAG
pgvector
```

## Phase 3 --- Server

Build:

``` text
PostgreSQL
pgvector
Agent API
Memory service
Knowledge service
```

## Phase 4 --- Synchronization

Build:

``` text
Electric
Selective synchronization
Offline state
Conflict handling
```

## Phase 5 --- Live Data

Build:

``` text
Service Gateway
Shipping connector
Business-data tools
Freshness policies
```

## Phase 6 --- Voice

Build:

``` text
VAD
Streaming ASR
LLM streaming
TTS
Barge-in
```

## Phase 7 --- Telephony

Build:

``` text
VoIP
Telecom integration
Cellular feasibility
Call routing
```

------------------------------------------------------------------------

# 139. Recommended MVP

The first production-quality vertical should be:

``` text
Android
+
PGlite
+
pgvector
+
Chat
+
Shipping Agent
+
Qwen3-0.6B
+
PostgreSQL
+
Shipping Service API
+
Persistent Memory
+
Electric Sync
```

Then add voice.

This allows the data architecture and agent runtime to be validated
before debugging telephony and real-time audio simultaneously.

------------------------------------------------------------------------

# 140. MVP User Experience

``` text
Agent:
Shipping Information

User:
Where is MSCU1234567?

Agent:
The shipping system currently reports
MSCU1234567 as discharged at Chennai
Container Terminal. The latest event was
recorded at 08:32 IST.

[Live Shipping Data]
```

Then the user presses the microphone:

``` text
User:
"What is the vessel ETA?"

Agent:
"The latest schedule shows..."
```

The conversation remains continuous.

------------------------------------------------------------------------

# 141. Final Production Architecture

``` text
                         USERS
                           |
             +-------------+-------------+
             |                           |
           MOBILE                       WEB
             |                           |
        +----+----+                 +----+----+
        |         |                 |         |
      Voice     Chat             Voice      Chat
        |         |                 |         |
        +---------+-----------------+---------+
                           |
                      Agent Gateway
                           |
                      Agent Runtime
                           |
       +-------------------+-------------------+
       |                   |                   |
     MEMORY             KNOWLEDGE            TOOLS
       |                   |                   |
       v                   v                   v
    PGlite              pgvector          Service Gateway
       |                   |                   |
       +-------------------+-------------------+
                           |
                      Context Manager
                           |
                           v
                         LLM
                           |
                   +-------+-------+
                   |               |
                 Voice            Chat
```

------------------------------------------------------------------------

# 142. Complete Data Architecture

``` text
                           ENTERPRISE
                               |
                               v
                       SERVICE GATEWAY
                               |
                               v
+------------------------------------------------------------------+
|                           SERVER                                |
|                                                                  |
|                        PostgreSQL                                |
|                            |                                     |
|        +-------------------+-------------------+                 |
|        |                   |                   |                 |
|      Agents              Memory             Knowledge            |
|        |                   |                   |                 |
|        |                   |                pgvector              |
|        |                   |                   |                 |
|        +-------------------+-------------------+                 |
|                            |                                     |
|                       Electric Sync                              |
+----------------------------+-------------------------------------+
                             |
                             v
+------------------------------------------------------------------+
|                           MOBILE                                |
|                                                                  |
|                           PGlite                                |
|                              |                                   |
|       +----------------------+----------------------+            |
|       |                      |                      |            |
|     Memory                Knowledge             Business         |
|                                                 Cache            |
|       |                      |                      |            |
|       +----------------------+----------------------+            |
|                              |                                   |
|                           pgvector                                |
|                              |                                   |
|                        Agent Runtime                              |
|                              |                                   |
|                +-------------+-------------+                     |
|                |                           |                     |
|              Qwen                        Tools                   |
|                |                           |                     |
|                +-------------+-------------+                     |
|                              |                                   |
|                       Context Manager                            |
|                              |                                   |
|                    +---------+---------+                          |
|                    |                   |                          |
|                  Voice                Chat                        |
|                 ASR/TTS                UI                         |
+------------------------------------------------------------------+
```

------------------------------------------------------------------------

# 143. Final Technology Stack

## Mobile

``` text
Android / Kotlin
PGlite
pgvector
Electric synchronization
Qwen3-0.6B-class local LLM
llama.cpp or benchmarked alternative
Sherpa-ONNX or equivalent local speech runtime
Local TTS
Android Telecom / Core-Telecom where applicable
Chat UI
```

## Server

``` text
PostgreSQL
pgvector
Agent API
Agent Service
Memory Service
RAG Service
Knowledge Ingestion Service
Service Gateway
Electric synchronization
```

## Enterprise

``` text
ERP
CRM
TMS
WMS
Shipping
Port
Vessel
Custom enterprise APIs
```

------------------------------------------------------------------------

# 144. Key Architectural Decision

The definitive data architecture is:

``` text
                 SERVER
       PostgreSQL + pgvector
                 |
             Electric
                 |
                 v
                 PHONE
           PGlite + pgvector
```

The definitive agent architecture is:

``` text
Agent Type
    |
    v
Agent Runtime
    |
    +-- Memory
    +-- Knowledge
    +-- Live Data
    +-- Tools
    +-- Policies
    |
    v
Context Manager
    |
    v
Local/Remote LLM
    |
    +-- Voice
    +-- Chat
```

------------------------------------------------------------------------

# 145. Why This Architecture Is Strong

It provides:

### Local speed

Most conversational operations can use local PGlite and local model
inference.

### Server truth

PostgreSQL remains authoritative.

### Semantic retrieval

pgvector exists on both sides.

### Live information

Service APIs provide current enterprise data.

### Persistent memory

Memory survives conversations and devices.

### Offline capability

PGlite keeps the local agent functional when disconnected.

### Synchronization

Electric keeps relevant state current.

### Extensibility

New agents are packages rather than new applications.

### Shared channels

Voice and chat use the same brain.

### Enterprise readiness

Security, tenancy, audit and service gateways are architectural
primitives.

------------------------------------------------------------------------

# 146. Final Design Principle

The complete platform can be summarized as:

``` text
                    AGENT TYPE
                        |
                        v
                 AGENT RUNTIME
                        |
        +---------------+---------------+
        |               |               |
      MEMORY         KNOWLEDGE       LIVE DATA
        |               |               |
     PGlite          pgvector       Service API
        |               |               |
        +---------------+---------------+
                        |
                 CONTEXT MANAGER
                        |
                        v
                  LOCAL LLM
                        |
             +----------+----------+
             |                     |
           VOICE                  CHAT
             |                     |
          ASR/TTS                   UI
```

And the data plane:

``` text
       PostgreSQL + pgvector
                 |
              Electric
                 |
                 v
          PGlite + pgvector
```

The core rule remains:

> **Memory remembers. RAG explains. Live services establish current
> truth. The Agent Runtime governs the interaction. PGlite provides the
> local PostgreSQL data plane. PostgreSQL provides the authoritative
> server data plane. Electric connects the two.**

------------------------------------------------------------------------

# 147. Reference Technology Sources

-   PGlite overview: https://pglite.dev/docs/about
-   PGlite getting started: https://pglite.dev/docs/
-   PGlite API: https://pglite.dev/docs/api
-   PGlite extensions: https://pglite.dev/extensions/
-   PGlite live queries: https://pglite.dev/docs/live-queries
-   pgvector: https://github.com/pgvector/pgvector
-   pgvector changelog:
    https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md

PGlite's current documentation confirms pgvector support and explicitly
identifies on-device/edge RAG as a use case.
turn0search7

The pgvector project currently documents exact and approximate
nearest-neighbor search, HNSW and IVFFlat support, and version 0.8.6.
turn0search0

------------------------------------------------------------------------

# 148. Final Recommendation

**Use PGlite + pgvector as the canonical mobile data layer, not
SQLite.**

Keep it behind a `LocalAgentStore` abstraction and make the server
`PostgreSQL + pgvector`.

The resulting architecture is:

``` text
        POSTGRESQL + PGVECTOR
                 |
                 |
              ELECTRIC
                 |
                 v
           PGLITE + PGVECTOR
                 |
                 v
           LOCAL AGENT RUNTIME
                 |
       +---------+---------+
       |         |         |
    MEMORY     RAG       TOOLS
       |         |         |
       +---------+---------+
                 |
              QWEN3
                 |
          +------+------+
          |             |
        VOICE          CHAT
```

This should be treated as the **reference architecture for
implementation**. The first technical spike should validate PGlite's
Android/WASM embedding, persistent storage, pgvector, Electric
synchronization and simultaneous memory usage with the local LLM/speech
stack on the actual 2 GB target device.

---

# Part III — Implementation Scaffolding & Plumbing

> **Normative.** This part defines the concrete, buildable skeleton. Code here is intentionally *thin but real*: interfaces are final, wiring is final, and bodies marked `TODO(agent)` are the seams coding agents flesh out. Do not restructure the layout or rename ports without an ADR (§0.9). Every snippet is designed to compile once dependencies are installed and `TODO`s are filled.

## III.1 Canonical workspace layout

This is the authoritative file tree. Create missing files here rather than inventing new locations.

```text
local-agent-platform/
├── package.json                      # pnpm workspace root
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .eslintrc.cjs
├── vitest.config.ts
├── .env.example                      # documents every env var; never commit real .env
├── ADR/                              # architecture decision records (§0.9)
│   └── 0000-template.md
├── scripts/
│   ├── check-deps.ts                 # enforces §0.5 layering
│   ├── migrate.ts                    # runs server + generates mobile migration bundle
│   └── seed.ts
├── packages/
│   ├── agent-domain/                 # PURE: types + ports + errors. zero infra deps.
│   │   ├── src/
│   │   │   ├── types/                # domain types (memory, knowledge, context, ...)
│   │   │   ├── ports/                # ALL interfaces (the ports catalog, §III.5)
│   │   │   ├── errors.ts             # AppError taxonomy (§III.3)
│   │   │   ├── result.ts             # Result<T> (§III.3)
│   │   │   ├── constants.ts          # EMBEDDING_DIM, budgets (§III.3)
│   │   │   └── index.ts
│   │   └── testing/                  # Test* fakes for every port
│   ├── agent-core/                   # COMPOSITION ROOT: DI container + builders (§III.7)
│   ├── agent-runtime/                # orchestration (§III.8)
│   ├── context/                      # ContextManager + planner + budget
│   ├── memory/                       # MemoryManager + conflict resolution
│   ├── rag/                          # local/hybrid RAG
│   ├── tools/                        # ToolRegistry + tool contracts
│   ├── policies/                     # PolicyEngine
│   ├── channels/                     # voice + chat adapters
│   ├── model-runtime/                # LanguageModel adapters (llama.cpp / onnx / remote)
│   ├── speech/                       # VAD / ASR / TTS ports + adapters
│   ├── local-store/                  # PGlite adapter for LocalAgentStore (§III.9)
│   ├── sync/                         # Electric adapter for SyncStore (§III.10)
│   └── shared-kernel/                # config loader, logger, clock, ids, withTimeout
├── services/
│   ├── agent-api/                    # RemoteAgentStore server (HTTP)
│   ├── service-gateway/              # enterprise API connectors
│   ├── rag-service/
│   ├── memory-service/
│   └── ingestion-service/
├── infrastructure/
│   ├── postgres/
│   │   └── migrations/               # numbered SQL, server side
│   ├── pglite/
│   │   └── migrations/               # numbered SQL, mobile side (subset-compatible)
│   └── electric/
│       └── shapes.ts                 # sync shape definitions (§III.10)
├── agents/
│   ├── shipping-information/         # agent package (config only, no secrets — I-12)
│   ├── yard-operations/
│   └── personal-secretary/
└── apps/
    ├── android/                      # Kotlin shell + JS/WASM runtime host
    └── web/
```

## III.2 Root configuration files

**`pnpm-workspace.yaml`**

```yaml
packages:
  - "packages/*"
  - "services/*"
  - "apps/*"
  - "agents/*"
```

**`package.json`** (root)

```json
{
  "name": "local-agent-platform",
  "private": true,
  "packageManager": "pnpm@9",
  "engines": { "node": ">=20" },
  "scripts": {
    "build": "pnpm -r build",
    "lint": "eslint . --max-warnings 0 && tsx scripts/check-deps.ts",
    "test": "vitest run",
    "test:int": "vitest run --config vitest.integration.config.ts",
    "migrate": "tsx scripts/migrate.ts",
    "typecheck": "tsc -b --pretty"
  },
  "devDependencies": {
    "typescript": "5.x",
    "tsx": "4.x",
    "vitest": "2.x",
    "eslint": "9.x"
  }
}
```

> **Pin exact versions** for `@electric-sql/pglite`, `@electric-sql/client`, `pg`, and the model/speech runtimes in the packages that own them, and record the pins in Appendix E. Do not float these (I-11).

**`tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "declaration": true,
    "composite": true,
    "skipLibCheck": true
  }
}
```

**`.env.example`** (every variable the platform reads; loader in §III.3 validates against this contract)

```bash
# ---- Server ----
DATABASE_URL=postgres://user:pass@localhost:5432/agent
PGVECTOR_HNSW_M=16
PGVECTOR_HNSW_EF_CONSTRUCTION=64

# ---- Sync ----
ELECTRIC_URL=http://localhost:5133
SYNC_POLL_MS=1000

# ---- Model ----
LLM_PROVIDER=local           # local | remote
LLM_MODEL=qwen3-0.6b
LLM_RUNTIME=llama.cpp        # llama.cpp | onnx | remote
LLM_TEMPERATURE=0.2
LLM_MAX_OUTPUT_TOKENS=256
LLM_TIMEOUT_MS=8000

# ---- Embeddings (I-10: dimension is single-sourced) ----
EMBEDDING_MODEL=bge-small-en
EMBEDDING_DIM=384

# ---- Speech ----
ASR_RUNTIME=sherpa-onnx
TTS_RUNTIME=sherpa-onnx

# ---- Context budget (2GB device; Part II §69) ----
CONTEXT_TOKEN_BUDGET=1800
RAG_MAX_CHUNKS=6
MEMORY_MAX_FACTS=12

# ---- Observability ----
LOG_LEVEL=info
```

## III.3 Shared kernel — `packages/shared-kernel` and domain primitives

**`agent-domain/src/result.ts`** — the boundary contract for fallible operations (§0.7).

```ts
export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E = AppError> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export const isOk = <T, E>(r: Result<T, E>): r is Ok<T> => r.ok;
export const isErr = <T, E>(r: Result<T, E>): r is Err<E> => !r.ok;

/** Unwrap or throw — use only at the outermost boundary. */
export const unwrap = <T>(r: Result<T>): T => {
  if (r.ok) return r.value;
  throw r.error;
};

import type { AppError } from "./errors.js";
```

**`agent-domain/src/errors.ts`** — the typed taxonomy (I-9, §0.7). No thrown strings anywhere.

```ts
export type ErrorKind =
  | "validation"      // bad input
  | "not_found"
  | "unauthorized"    // tenancy / policy (I-7, I-8)
  | "policy_denied"   // PolicyEngine rejection (I-4)
  | "timeout"         // withTimeout tripped (I-9)
  | "unavailable"     // upstream/service/model down
  | "conflict"        // sync/memory conflict (I-2)
  | "internal";

export class AppError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    message: string,
    public readonly cause?: unknown,
    /** Reference the invariant this defends, e.g. "I-5". */
    public readonly invariant?: string,
  ) {
    super(message);
    this.name = "AppError";
  }
  static of(kind: ErrorKind, message: string, opts?: { cause?: unknown; invariant?: string }) {
    return new AppError(kind, message, opts?.cause, opts?.invariant);
  }
}
```

**`agent-domain/src/constants.ts`** — single-sourced platform constants (I-10).

```ts
/** I-10: the ONE place the vector dimension is defined. Read from config at boot;
 *  this default MUST equal EMBEDDING_DIM in the active env. */
export const EMBEDDING_DIM = 384;

export const CONTEXT_DEFAULTS = {
  tokenBudget: 1800,
  ragMaxChunks: 6,
  memoryMaxFacts: 12,
} as const;

/** Data Authority Hierarchy (Part II §12, invariant I-5). Lower index = higher authority. */
export const AUTHORITY_ORDER = [
  "live_service",
  "verified_db",
  "synced_cache",
  "knowledge",
  "memory",
  "conversation_inference",
  "model_prior",
] as const;
export type AuthorityTier = (typeof AUTHORITY_ORDER)[number];
```

**`shared-kernel/src/withTimeout.ts`** — I-9: no unbounded awaits.

```ts
import { AppError } from "@lap/agent-domain";

export async function withTimeout<T>(
  op: () => Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(AppError.of("timeout", `${label} exceeded ${ms}ms`, { invariant: "I-9" })),
      ms,
    );
  });
  try {
    return await Promise.race([op(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
```

**`shared-kernel/src/config.ts`** — validated config loader (fail fast at boot).

```ts
// Uses zod (or equivalent). Every field mirrors .env.example (§III.2).
import { z } from "zod";

const schema = z.object({
  databaseUrl: z.string().url(),
  electricUrl: z.string().url(),
  syncPollMs: z.coerce.number().int().positive().default(1000),

  llmProvider: z.enum(["local", "remote"]).default("local"),
  llmModel: z.string().default("qwen3-0.6b"),
  llmRuntime: z.enum(["llama.cpp", "onnx", "remote"]).default("llama.cpp"),
  llmTemperature: z.coerce.number().min(0).max(2).default(0.2),
  llmMaxOutputTokens: z.coerce.number().int().positive().default(256),
  llmTimeoutMs: z.coerce.number().int().positive().default(8000),

  embeddingModel: z.string().default("bge-small-en"),
  embeddingDim: z.coerce.number().int().positive().default(384),

  contextTokenBudget: z.coerce.number().int().positive().default(1800),
  ragMaxChunks: z.coerce.number().int().positive().default(6),
  memoryMaxFacts: z.coerce.number().int().positive().default(12),

  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cfg = schema.parse({
    databaseUrl: env.DATABASE_URL,
    electricUrl: env.ELECTRIC_URL,
    syncPollMs: env.SYNC_POLL_MS,
    llmProvider: env.LLM_PROVIDER,
    llmModel: env.LLM_MODEL,
    llmRuntime: env.LLM_RUNTIME,
    llmTemperature: env.LLM_TEMPERATURE,
    llmMaxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
    embeddingModel: env.EMBEDDING_MODEL,
    embeddingDim: env.EMBEDDING_DIM,
    contextTokenBudget: env.CONTEXT_TOKEN_BUDGET,
    ragMaxChunks: env.RAG_MAX_CHUNKS,
    memoryMaxFacts: env.MEMORY_MAX_FACTS,
    logLevel: env.LOG_LEVEL,
  });
  // I-10: fail loudly if the code default and the runtime env disagree.
  if (cfg.embeddingDim !== EMBEDDING_DIM) {
    throw AppError.of(
      "validation",
      `EMBEDDING_DIM mismatch: env=${cfg.embeddingDim} code=${EMBEDDING_DIM}`,
      { invariant: "I-10" },
    );
  }
  return cfg;
}

import { EMBEDDING_DIM } from "@lap/agent-domain";
import { AppError } from "@lap/agent-domain";
```

**`shared-kernel/src/logger.ts`**, **`clock.ts`**, **`ids.ts`** — tiny, swappable.

```ts
// logger.ts — structured; adapters may swap for pino/console. Never console.log directly in packages.
export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

// clock.ts — inject time so tests are deterministic (I-11).
export interface Clock { now(): Date; }
export const systemClock: Clock = { now: () => new Date() };

// ids.ts — UUID v7 preferred (time-ordered, index-friendly).
export interface IdGen { next(): string; }
// TODO(agent): back with `uuidv7()`. Keep behind this port so tests can seed deterministic ids.
```

## III.4 Domain types (shared across all snippets)

These types make every code sample in this document type-check against the same shapes. Live in `agent-domain/src/types/`.

```ts
// identifiers
export type Uuid = string;
export type TenantId = Uuid;

// ---- Context / evidence (Part II §68, §134) ----
export type Channel = "voice" | "chat" | "api";

export interface ContextItem {
  kind: "memory" | "knowledge" | "live" | "turn";
  authority: AuthorityTier;      // I-5 ordering
  content: string;
  provenance: Provenance;        // Part II §133
  tokens: number;                // for budgeting (Part II §69)
  score?: number;                // retrieval similarity
}

export interface Provenance {
  sourceType: string;            // e.g. "shipping_service", "document", "memory"
  sourceId?: string;
  retrievedAt: string;           // ISO
  freshness?: "live" | "cached" | "stale";
  confidence?: number;
}

export interface EvidencePack {
  items: readonly ContextItem[];
  usedTokens: number;
  budget: number;
}

// ---- Memory (Part II §13–17) ----
export type MemoryScope =
  | "global" | "agent_type" | "agent_instance" | "tenant"
  | "user" | "organization" | "caller" | "customer"
  | "conversation" | "task" | "domain";

export interface MemoryItem {
  id: Uuid;
  tenantId: TenantId;
  agentId: Uuid;
  scope: MemoryScope;
  subjectType?: string;
  subjectId?: string;
  key: string;
  value: unknown;
  confidence?: number;
  source?: Provenance;
  validFrom?: string;
  validUntil?: string;
}

// ---- Runtime I/O ----
export interface SessionInput {
  tenantId: TenantId;
  agentId: Uuid;
  channel: Channel;
  subjectId?: string;
}
export interface AgentSession {
  id: Uuid;
  tenantId: TenantId;
  agentId: Uuid;
  conversationId: Uuid;
  channel: Channel;
}
export interface UserInput { text: string; channel: Channel; }
export interface AgentResponse {
  text: string;
  evidence: EvidencePack;
  toolCalls: readonly ToolCallRecord[];
  disclosures: readonly string[];   // freshness/uncertainty disclosures (Part II §128)
}

import type { AuthorityTier } from "../constants.js";
import type { ToolCallRecord } from "./tools.js";
```

## III.5 Ports catalog — `agent-domain/src/ports/`

**Every interface the system depends on lives here.** Adapters implement them; use-cases consume them. This is the contract surface a coding agent extends. (Ports already introduced in Part II are restated here as the single canonical location.)

```ts
// ---- storage ports (I-1) ----
export interface VectorSearchRequest {
  table: "memory_embedding" | "document_embedding";
  queryEmbedding: number[];      // length MUST equal EMBEDDING_DIM (I-10)
  limit: number;
  tenantId: TenantId;
  filter?: Record<string, unknown>;
}

export interface LocalAgentStore {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  vectorSearch(req: VectorSearchRequest): Promise<ContextItem[]>;
  close(): Promise<void>;
}

export interface RemoteAgentStore {
  queryMemory(req: MemoryQuery): Promise<MemoryItem[]>;
  saveMemory(m: MemoryItem): Promise<void>;
  retrieveKnowledge(req: KnowledgeQuery): Promise<ContextItem[]>;
  fetchBusinessData(req: DataRequest): Promise<Result<LiveData>>;
}

export interface SyncStore {
  subscribe(shape: SyncShape): Promise<SyncSubscription>;
  unsubscribe(subscriptionId: string): Promise<void>;
  getStatus(): Promise<SyncStatus>;
  flushPendingChanges(): Promise<void>;
}

// ---- cognition ports ----
export interface LanguageModel {
  generate(req: GenerationRequest): Promise<ModelResponse>;
  generateStream(req: GenerationRequest): AsyncIterable<ModelDelta>;
  generateStructured<T>(req: StructuredGenerationRequest): Promise<T>;
}

export interface Embedder {
  /** returns vectors of length EMBEDDING_DIM (I-10). */
  embed(texts: string[]): Promise<number[][]>;
  readonly dim: number;
  readonly model: string;
}

export interface ContextManager {
  build(req: ContextRequest): Promise<EvidencePack>;
}

export interface MemoryManager {
  recall(req: MemoryQuery): Promise<MemoryItem[]>;
  observe(session: AgentSession, input: UserInput, proposal: ModelProposal, toolResult: unknown): Promise<void>;
  resolveConflict(candidate: MemoryItem, existing: MemoryItem): MemoryItem; // Part II §65
}

export interface ToolRegistry {
  get(name: string): Tool | undefined;
  list(): readonly ToolDescriptor[];
  execute(action: ToolAction, ctx: ToolContext): Promise<ToolCallRecord>;
}

export interface PolicyEngine {
  validate(proposal: ModelProposal, session: AgentSession): Promise<PolicyDecision>;
}

// ---- speech ports ----
export interface Asr { transcribe(pcm: Int16Array): Promise<string>; }
export interface Tts { synthesize(text: string): AsyncIterable<Uint8Array>; }
export interface Vad { isSpeech(frame: Int16Array): boolean; }

import type {
  ContextItem, MemoryItem, TenantId, AgentSession, UserInput,
} from "../types/index.js";
import type { Result } from "../result.js";
// ...remaining referenced types (MemoryQuery, KnowledgeQuery, DataRequest, LiveData,
// SyncShape, SyncSubscription, SyncStatus, GenerationRequest, ModelResponse, ModelDelta,
// StructuredGenerationRequest, ModelProposal, ContextRequest, Tool, ToolDescriptor,
// ToolAction, ToolContext, ToolCallRecord, PolicyDecision) are declared in types/.
```

> **Rule.** Adding a capability = adding a port here first, then a `Test*` fake, then an adapter. Never let a use-case reach for a concrete class.

## III.6 Migration system

Migrations are numbered, append-only SQL. Server migrations are the source; mobile migrations are the sync-compatible subset. `scripts/migrate.ts` applies server migrations and validates that every synced table exists on both sides.

**`infrastructure/postgres/migrations/0001_core.sql`** (excerpt — full schema is Part II §18–22)

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE agent_type (
  id            uuid PRIMARY KEY,
  code          text NOT NULL UNIQUE,
  name          text NOT NULL,
  version       text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- agent, agent_memory, memory_embedding, knowledge_source, document,
-- document_chunk, document_embedding ... (Part II §18–22)
```

**`scripts/migrate.ts`** — runner + parity guard.

```ts
import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";
import { loadConfig } from "@lap/shared-kernel";

const SYNCED_TABLES = ["agent", "agent_type", "agent_memory", "conversation",
  "conversation_turn", "document_chunk", "local_business_cache"]; // must match sync shapes

async function apply(dir: string, client: Client) {
  const files = (await readdir(dir)).filter(f => f.endsWith(".sql")).sort();
  await client.query(`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`);
  for (const f of files) {
    const done = await client.query("SELECT 1 FROM _migrations WHERE name=$1", [f]);
    if (done.rowCount) continue;
    const sql = await readFile(`${dir}/${f}`, "utf8");
    await client.query("BEGIN");
    try { await client.query(sql); await client.query("INSERT INTO _migrations(name) VALUES($1)", [f]); await client.query("COMMIT"); }
    catch (e) { await client.query("ROLLBACK"); throw e; }
    console.log("applied", f);
  }
}

async function assertParity(server: Set<string>, mobile: Set<string>) {
  for (const t of SYNCED_TABLES) {
    if (!server.has(t) || !mobile.has(t))
      throw new Error(`sync parity violation: ${t} missing (server:${server.has(t)} mobile:${mobile.has(t)})`); // I-2
  }
}

async function main() {
  loadConfig();
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await apply("infrastructure/postgres/migrations", client);
  // TODO(agent): introspect table sets from both migration dirs, then assertParity(...)
  await client.end();
}
main().catch(e => { console.error(e); process.exit(1); });
```

## III.7 Composition root — `packages/agent-core`

The **only** place concrete adapters are chosen and wired. Everything else receives ports via constructor injection.

```ts
import { loadConfig, systemClock, type Logger } from "@lap/shared-kernel";
import { PGliteAgentStore, createLocalDatabase } from "@lap/local-store";
import { ElectricSyncStore } from "@lap/sync";
import { LlamaCppModel, OnnxModel, RemoteModel } from "@lap/model-runtime";
import { DefaultContextManager } from "@lap/context";
import { DefaultMemoryManager } from "@lap/memory";
import { DefaultToolRegistry } from "@lap/tools";
import { DefaultPolicyEngine } from "@lap/policies";
import { DefaultAgentRuntime } from "@lap/agent-runtime";
import type { LanguageModel } from "@lap/agent-domain";

export interface Platform {
  runtime: DefaultAgentRuntime;
  dispose(): Promise<void>;
}

function pickModel(cfg: ReturnType<typeof loadConfig>): LanguageModel {
  switch (cfg.llmRuntime) {
    case "llama.cpp": return new LlamaCppModel(cfg);   // TODO(agent): native bridge
    case "onnx":      return new OnnxModel(cfg);       // TODO(agent): onnxruntime
    case "remote":    return new RemoteModel(cfg);
  }
}

/** Wire the whole platform. `dataDir` is the on-device PGlite path. */
export async function buildPlatform(dataDir: string, logger: Logger): Promise<Platform> {
  const cfg = loadConfig();

  const db = await createLocalDatabase(dataDir);          // §III.9
  const local = new PGliteAgentStore(db);                 // implements LocalAgentStore (I-1)
  const sync = new ElectricSyncStore(cfg, logger);        // implements SyncStore (I-1)
  const model = pickModel(cfg);
  const tools = new DefaultToolRegistry(logger);
  const policy = new DefaultPolicyEngine(cfg);
  const memory = new DefaultMemoryManager(local, systemClock, cfg);
  const context = new DefaultContextManager(local, memory, cfg);

  const runtime = new DefaultAgentRuntime(
    /* stateMachine */ undefined as never, // TODO(agent): inject ConversationStateMachine
    context, model, policy, tools, memory,
  );

  return {
    runtime,
    dispose: async () => { await sync.flushPendingChanges(); await local.close(); },
  };
}
```

## III.8 Agent Runtime skeleton — `packages/agent-runtime`

Final orchestration shape; the model proposes, policy + tools dispose (I-4, I-5).

```ts
import { AppError, type AgentRuntime, type AgentSession, type UserInput,
  type AgentResponse, type ContextManager, type LanguageModel, type PolicyEngine,
  type ToolRegistry, type MemoryManager } from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

export class DefaultAgentRuntime implements AgentRuntime {
  constructor(
    private readonly stateMachine: ConversationStateMachine,
    private readonly context: ContextManager,
    private readonly model: LanguageModel,
    private readonly policy: PolicyEngine,
    private readonly tools: ToolRegistry,
    private readonly memory: MemoryManager,
  ) {}

  async startSession(input: SessionInput): Promise<AgentSession> {
    // TODO(agent): create conversation row (local + queue sync), init state machine.
    throw AppError.of("internal", "startSession not implemented");
  }

  async process(session: AgentSession, input: UserInput): Promise<AgentResponse> {
    const state = this.stateMachine.current(session);

    // 1) Build evidence-bounded context (Part II §42–45, §69). Timed (I-9).
    const evidence = await withTimeout(
      () => this.context.build({ session, input: input.text, channel: input.channel }),
      3000, "context.build",
    );

    // 2) Model PROPOSES a structured action (never executes) — I-4.
    const proposal = await withTimeout(
      () => this.model.generateStructured<ModelProposal>({ evidence, state }),
      /* cfg.llmTimeoutMs */ 8000, "model.generateStructured",
    );

    // 3) Policy disposes (I-4, I-6). Rejections short-circuit safely.
    const decision = await this.policy.validate(proposal, session);
    if (!decision.allowed) return this.rejection(session, decision, evidence);

    // 4) Tools execute under permission (Part II §48, §91). Authority: live > memory (I-5).
    const toolResult = decision.action
      ? await this.tools.execute(decision.action, { session })
      : undefined;

    // 5) Memory observes (never before policy) — Part II §15.
    await this.memory.observe(session, input, proposal, toolResult);

    // 6) Compose grounded answer with disclosures (Part II §128, §133–136).
    return this.compose(proposal, toolResult, evidence);
  }

  async endSession(session: AgentSession): Promise<void> {
    // TODO(agent): flush memory candidates, enqueue sync, close state machine.
  }

  private rejection(/* ... */): AgentResponse { /* TODO(agent) */ return null as never; }
  private compose(/* ... */): AgentResponse { /* TODO(agent) */ return null as never; }
}
```

## III.9 Local store adapter — `packages/local-store` (PGlite)

Production-shaped bootstrap and adapter. **This is the only package that imports `@electric-sql/pglite` (I-1).**

```ts
import { PGlite } from "@electric-sql/pglite";
import { live } from "@electric-sql/pglite/live";
import { vector } from "@electric-sql/pglite/vector";
import { EMBEDDING_DIM, type LocalAgentStore, type VectorSearchRequest,
  type ContextItem, AppError } from "@lap/agent-domain";

/** Create + migrate the on-device database. Verify imports against the PINNED PGlite
 *  version (Appendix E); the extension entry points can differ across releases. */
export async function createLocalDatabase(dataDir: string): Promise<PGlite> {
  const db = await PGlite.create(dataDir, { extensions: { live, vector } });
  await db.exec(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await runMobileMigrations(db);   // applies infrastructure/pglite/migrations/*
  return db;
}

async function runMobileMigrations(db: PGlite): Promise<void> {
  // TODO(agent): load numbered SQL from the mobile migration bundle and apply in a txn.
}

export class PGliteAgentStore implements LocalAgentStore {
  constructor(private readonly db: PGlite) {}

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const r = await this.db.query<T>(sql, params);
    return r.rows;
  }

  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await this.db.query(sql, params);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.db.exec("BEGIN");
    try { const v = await fn(); await this.db.exec("COMMIT"); return v; }
    catch (e) { await this.db.exec("ROLLBACK"); throw e; }
  }

  async vectorSearch(req: VectorSearchRequest): Promise<ContextItem[]> {
    if (req.queryEmbedding.length !== EMBEDDING_DIM)
      throw AppError.of("validation", "embedding dim mismatch", { invariant: "I-10" });
    const vecLiteral = `[${req.queryEmbedding.join(",")}]`;
    // I-7: always filter tenant. Cosine distance via pgvector (<=>).
    const rows = await this.query<{ content: string; source_type: string; distance: number }>(
      `SELECT content, source_type, embedding <=> $1 AS distance
         FROM ${req.table} e JOIN /* owning table */ o ON o.id = e.chunk_id
        WHERE o.tenant_id = $2
        ORDER BY distance ASC
        LIMIT $3`,
      [vecLiteral, req.tenantId, req.limit],
    );
    return rows.map(r => ({
      kind: req.table === "document_embedding" ? "knowledge" : "memory",
      authority: req.table === "document_embedding" ? "knowledge" : "memory",
      content: r.content,
      provenance: { sourceType: r.source_type, retrievedAt: new Date().toISOString(), freshness: "cached" },
      tokens: 0,          // TODO(agent): tokenize for budgeting
      score: 1 - r.distance,
    }));
  }

  async close(): Promise<void> { await this.db.close(); }
}
```

## III.10 Sync adapter — `packages/sync` (Electric)

**Only package importing the Electric client (I-1).** Sync shapes are declared centrally so Playbook P-3 stays mechanical.

```ts
// infrastructure/electric/shapes.ts — every synced subset in one place.
export interface SyncShapeDef {
  table: string;
  /** WHERE clause scoping the device's subset (tenant + subject). Never sync whole tables. */
  where: (ctx: { tenantId: string; agentId: string; subjectId?: string }) => string;
}

export const SHAPES: Record<string, SyncShapeDef> = {
  agent_memory: { table: "agent_memory",
    where: c => `tenant_id = '${c.tenantId}' AND agent_id = '${c.agentId}'` },
  conversation: { table: "conversation",
    where: c => `tenant_id = '${c.tenantId}' AND agent_id = '${c.agentId}'` },
  local_business_cache: { table: "local_business_cache",
    where: c => `tenant_id = '${c.tenantId}'` },
  // TODO(agent): add new shapes here when a table must reach the device (Playbook P-3).
};
```

```ts
// packages/sync/src/ElectricSyncStore.ts
import type { SyncStore, SyncShape, SyncSubscription, SyncStatus } from "@lap/agent-domain";
import type { AppConfig, Logger } from "@lap/shared-kernel";

export class ElectricSyncStore implements SyncStore {
  constructor(private readonly cfg: AppConfig, private readonly log: Logger) {}

  async subscribe(shape: SyncShape): Promise<SyncSubscription> {
    // TODO(agent): open an Electric shape stream against cfg.electricUrl using the
    // pinned client; upsert incoming rows into PGlite via LocalAgentStore.
    // Verify the exact shape-subscription API against the installed Electric version.
    throw new Error("not implemented");
  }
  async unsubscribe(subscriptionId: string): Promise<void> { /* TODO(agent) */ }
  async getStatus(): Promise<SyncStatus> { /* TODO(agent) */ return { online: false, pending: 0 }; }
  async flushPendingChanges(): Promise<void> {
    // Local writes queue in sync_queue; push to server when online (Part II §125). I-2.
  }
}
```

## III.11 Context, Tools, Policy, Model skeletons (seams)

**Context manager** — assembles the EvidencePack under the token budget, ordering by authority (I-5, Part II §43–45, §69).

```ts
import type { ContextManager, ContextRequest, EvidencePack, LocalAgentStore,
  MemoryManager, ContextItem } from "@lap/agent-domain";
import type { AppConfig } from "@lap/shared-kernel";

export class DefaultContextManager implements ContextManager {
  constructor(private local: LocalAgentStore, private memory: MemoryManager, private cfg: AppConfig) {}

  async build(req: ContextRequest): Promise<EvidencePack> {
    // 1) gather candidates from each source (memory, local RAG, live cache)
    // 2) tag each with authority + provenance
    // 3) sort by AUTHORITY_ORDER then score
    // 4) pack greedily until cfg.contextTokenBudget is hit (drop lowest authority first)
    // TODO(agent): implement; NEVER let model_prior displace live/knowledge (I-5).
    return { items: [], usedTokens: 0, budget: this.cfg.contextTokenBudget };
  }
}
```

**Tool registry + example tool** — typed, permissioned, timed (Part II §48, §91; I-9).

```ts
import { z } from "zod";
export interface Tool {
  name: string;
  input: z.ZodTypeAny;
  permission: string;                     // checked by PolicyEngine (I-4)
  run(args: unknown, ctx: ToolContext): Promise<unknown>;
}

export const ContainerLookupTool: Tool = {
  name: "shipping.container.lookup",
  input: z.object({ containerNo: z.string().regex(/^[A-Z]{4}\d{7}$/) }),
  permission: "shipping:read",
  async run(args, ctx) {
    // I-5/I-6: this returns LIVE data via the service gateway; it is authoritative and cited.
    // TODO(agent): call RemoteAgentStore.fetchBusinessData(...) with timeout + typed error.
    throw new Error("not implemented");
  },
};
```

**Policy engine** — the disposer (I-4, I-6).

```ts
import type { PolicyEngine, PolicyDecision, ModelProposal, AgentSession } from "@lap/agent-domain";
export class DefaultPolicyEngine implements PolicyEngine {
  constructor(private cfg: unknown) {}
  async validate(p: ModelProposal, s: AgentSession): Promise<PolicyDecision> {
    // Enforce: tool permission (I-4), tenancy (I-7), RAG confidence floor,
    // require_sources for business facts (I-6), no disallowed actions.
    // TODO(agent): implement per agent policy pack (Part II §49, §135–136).
    return { allowed: true, action: p.action };
  }
}
```

**Model runtime** — three adapters behind one port (Part II §47).

```ts
import type { LanguageModel, GenerationRequest, ModelResponse } from "@lap/agent-domain";
export class LlamaCppModel implements LanguageModel {
  constructor(private cfg: unknown) {}
  async generate(req: GenerationRequest): Promise<ModelResponse> { throw new Error("TODO(agent): native llama.cpp bridge"); }
  async *generateStream() { throw new Error("TODO(agent)"); }
  async generateStructured<T>(): Promise<T> { throw new Error("TODO(agent): constrained/JSON decoding"); }
}
// OnnxModel, RemoteModel, TestLLM follow the same shape.
```

## III.12 Dependency-rule enforcer — `scripts/check-deps.ts`

Fails CI if any package violates §0.5.

```ts
import { readFileSync } from "node:fs";
import { globSync } from "glob";

const RULES: Record<string, string[]> = {
  // package -> packages it is ALLOWED to import
  "agent-domain": [],
  "shared-kernel": ["agent-domain"],
  "agent-runtime": ["agent-domain", "shared-kernel"],
  "context": ["agent-domain", "shared-kernel"],
  "memory": ["agent-domain", "shared-kernel"],
  "rag": ["agent-domain", "shared-kernel"],
  "tools": ["agent-domain", "shared-kernel"],
  "policies": ["agent-domain", "shared-kernel"],
  "channels": ["agent-domain", "shared-kernel", "agent-runtime"],
  "local-store": ["agent-domain", "shared-kernel"],
  "sync": ["agent-domain", "shared-kernel"],
  "model-runtime": ["agent-domain", "shared-kernel"],
  "speech": ["agent-domain", "shared-kernel"],
  "agent-core": ["*"], // composition root only
};

let violations = 0;
for (const [pkg, allowed] of Object.entries(RULES)) {
  for (const file of globSync(`packages/${pkg}/src/**/*.ts`)) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/from ["']@lap\/([\w-]+)["']/g)) {
      const dep = m[1]!;
      if (dep === pkg) continue;
      if (!allowed.includes("*") && !allowed.includes(dep)) {
        console.error(`DEP VIOLATION: ${pkg} imports ${dep} (${file})`);
        violations++;
      }
    }
  }
}
if (violations) { console.error(`${violations} layering violations (§0.5)`); process.exit(1); }
console.log("dependency rules OK");
```

## III.13 Testing harness

```ts
// vitest.config.ts — unit (fakes only, fast)
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["packages/**/*.test.ts"], environment: "node" } });
```

```ts
// Example: exercising the runtime through fakes (no infra).
import { describe, it, expect } from "vitest";
import { DefaultAgentRuntime } from "@lap/agent-runtime";
import { TestLLM, TestContextManager, TestPolicyEngine, TestToolRegistry, TestMemoryManager, TestStateMachine } from "@lap/agent-domain/testing";

describe("runtime honors policy before tools (I-4)", () => {
  it("does not execute a tool when policy denies", async () => {
    const tools = new TestToolRegistry();
    const rt = new DefaultAgentRuntime(new TestStateMachine(), new TestContextManager(),
      new TestLLM({ action: { name: "shipping.container.lookup", args: {} } }),
      new TestPolicyEngine({ allowed: false }), tools, new TestMemoryManager());
    const res = await rt.process(fakeSession(), { text: "where is MSCU1234567", channel: "chat" });
    expect(tools.executed).toBe(0);      // I-4 upheld
    expect(res.text).toMatch(/can.?t|unable|not permitted/i);
  });
});
```

Integration harness (`vitest.integration.config.ts`): spins an ephemeral PGlite in-memory instance and a Dockerized `pgvector/pgvector` Postgres, runs migrations, and asserts sync parity (I-2) and vector-search correctness (I-10).

## III.14 CI pipeline (`.github/workflows/ci.yml`)

```yaml
name: ci
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: pgvector/pgvector:pg16
        env: { POSTGRES_PASSWORD: pass, POSTGRES_DB: agent }
        ports: ["5432:5432"]
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm lint            # includes scripts/check-deps.ts (§0.5)
      - run: pnpm migrate
        env: { DATABASE_URL: postgres://postgres:pass@localhost:5432/agent }
      - run: pnpm test
      - run: pnpm test:int
        env: { DATABASE_URL: postgres://postgres:pass@localhost:5432/agent }
```

## III.15 Agent package loader

Loads an agent package (Part II §7–8, §117) into a runnable `Agent`. Config only — no secrets (I-12).

```ts
import { z } from "zod";
const AgentManifest = z.object({
  package: z.object({ id: z.string(), version: z.string() }),
  model: z.object({ name: z.string(), temperature: z.number().default(0.2) }),
  rag: z.object({ profile: z.string(), version: z.string() }),
  tools: z.array(z.string()),
  policies: z.object({ version: z.number() }),
  minimum_runtime: z.object({ version: z.string() }),
});
export type AgentManifest = z.infer<typeof AgentManifest>;

export function loadAgentPackage(dir: string): AgentManifest {
  // TODO(agent): read agent.yaml, validate with AgentManifest, resolve prompts/,
  // register declared tools against ToolRegistry, assert minimum_runtime satisfied (I-11).
  return null as never;
}
```

---

# Part IV — Coding Agent Playbooks

> **Normative.** Each playbook is a deterministic recipe: the exact files to touch, in order, plus the Definition-of-Done gates (§0.2). Follow the matching playbook rather than improvising. If a task fits no playbook, write an ADR proposing a new one (§0.9).

## P-1 — Add a new AgentType / agent package

1. Scaffold `agents/<name>/` mirroring Part II §8 (`agent.yaml`, `prompts/`, `rag/`, `tools/`, `services/`, `policies/`, `schemas/`, `tests/`).
2. Fill `agent.yaml` per Part II §7 (identity, model, knowledge, memory scopes, capabilities, channels, services, policies). **No secrets** (I-12).
3. Declare each tool in `tools/*.yaml`; implement any new tool via **P-2**.
4. Add a RAG profile (`rag/rag.yaml`) and knowledge manifest; ingest via the ingestion service.
5. Register the package with `loadAgentPackage` (§III.15) in the composition root.
6. **DoD:** agent-eval script (Part II §109) passes; the agent answers a golden scenario with grounded, cited evidence (I-6); memory stays scoped (I-8).

## P-2 — Add a new Tool

1. Create the `Tool` object in `packages/tools/src/<domain>/<name>.ts` following the `ContainerLookupTool` shape (§III.11): `name`, `input` (zod), `permission`, `run`.
2. If it returns business facts, `run` MUST call the service gateway via `RemoteAgentStore.fetchBusinessData`, wrapped in `withTimeout` and returning typed errors (I-9). Live results carry provenance `freshness: "live"` (I-5, I-6).
3. Add the tool's `permission` to the relevant agent policy pack; the PolicyEngine gates execution (I-4).
4. Register it in `DefaultToolRegistry`.
5. Add a `Test` double and a unit test proving policy-gating and timeout behavior.
6. **DoD:** tool cannot run without its permission; no unbounded await; provenance attached.

## P-3 — Sync a new table to the device

1. Add the table to **both** `infrastructure/postgres/migrations/` and `infrastructure/pglite/migrations/` with matching column semantics.
2. Add it to `SYNCED_TABLES` in `scripts/migrate.ts` (parity guard, I-2).
3. Declare a `SyncShapeDef` in `infrastructure/electric/shapes.ts` with a `where` clause scoped by tenant/subject — **never** sync a whole table (I-2, I-7).
4. Subscribe in the sync bootstrap so incoming rows upsert into PGlite via `LocalAgentStore`.
5. Define the conflict policy (Part II §124): server wins unless the row is device-owned and pending.
6. **DoD:** migration parity check passes; offline reads work from the local copy (I-13); no cross-tenant rows arrive.

## P-4 — Add a database migration

1. Create the next-numbered `NNNN_<change>.sql` in the server migrations dir (append-only; never edit an applied migration — I-11).
2. If the change touches a synced table, mirror it in the mobile migrations dir (P-3).
3. Vector columns use `EMBEDDING_DIM`; do not hard-code the number (I-10).
4. Run `pnpm migrate`; confirm the parity guard passes.
5. **DoD:** migration is idempotent-safe (guarded by `_migrations`), reversible where feasible, and documented in the change.

## P-5 — Add or swap a model / speech runtime

1. Implement the relevant port (`LanguageModel`, `Asr`, `Tts`, `Vad`) in `model-runtime` / `speech`.
2. Wire selection in `pickModel` / speech factory in the composition root (§III.7) via config (`LLM_RUNTIME`, `ASR_RUNTIME`, ...). No runtime literals.
3. Every call path uses `withTimeout` and returns typed errors, with a defined fallback (I-9).
4. Validate footprint on the 2 GB target before defaulting it on (Part II §96–100).
5. **DoD:** runtime is swappable by env alone; latency targets (Part II §102) measured; fallback proven by test.

## P-6 — Add a new channel

1. Implement the channel adapter in `packages/channels/` translating I/O to `UserInput`/`AgentResponse`.
2. Share the **same** `AgentRuntime` and conversation across channels (Part II §52, §120) — voice and chat use one brain (I-4).
3. Handle barge-in / partial input for voice (Part II §57).
4. **DoD:** a conversation started on one channel is continuable on another; no channel-specific business logic leaks into the runtime.

## P-7 — Reconcile a conflict between this document and reality

When an installed API, device limit, or measured result contradicts this document:

1. **Stop.** Do not silently diverge (§0.9).
2. Write `ADR/NNNN-*.md` (Appendix D) stating the conflict, options, and proposed resolution, naming affected invariants.
3. Update the affected Part II section and/or Part III scaffolding in the same change.
4. Add a code comment referencing the ADR at each divergence site.
5. **DoD:** document, code, and ADR agree again.

---

# Appendices

## Appendix A — Invariant quick-reference

| ID | Invariant |
|----|-----------|
| I-1 | Storage is abstracted behind ports; infra SDKs never leak past adapter packages. |
| I-2 | Server (PostgreSQL) is authoritative; phone holds a scoped subset. |
| I-3 | Memory / Knowledge / Live Data / Context stay separate. |
| I-4 | Runtime orchestrates; the model proposes, policy + tools dispose. |
| I-5 | Data Authority Hierarchy is enforced; lower tiers never override higher. |
| I-6 | No hallucinated facts; business answers are grounded and cited. |
| I-7 | Every tenant-data query filters by `tenant_id`. |
| I-8 | Memory scoping is explicit; no cross-agent/tenant/subject leakage. |
| I-9 | Every external call has timeout + typed error + fallback. |
| I-10 | `EMBEDDING_DIM` is single-sourced; server/mobile models agree. |
| I-11 | Deterministic & reproducible; versions recorded, migrations append-only. |
| I-12 | Agent packages carry config only; secrets live server-side. |
| I-13 | Offline is a first-class mode. |

## Appendix B — File → responsibility map

| Path | Owns | May import |
|------|------|-----------|
| `packages/agent-domain` | Types, ports, errors, constants | nothing (pure) |
| `packages/shared-kernel` | config, logger, clock, ids, `withTimeout` | agent-domain |
| `packages/agent-runtime` | orchestration | agent-domain, shared-kernel |
| `packages/context` `memory` `rag` `tools` `policies` | use-cases | agent-domain, shared-kernel |
| `packages/channels` | voice/chat adapters | + agent-runtime |
| `packages/local-store` | PGlite adapter (only place `@electric-sql/pglite` appears) | agent-domain, shared-kernel |
| `packages/sync` | Electric adapter (only place Electric client appears) | agent-domain, shared-kernel |
| `packages/model-runtime` `speech` | model/speech adapters | agent-domain, shared-kernel |
| `packages/agent-core` | composition root / DI | everything (wiring only) |
| `services/*` | server: RemoteAgentStore, gateway, RAG, memory, ingestion | infra SDKs |
| `infrastructure/*` | migrations, sync shapes | — |
| `agents/*` | agent packages (config) | — |
| `apps/*` | Android/web shells | agent-core |

## Appendix C — Glossary

See §0.6 for the canonical vocabulary table. Additional terms: **HNSW/IVFFlat** — pgvector approximate-nearest-neighbor index types (Part II §4.2); **shape** — Electric's synced subset of a table; **EvidencePack** — provenance-tagged, budget-bounded context for a single turn; **barge-in** — user interrupting TTS mid-utterance (Part II §57).

## Appendix D — ADR template (`ADR/0000-template.md`)

```markdown
# ADR-NNNN: <title>
Date: YYYY-MM-DD
Status: proposed | accepted | superseded by ADR-XXXX

## Context
What forced this decision? What conflicts with the current document (cite section / invariant)?

## Decision
The change we are making.

## Invariants affected
I-x, I-y (and how they are preserved or amended).

## Alternatives considered
Option A / B / C — why rejected.

## Consequences
Positive, negative, and follow-up work. Sections of this document updated: ...
```

## Appendix E — Upstream version pins (fill and keep current)

> **I-11.** Pin exact versions and re-verify the API touch-points marked "verify against installed version" in Part III whenever these change.

| Component | Pinned version | Verified API touch-points |
|-----------|----------------|---------------------------|
| `@electric-sql/pglite` | `0.3.11` | `PGlite.create` (**must** take a dataDir string — ADR-0005), `/live`, `/vector` extension imports (§III.9). Ships PostgreSQL 17.5 (WASM). |
| pgvector (server) | `0.8.6`-line | HNSW/IVFFlat, `<=>` cosine op (§III.9). Mobile uses exact search, no ANN index (see mobile migrations). |
| Electric client | *not installed* | The device speaks the HTTP shape API directly (`GET /v1/shape`, `electric-offset`/`electric-handle` headers, `must-refetch` on 409) via `HttpShapeTransport` (§III.10). No round-trip against a live server yet — ADR-0001. |
| Local LLM runtime | *bridge only* (llama.cpp / onnxruntime via JNI) | Structured decoding is enforced JS-side by `parseProposal` (§III.11); the native library is loaded lazily and its absence is a supported state (ADR-0002). |
| Speech runtime | *bridge only* (Sherpa-ONNX-class) | ASR through `NativeSpeechBridge`; TTS through the platform engine with playback native. Browser/WebView fallback uses the Web Speech API. |
| Embedding model | `hashing-384-v1` (`EMBEDDING_DIM=384`) | Deterministic on-device embedder (ADR-0006). Retrieval filters on `model_name`, so vectors from different models are never compared. `RemoteEmbedder` remains available for bge-small-en deployments. |
| Node / pnpm | Node ≥ 20 (built on 22.22), pnpm 10 | workspace resolution, `tsx` for scripts |
| TypeScript | `5.7.3` | strict + `exactOptionalPropertyTypes` + `noUncheckedIndexedAccess` (§III.2) |
| React / React DOM | `19.1.0` | `createRoot`, automatic JSX runtime (`"jsx": "react-jsx"`); device app only (ADR-0008). |
| CopilotKit | `@copilotkit/react-core` / `core` / `shared` `1.80.0` | Headless entries only: `v2/headless` (`CopilotKitCoreReact`, `useAgent`, `useRenderToolCall`), `v2/context` (`CopilotKitContext`, `LicenseContext`); `agents__unsafe_dev_only` for on-device agents (ADR-0008). |
| AG-UI | `@ag-ui/client` `1.0.2`, `rxjs` `7.8.1` | `AbstractAgent.run(input): Observable<BaseEvent>`, `EventType` (`RUN_*`, `TEXT_MESSAGE_*`, `TOOL_CALL_*` incl. `TOOL_CALL_RESULT`) (ADR-0008). |

**Accepted ADRs affecting this document:** 0001 (spike results), 0002 (`HeuristicModel` as a
production fallback), 0003 (flat ESLint config), 0004 (`AppError.cause` override), 0005 (PGlite
dataDir argument), 0006 (default embedding model + `model_name` filtering), 0007
(`ContextPlanner.plan` takes a `PlanScope`), 0008 (chat surface on CopilotKit's headless hooks over
a local AG-UI agent).

## Appendix F — First technical spike (unchanged priority)

Before broad implementation, validate on the **actual 2 GB target device**: PGlite Android/WASM embedding and persistence; pgvector search on-device; Electric sync round-trip; and simultaneous local memory usage with the LLM + speech stack within the RAM budget (Part II §96–100, §148). Capture results as `ADR/0001-spike-results.md`.

---

*End of canonical specification. Changes flow only through the ADR process (§0.9). This document, its invariants first, is the single source of truth for every coding agent working on the Local AI Agent Platform.*
