# ADR-0006: The default embedding model is a deterministic hashing embedder
Date: 2026-08-12
Status: accepted

## Context
`.env.example` (§III.2) sets `EMBEDDING_MODEL=bge-small-en` with `EMBEDDING_DIM=384`, and I-10
requires the server and mobile embedding models to agree or "retrieval is invalid". Running
bge-small-en on the device means shipping and loading a transformer alongside the LLM and the
speech stack, inside a 2 GB budget (Part II §96–100) — and it is not available at all before the
first model download completes, which breaks I-13's offline-first requirement for local RAG.

The invariant at risk is subtle: nothing in the schema previously prevented a chunk embedded by
one model from being compared against a query embedded by another. `memory_embedding.model_name`
and `document_embedding.model_name` existed but were not enforced.

## Decision
Two changes:

1. **`DEFAULT_EMBEDDING_MODEL` is single-sourced in `agent-domain/constants.ts`** next to
   `EMBEDDING_DIM`, and defaults to `hashing-384-v1`: signed feature hashing over unigrams,
   bigrams and character shingles, L2-normalized to 384 dimensions. It is a pure function of the
   text, so server-side ingestion and on-device embedding produce identical vectors by
   construction rather than by coordination.
2. **Retrieval filters on `model_name`.** `PGliteAgentStore.vectorSearch`,
   `PGliteMemoryRepository.semanticSearch` and `PGliteKnowledgeRepository.search` all constrain
   `e.model_name = <active model>`, and writes stamp the active model. Vectors from a different
   model are now unreachable rather than silently mis-compared.

`RemoteEmbedder` remains available for deployments that embed with bge-small-en (or anything
else) on both sides; `FallbackEmbedder` composes the two. Switching models is a re-ingestion,
which the `model_name` filter makes safe to do incrementally.

## Invariants affected
- **I-10** is strengthened from "dimensions match" to "dimensions *and* model match, enforced at
  the query". This is the substantive change.
- **I-13** satisfied: local RAG works on a cold device with no weights and no network.
- **I-11** satisfied: embeddings are deterministic, so retrieval evals are reproducible.

## Alternatives considered
- **Ship bge-small-en on-device.** Best retrieval quality; costs RAM against the LLM and speech
  runtimes and cannot serve a cold start. Retained as a configuration, not the default.
- **Embed only on the server.** Violates I-13 — no offline retrieval at all.
- **Keep bge-small-en as the name and hash locally.** Would leave two incompatible vector spaces
  under one label, i.e. exactly the I-10 failure. Rejected.

## Consequences
Retrieval quality is lexical-leaning: it matches identifiers, procedure names and terminology
well, and handles pure paraphrase worse than a neural embedder. `pnpm eval:rag` measures this
against the golden set so the trade-off stays visible, and a deployment that needs paraphrase
robustness switches `EMBEDDING_MODEL` and re-ingests. §III.2's `.env.example` gains
`EMBEDDING_MODEL=hashing-384-v1` as the documented default.
