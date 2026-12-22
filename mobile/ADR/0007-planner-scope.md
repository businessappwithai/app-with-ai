# ADR-0007: `ContextPlanner.plan` takes an explicit `PlanScope`
Date: 2026-08-12
Status: accepted

## Context
Part II §43 defines `plan(input: string, state: ConversationState): Promise<ContextPlan>`. The
returned plan contains `MemoryQuery[]`, and I-7 requires every tenant-data query to filter by
`tenant_id` — but the signature gives the planner no tenant, no agent and no conversation to
filter by. The only ways to satisfy I-7 with that signature are to capture the identifiers in the
planner's constructor, or to smuggle them through `ConversationState`.

Constructor capture is wrong in this architecture: the composition root builds one planner per
agent, and one agent instance serves many sessions, tenants and callers. A captured `tenantId`
would either be blank (and produce unscoped queries) or would leak one session's scope into
another — precisely the I-7/I-8 failure the invariants exist to prevent.

## Decision
Extend the port to `plan(input, state, scope: PlanScope)` where `PlanScope` carries `tenantId`,
`agentId`, `conversationId`, optional `subjectType`/`subjectId`, `channel`, and `offline`.
`DefaultContextManager` derives the scope from the session on every turn and passes it down;
`DefaultContextPlanner`'s constructor now holds only static configuration (RAG profile, available
tools, limits).

## Invariants affected
- **I-7** is now expressible: every `MemoryQuery` and `KnowledgeQuery` the planner emits is
  tenant-scoped by construction.
- **I-8** is upheld across sessions: no scope is retained between turns.
- **I-13**: `offline` reaches the planner, so it can decline to plan service calls that cannot
  succeed instead of planning them and failing.

## Alternatives considered
- **Capture scope in the constructor, build a planner per session.** Allocates a planner per
  session for no benefit, and still leaves the port unable to express tenancy for other
  implementations. Rejected.
- **Widen `ConversationStateSnapshot` to carry tenancy.** Overloads a conversation-state type
  with request identity and makes the coupling implicit. Rejected.

## Consequences
Part II §43's `ContextPlanner` snippet should be updated to the three-argument form.
`TestContextPlanner` accepts the extra argument. No other caller is affected — the port is
consumed only by `DefaultContextManager`.
