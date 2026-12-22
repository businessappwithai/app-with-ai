import { describe, expect, it } from "vitest";
import {
  AppError, type DataRequest, type ErrorKind, type ServiceConnector, type ServiceContext,
} from "@lap/agent-domain";
import { TEST_AGENT, TEST_TENANT } from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { DefaultServiceRegistry } from "./ServiceRegistry.js";

const HTTP: ServiceContext["http"] = {
  get: async () => ({}),
  post: async () => ({}),
};
const CONTEXT: ServiceContext = { tenantId: TEST_TENANT, agentId: TEST_AGENT, http: HTTP };
const REQUEST: DataRequest = {
  tenantId: TEST_TENANT, agentId: TEST_AGENT, service: "probe", operation: "read", arguments: {},
};

/** A connector whose next outcome the test scripts. */
class ScriptedConnector implements ServiceConnector {
  executed = 0;
  next: ErrorKind | "ok" = "ok";
  id(): string { return "probe"; }
  operations() { return [{ id: "read", permission: "probe:read", maxAgeMs: 0 }] as const; }
  async execute(): Promise<unknown> {
    this.executed += 1;
    if (this.next !== "ok") throw AppError.of(this.next, `scripted ${this.next}`);
    return { value: 1 };
  }
}

function setup(threshold = 3) {
  const connector = new ScriptedConnector();
  const registry = new DefaultServiceRegistry({
    logger: nullLogger, breakerThreshold: threshold, breakerCooldownMs: 60_000,
  });
  registry.register(connector);
  return { connector, registry };
}

describe("DefaultServiceRegistry circuit breaker (I-9)", () => {
  it.each(["validation", "not_found", "policy_denied", "unauthorized", "conflict"] as const)(
    "does not count a %s error as an upstream failure",
    async (kind) => {
      const { connector, registry } = setup(2);
      connector.next = kind;
      for (let i = 0; i < 5; i += 1) {
        const result = await registry.call(REQUEST, CONTEXT);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.kind).toBe(kind);
      }

      connector.next = "ok";
      const after = await registry.call(REQUEST, CONTEXT);
      expect(after.ok).toBe(true);
      expect(connector.executed).toBe(6);
    },
  );

  it.each(["unavailable", "timeout"] as const)(
    "opens the circuit after repeated %s errors and then skips the connector",
    async (kind) => {
      const { connector, registry } = setup(2);
      connector.next = kind;
      await registry.call(REQUEST, CONTEXT);
      await registry.call(REQUEST, CONTEXT);
      expect(connector.executed).toBe(2);

      const blocked = await registry.call(REQUEST, CONTEXT);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.error.message).toMatch(/circuit is open/);
      expect(connector.executed).toBe(2);
    },
  );

  it("treats an unexpected non-AppError throw as an upstream failure", async () => {
    const { registry } = setup(1);
    registry.register({
      id: () => "probe",
      operations: () => [{ id: "read", permission: "probe:read", maxAgeMs: 0 }],
      execute: async () => { throw new Error("socket hang up"); },
    });
    const first = await registry.call(REQUEST, CONTEXT);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.kind).toBe("unavailable");
    const second = await registry.call(REQUEST, CONTEXT);
    if (!second.ok) expect(second.error.message).toMatch(/circuit is open/);
  });

  it("bad input interleaved with real outages does not reset or advance the count", async () => {
    const { connector, registry } = setup(2);
    connector.next = "unavailable";
    await registry.call(REQUEST, CONTEXT);          // failure 1
    connector.next = "validation";
    await registry.call(REQUEST, CONTEXT);          // ignored
    connector.next = "unavailable";
    await registry.call(REQUEST, CONTEXT);          // failure 2 -> open
    const blocked = await registry.call(REQUEST, CONTEXT);
    if (!blocked.ok) expect(blocked.error.message).toMatch(/circuit is open/);
    expect(connector.executed).toBe(3);
  });
});

describe("DefaultServiceRegistry per-operation timeout (D5, I-9)", () => {
  class SlowConnector implements ServiceConnector {
    id(): string { return "slow"; }
    operations() {
      return [
        { id: "bounded", permission: "slow:read", maxAgeMs: 0, timeoutMs: 200 },
        { id: "default", permission: "slow:read", maxAgeMs: 0 },
      ] as const;
    }
    async execute(): Promise<unknown> {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { value: 1 };
    }
  }
  const call = (operation: string) => {
    const registry = new DefaultServiceRegistry({ logger: nullLogger, timeoutMs: 20 });
    registry.register(new SlowConnector());
    return registry.call({ ...REQUEST, service: "slow", operation }, CONTEXT);
  };

  it("an operation's own bound wins over the registry default", async () => {
    expect((await call("bounded")).ok).toBe(true);
  });

  it("an operation without one keeps the default", async () => {
    const result = await call("default");
    expect(!result.ok && result.error.kind).toBe("timeout");
  });
});

describe("a service this deployment has not connected", () => {
  // Found by QA of the generated hospital phone app: run locally with no reporting platform, the
  // suggested "Which reports can I see?" answered "no connector registered for reporting" — a
  // developer's sentence handed to the person asking. It is a refusal (asking again gets the same
  // answer), so it stays not_found, in words the person can act on.
  it("says the service is not connected, in plain words", async () => {
    const { registry } = setup();
    const r = await registry.call({ ...REQUEST, service: "reporting" }, CONTEXT);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.kind).toBe("not_found");
    expect(r.error.message).toBe("it is not connected on this deployment");
    expect(r.error.message).not.toMatch(/connector|registered/);
  });
});

describe("writes are kept off the read path (ADR-0017)", () => {
  class EditConnector implements ServiceConnector {
    executed: string[] = [];
    id(): string { return "app"; }
    operations() {
      return [
        { id: "read", permission: "app:read", maxAgeMs: 0 },
        { id: "save", permission: "app:write", maxAgeMs: 0, writes: true as const },
      ];
    }
    async execute(operation: string): Promise<unknown> {
      this.executed.push(operation);
      return { ok: true };
    }
  }
  const run = (operation: string, writes: boolean | undefined) => {
    const registry = new DefaultServiceRegistry({ logger: nullLogger });
    const connector = new EditConnector();
    registry.register(connector);
    const context = writes === undefined ? CONTEXT : { ...CONTEXT, writes };
    return { connector, result: registry.call({ ...REQUEST, service: "app", operation }, context) };
  };

  it("refuses a write asked for on the read path, before the connector runs", async () => {
    const { connector, result } = run("save", undefined);
    const r = await result;
    expect(!r.ok && r.error.kind).toBe("policy_denied");
    expect(connector.executed).toEqual([]);
  });

  it("refuses a read asked for on the write path", async () => {
    const { connector, result } = run("read", true);
    expect((await result).ok).toBe(false);
    expect(connector.executed).toEqual([]);
  });

  it("runs a write asked for as one", async () => {
    const { connector, result } = run("save", true);
    expect((await result).ok).toBe(true);
    expect(connector.executed).toEqual(["save"]);
  });
});
