import { describe, expect, it, vi } from "vitest";
import { AppError, DEFAULT_EMBEDDING_MODEL } from "@lap/agent-domain";
import {
  CircuitBreaker, ConsoleLogger, FixedClock, SeededIdGen, estimateTokens, loadConfig,
  truncateToTokens, uuidv7, withFallback, withRetry, withTimeout,
} from "./index.js";

const BASE_ENV = {
  DATABASE_URL: "postgres://u:p@localhost:5432/agent",
  ELECTRIC_URL: "http://localhost:5133",
  AGENT_API_URL: "http://localhost:8787",
};

describe("withTimeout (I-9)", () => {
  it("returns the value when the operation finishes in time", async () => {
    await expect(withTimeout(async () => "done", 1000, "op")).resolves.toBe("done");
  });

  it("rejects with a typed timeout error naming the invariant", async () => {
    const hang = () => new Promise<never>(() => {});
    await expect(withTimeout(hang, 20, "slow.op")).rejects.toMatchObject({
      kind: "timeout", invariant: "I-9",
    });
  });

  it("clears its timer so a fast operation does not hold the process open", async () => {
    const spy = vi.spyOn(globalThis, "clearTimeout");
    await withTimeout(async () => 1, 1000, "op");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("withFallback (I-9: defined fallback)", () => {
  it("substitutes the fallback value when the call fails", async () => {
    const result = await withFallback(
      async () => { throw new Error("upstream down"); },
      100, "op", (e) => `fallback:${e.kind}`,
    );
    expect(result).toBe("fallback:unavailable");
  });
});

describe("withRetry", () => {
  it("retries transient failures and stops at the attempt limit", async () => {
    let calls = 0;
    const op = async (): Promise<string> => {
      calls += 1;
      throw AppError.of("unavailable", "flaky");
    };
    await expect(withRetry(op, { attempts: 3, baseDelayMs: 1, sleep: async () => {} }, "op"))
      .rejects.toMatchObject({ kind: "unavailable" });
    expect(calls).toBe(3);
  });

  it("does not retry a non-transient failure", async () => {
    let calls = 0;
    const op = async (): Promise<string> => {
      calls += 1;
      throw AppError.of("validation", "bad input");
    };
    await expect(withRetry(op, { attempts: 5, baseDelayMs: 1, sleep: async () => {} }, "op"))
      .rejects.toMatchObject({ kind: "validation" });
    expect(calls).toBe(1);
  });
});

describe("CircuitBreaker (Part II §103)", () => {
  it("opens after the threshold and recovers after the cooldown", async () => {
    const clock = new FixedClock(new Date("2026-08-12T08:00:00Z"));
    const breaker = new CircuitBreaker(2, 30_000, clock);

    for (let i = 0; i < 2; i++) {
      await breaker.run(async () => { throw AppError.of("unavailable", "down"); }, () => "fb");
    }
    expect(breaker.state()).toBe("open");

    // While open the operation is skipped entirely — no per-turn latency spent on a dead service.
    let attempted = false;
    const result = await breaker.run(async () => { attempted = true; return "live"; }, () => "fb");
    expect(attempted).toBe(false);
    expect(result).toBe("fb");

    clock.advance(31_000);
    expect(breaker.state()).toBe("half_open");
    expect(await breaker.run(async () => "live", () => "fb")).toBe("live");
    expect(breaker.state()).toBe("closed");
  });
});

describe("config loader", () => {
  it("fails fast when a required endpoint is malformed", () => {
    expect(() => loadConfig({ ...BASE_ENV, ELECTRIC_URL: "not-a-url" }))
      .toThrowError(/invalid configuration/);
  });

  it("rejects an embedding dimension that disagrees with the code constant (I-10)", () => {
    expect(() => loadConfig({ ...BASE_ENV, EMBEDDING_DIM: "768" }))
      .toThrowError(/EMBEDDING_DIM mismatch/);
  });

  it("applies documented defaults", () => {
    const cfg = loadConfig(BASE_ENV);
    expect(cfg.contextTokenBudget).toBe(1800);
    expect(cfg.ragMaxChunks).toBe(6);
    expect(cfg.llmTimeoutMs).toBe(8000);
  });

  it("defaults the embedder to the single-sourced on-device model (I-10, ADR-0006)", () => {
    expect(loadConfig(BASE_ENV).embeddingModel).toBe(DEFAULT_EMBEDDING_MODEL);
    expect(loadConfig({ ...BASE_ENV, EMBEDDING_MODEL: "bge-small-en" }).embeddingModel)
      .toBe("bge-small-en");
  });
});

describe("ids and clock (I-11)", () => {
  it("generates time-ordered uuid v7 values", () => {
    const early = uuidv7(1_700_000_000_000);
    const late = uuidv7(1_800_000_000_000);
    expect(early < late).toBe(true);
    expect(early[14]).toBe("7");                       // version nibble
    expect(["8", "9", "a", "b"]).toContain(early[19]); // variant nibble
  });

  it("seeds deterministic ids for golden tests", () => {
    const gen = new SeededIdGen();
    expect(gen.next()).not.toBe(gen.next());
    expect(new SeededIdGen().next()).toBe(new SeededIdGen().next());
  });

  it("advances a fixed clock only when told to", () => {
    const clock = new FixedClock(new Date("2026-08-12T00:00:00Z"));
    const first = clock.now().getTime();
    clock.advance(5000);
    expect(clock.now().getTime() - first).toBe(5000);
  });
});

describe("token estimation (Part II §69)", () => {
  it("never underestimates badly enough to overflow a budget", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("hello")).toBeGreaterThan(0);
    const long = "word ".repeat(100);
    expect(estimateTokens(long)).toBeGreaterThanOrEqual(100);
  });

  it("truncates on a word boundary and marks the elision", () => {
    const text = "The documentation cutoff for MSC exports at Chennai is 48 hours before ETD.";
    const short = truncateToTokens(text, 5);
    expect(short.length).toBeLessThan(text.length);
    expect(short.endsWith("…")).toBe(true);
  });
});

describe("logger", () => {
  it("filters below the configured level and carries child bindings", () => {
    const lines: string[] = [];
    const logger = new ConsoleLogger("warn", {}, (l) => lines.push(l));
    logger.info("ignored");
    logger.child({ agent: "shipping" }).warn("kept", { code: 1 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      level: "warn", msg: "kept", agent: "shipping", code: 1,
    });
  });
});
