# ADR-0002: A deterministic `HeuristicModel` is a first-class LanguageModel adapter
Date: 2026-08-12
Status: accepted

## Context
Part II §47 lists four `LanguageModel` implementations: `LocalQwenLlamaCpp`, `LocalQwenOnnx`,
`RemoteLLM`, `TestLLM`. Two platform requirements are not satisfied by that set:

- **I-9** requires every external call to have "a timeout, a typed error, **and a defined
  fallback**". For the model call, the only fallbacks available from that list are another
  network call (unavailable offline) or failing the turn.
- **I-13** makes offline a first-class mode. A 2 GB device may boot before the model weights are
  resident, may evict them under memory pressure (Part II §96–97), or may ship without them.
  `TestLLM` is a test double and must not run in production.

Without a third option, a cold or missing model runtime turns every user turn into an error,
which contradicts §94's "the agent still works offline" behavior.

## Decision
Add `HeuristicModel` to `packages/model-runtime` as a production adapter implementing
`LanguageModel`. It is deterministic and dependency-free: it classifies intent and extracts
entities with the Part II §130 router rules, proposes a tool action when live data is required,
and otherwise drafts an answer **only** from items already present in the `EvidencePack`.

It is wired as the secondary of `FallbackModel` in the composition root, never as the primary
unless `LLM_RUNTIME=heuristic` is set explicitly.

## Invariants affected
- **I-4** preserved: it proposes; the policy engine and tool registry still dispose. It has no
  path to execute a tool or write memory.
- **I-6** preserved and strengthened: it cannot hallucinate a business fact because it emits no
  text that is not already in the evidence pack, with citations attached.
- **I-9** satisfied: this is the "defined fallback" the invariant demands.
- **I-13** satisfied: a device with no model weights still answers from local memory, local RAG
  and cached business data.
- **I-11** preserved: it is deterministic, so golden context/answer tests are stable.

It duplicates a minimal intent/entity extractor that `packages/context`'s `ContextPlanner` also
owns. §0.5 forbids an adapter package from importing a use-case package, and the two serve
different purposes (routing vs. proposing). The duplicate only runs when no plan is attached to
the pack, and both are covered by tests.

## Alternatives considered
- **Fail the turn when the model is unavailable.** Violates I-9 and I-13. Rejected.
- **Fall back to the remote model.** Unavailable in exactly the situation the fallback exists
  for (no network). Kept as the *first* fallback where a network exists, not the last.
- **Use `TestLLM` in production.** A test double in a shipping path; no grounding guarantees.
  Rejected.

## Consequences
Part II §47's implementation list should gain `HeuristicModel`. The platform's worst-case answer
quality is bounded by evidence quality rather than by model availability. Product copy should not
promise generative phrasing when the fallback is active — the runtime surfaces this by tagging
the response `offline` and adding a freshness disclosure (Part II §128).
