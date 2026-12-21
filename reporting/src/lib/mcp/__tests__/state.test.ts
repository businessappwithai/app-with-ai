import { describe, expect, test } from "bun:test";
import { MAX_ROUNDS, signState, STATE_TTL_MS, verifyState } from "../state";

const SECRET = "s".repeat(40);
const OTHER_SECRET = "o".repeat(40);
const NOW = 1_800_000_000_000;
const input = {
  capability: "report.create",
  actor: "agent-1",
  partial: { name: "Q3" },
  asked: ["chart_type"],
  round: 0,
};
const expected = { capability: "report.create", actor: "agent-1" };

describe("requestState", () => {
  test("a signed state verifies and carries what was asked", () => {
    const { handle } = signState(input, SECRET, NOW);
    const result = verifyState(handle, expected, SECRET, NOW + 1000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.partial).toEqual({ name: "Q3" });
      expect(result.state.asked).toEqual(["chart_type"]);
      expect(result.state.exp).toBe(NOW + STATE_TTL_MS);
    }
  });

  test("a different secret does not verify it", () => {
    const { handle } = signState(input, SECRET, NOW);
    expect(verifyState(handle, expected, OTHER_SECRET, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  test("a payload edited after signing does not verify", () => {
    const { handle } = signState(input, SECRET, NOW);
    const [encoded, signature] = handle.split(".") as [string, string];
    const tampered = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      partial: Record<string, unknown>;
    };
    tampered.partial = { name: "Q3", owner: "someone-else" };
    const forged = `${Buffer.from(JSON.stringify(tampered)).toString("base64url")}.${signature}`;
    expect(verifyState(forged, expected, SECRET, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  test("a state is refused after it expires, and not before", () => {
    const { handle } = signState(input, SECRET, NOW);
    expect(verifyState(handle, expected, SECRET, NOW + STATE_TTL_MS).ok).toBe(true);
    expect(verifyState(handle, expected, SECRET, NOW + STATE_TTL_MS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  test("it is bound to the capability and to the actor", () => {
    const { handle } = signState(input, SECRET, NOW);
    expect(verifyState(handle, { ...expected, capability: "report.delete" }, SECRET, NOW)).toEqual(
      { ok: false, reason: "wrong_capability" }
    );
    expect(verifyState(handle, { ...expected, actor: "agent-2" }, SECRET, NOW)).toEqual({
      ok: false,
      reason: "wrong_actor",
    });
  });

  test("a call that has asked too many times is refused", () => {
    const { handle } = signState({ ...input, round: MAX_ROUNDS }, SECRET, NOW);
    expect(verifyState(handle, expected, SECRET, NOW)).toEqual({
      ok: false,
      reason: "too_many_rounds",
    });
  });

  test("garbage is malformed, never a thrown error", () => {
    for (const handle of ["", "nodot", ".", "a.b", "....."]) {
      const result = verifyState(handle, expected, SECRET, NOW);
      expect(result.ok).toBe(false);
    }
  });

  test("every state has its own nonce", () => {
    const first = signState(input, SECRET, NOW).state.nonce;
    const second = signState(input, SECRET, NOW).state.nonce;
    expect(first).not.toBe(second);
  });
});
