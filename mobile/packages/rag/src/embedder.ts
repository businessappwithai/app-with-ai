import { AppError, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIM, type Embedder } from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

/** FNV-1a, 32-bit. Stable across engines and platforms — required for I-10 parity. */
function hash32(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/** Sub-word shingles let the embedder match `MSCU1234567` against `MSCU 1234567`. */
function shingles(token: string, size = 4): string[] {
  if (token.length <= size) return [token];
  const out: string[] = [];
  for (let i = 0; i + size <= token.length; i++) out.push(token.slice(i, i + size));
  return out;
}

export const HASHING_EMBEDDING_MODEL = DEFAULT_EMBEDDING_MODEL;

/**
 * Deterministic on-device embedder (ADR-0006).
 *
 * Signed feature hashing over unigrams, bigrams and character shingles, L2-normalized. It needs
 * no weights, no runtime, and no network, which is what makes local RAG survive a cold start on
 * a 2 GB device (Part II §96–97) and work offline (I-13).
 *
 * I-10 is upheld by identity, not by luck: the vectors are a pure function of the text, so the
 * server-side ingestion service produces byte-identical vectors for the same chunk. Retrieval
 * additionally filters on `model_name`, so vectors from a different model can never be compared.
 */
export class HashingEmbedder implements Embedder {
  readonly dim = EMBEDDING_DIM;
  readonly model = HASHING_EMBEDDING_MODEL;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => this.embedOne(t));
  }

  embedOne(text: string): number[] {
    const v = new Array<number>(this.dim).fill(0);
    const tokens = tokenize(text);

    const add = (feature: string, weight: number): void => {
      const h = hash32(feature);
      const index = h % this.dim;
      // A second hash bit decides the sign, which keeps unrelated collisions from stacking.
      const sign = (h >>> 31) === 1 ? -1 : 1;
      v[index] = (v[index] ?? 0) + sign * weight;
    };

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token === undefined) continue;
      add(token, 1);
      for (const s of shingles(token)) add(`#${s}`, 0.5);
      const next = tokens[i + 1];
      if (next !== undefined) add(`${token}_${next}`, 0.75);
    }

    const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0));
    return norm === 0 ? v : v.map((x) => x / norm);
  }
}

export interface RemoteEmbedderOptions {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Server-side embedding (e.g. bge-small-en) for parity with a server-embedded corpus. */
export class RemoteEmbedder implements Embedder {
  readonly dim = EMBEDDING_DIM;
  readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: RemoteEmbedderOptions) {
    this.model = options.model;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await withTimeout(
      () => this.fetchImpl(new URL("/api/v1/embeddings", this.options.baseUrl).toString(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: this.model, input: texts }),
      }),
      this.options.timeoutMs ?? 5000,
      "embedder.embed",
    );
    if (!res.ok) {
      throw AppError.of("unavailable", `embedding service failed: ${res.status}`, {
        invariant: "I-9",
      });
    }
    const body = (await res.json()) as { embeddings?: number[][] };
    const embeddings = body.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
      throw AppError.of("unavailable", "embedding service returned an unusable payload");
    }
    for (const e of embeddings) {
      if (e.length !== EMBEDDING_DIM) {
        throw AppError.of("validation", `embedding dim mismatch: ${e.length}`, { invariant: "I-10" });
      }
    }
    return embeddings;
  }
}

/**
 * I-9/I-13: prefer the server's embedder when reachable, fall back to the deterministic local
 * one. Because the two models are not comparable, the fallback also reports which model produced
 * each vector so callers can tag storage correctly (I-10).
 */
export class FallbackEmbedder implements Embedder {
  readonly dim = EMBEDDING_DIM;
  private active: Embedder;

  constructor(
    private readonly primary: Embedder,
    private readonly secondary: Embedder,
    private readonly onFallback?: (e: AppError) => void,
  ) {
    this.active = primary;
  }

  get model(): string { return this.active.model; }

  async embed(texts: string[]): Promise<number[][]> {
    try {
      const out = await this.primary.embed(texts);
      this.active = this.primary;
      return out;
    } catch (e) {
      this.onFallback?.(AppError.from(e, "unavailable"));
      this.active = this.secondary;
      return this.secondary.embed(texts);
    }
  }
}
