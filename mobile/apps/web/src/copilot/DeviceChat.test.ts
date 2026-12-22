/**
 * The session queue in DeviceChat: a conversation swap never lands while an answer is still
 * streaming, and a turn never starts against a half-opened session.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentDefinition } from "@lap/agent-domain";
import { fakeSession } from "@lap/agent-domain/testing";
import type { DeviceContext } from "../platform/bootstrap.js";
import { DeviceChat } from "./DeviceChat.js";

function deviceWith(start: ReturnType<typeof vi.fn>): DeviceContext {
  const definition = {
    code: "shipping-information", name: "Shipping Information", description: "", greeting: "Hi",
  } as AgentDefinition;
  return {
    agents: [definition],
    defaultAgent: "shipping-information",
    canSignOut: false,
    agentIds: { "shipping-information": "agent-1" },
    config: { llmTimeoutMs: 1000, agentApiTimeoutMs: 1000 },
    router: { route: () => ({ code: "shipping-information", confidence: 1 }) },
    platform: {
      agent: () => ({ definition, chat: { start } }),
      repositories: { conversation: { recentTurns: () => Promise.resolve([]) } },
    },
  } as unknown as DeviceContext;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("DeviceChat session queue", () => {
  // No Android shell here: `window.LapNative` is absent, so the device user is the subject.
  beforeEach(() => { vi.stubGlobal("window", {}); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("opens a session and greets", async () => {
    const chat = new DeviceChat(deviceWith(vi.fn().mockResolvedValue(fakeSession())));
    await chat.openSession("shipping-information");
    expect(chat.agent("shipping-information").messages).toMatchObject([
      { role: "assistant", content: "Hi" },
    ]);
  });

  it("holds a session change until the run in flight has finished", async () => {
    const start = vi.fn().mockResolvedValue(fakeSession());
    const chat = new DeviceChat(deviceWith(start));
    await chat.openSession("shipping-information");
    start.mockClear();

    const run = deferred();
    chat.trackRun(run.promise);
    const swap = chat.openSession("shipping-information");
    await new Promise((r) => setTimeout(r, 10));
    expect(start).not.toHaveBeenCalled();

    run.resolve();
    await swap;
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("does not let a failed run block later session changes", async () => {
    const start = vi.fn().mockResolvedValue(fakeSession());
    const chat = new DeviceChat(deviceWith(start));
    chat.trackRun(Promise.reject(new Error("run failed")));
    await expect(chat.openSession("shipping-information")).resolves.toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("recovers after a session fails to open", async () => {
    const start = vi.fn()
      .mockRejectedValueOnce(new Error("store unavailable"))
      .mockResolvedValue(fakeSession());
    const chat = new DeviceChat(deviceWith(start));
    await expect(chat.openSession("shipping-information")).rejects.toThrow(/unavailable/);
    await expect(chat.openSession("shipping-information")).resolves.toBeUndefined();
    await expect(chat.ready()).resolves.toBeUndefined();
  });
});
