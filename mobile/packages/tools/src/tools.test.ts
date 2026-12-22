import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, err, ok, type ToolContext } from "@lap/agent-domain";
import { TestBusinessCache, TestRemoteAgentStore, fakeSession } from "@lap/agent-domain/testing";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { DefaultToolRegistry } from "./ToolRegistry.js";
import { BusinessDataTool, toJsonSchema } from "./shipping/BusinessDataTool.js";
import { createShippingTools } from "./shipping/index.js";

const clock = new FixedClock(new Date("2026-08-12T08:00:00Z"));

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    session: fakeSession(),
    tenantId: "11111111-1111-7111-8111-111111111111",
    agentId: "22222222-2222-7222-8222-222222222222",
    grants: ["shipping:read"],
    offline: false,
    ...overrides,
  };
}

function build(options: { live?: boolean } = {}) {
  const remote = new TestRemoteAgentStore();
  if (options.live !== false) {
    remote.live = {
      source: "shipping-service",
      retrievedAt: "2026-08-12T08:00:00.000Z",
      authority: "live_service",
      data: { containerNo: "MSCU1234567", status: "DISCHARGED" },
    };
  }
  const cache = new TestBusinessCache();
  const registry = new DefaultToolRegistry(nullLogger, clock);
  for (const tool of createShippingTools({ remote, cache, clock })) registry.register(tool);
  return { registry, remote, cache };
}

describe("tool registry (I-4, Part II §91)", () => {
  it("refuses a tool whose permission was not granted, even if asked to run it", async () => {
    const { registry, remote } = build();
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } },
      context({ grants: [] }),
    );
    expect(record.result.ok).toBe(false);
    expect(record.result.error?.kind).toBe("unauthorized");
    expect(remote.requests).toHaveLength(0);      // the call never reached the service
  });

  it("reports an unknown tool instead of throwing", async () => {
    const { registry } = build();
    const record = await registry.execute({ name: "shell.exec", args: {} }, context());
    expect(record.result.ok).toBe(false);
    expect(record.result.error?.kind).toBe("not_found");
  });

  it("records duration and arguments for the trace (Part II §105)", async () => {
    const { registry } = build();
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    expect(record.tool).toBe("shipping.container.lookup");
    expect(record.args["containerNo"]).toBe("MSCU1234567");
    expect(record.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("lists descriptors with their permissions for the model prompt", () => {
    const { registry } = build();
    const lookup = registry.list().find((d) => d.id === "shipping.container.lookup");
    expect(lookup?.permissions).toEqual(["shipping:read"]);
    expect(lookup?.timeoutMs).toBeGreaterThan(0);
  });
});

describe("business data tool (Playbook P-2)", () => {
  it("rejects a malformed identifier before calling the service", async () => {
    const { registry, remote } = build();
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "not-a-container" } }, context(),
    );
    expect(record.result.ok).toBe(false);
    expect(remote.requests).toHaveLength(0);
  });

  it("attaches live provenance to a successful lookup (I-6)", async () => {
    const { registry } = build();
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    expect(record.result.ok).toBe(true);
    expect(record.result.provenance.freshness).toBe("live");
    expect(record.result.provenance.sourceId).toBe("shipping-service");
    // What a person calls the source, shown on the answer's provenance chip.
    expect(record.result.provenance.title).toBe("Shipping system");
  });

  it("caches the result for offline use (Part II §127)", async () => {
    const { registry, cache } = build();
    await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    expect(await cache.get(context().tenantId, "container:MSCU1234567")).toBeDefined();
  });

  it("serves the cache while offline and marks the answer degraded (I-13)", async () => {
    const { registry } = build();
    await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    const offline = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } },
      context({ offline: true }),
    );
    expect(offline.result.ok).toBe(true);
    expect(offline.result.degraded).toBe(true);
    expect(offline.result.provenance.freshness).not.toBe("live");
  });

  it("fails honestly when offline with nothing cached (I-6)", async () => {
    const { registry } = build();
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "TGHU7654321" } },
      context({ offline: true }),
    );
    expect(record.result.ok).toBe(false);
    expect(record.result.degraded).toBe(true);
    // Said to a person: the system by name, never the cache's key.
    expect(record.result.error?.message)
      .toBe("there is no connection to the shipping system, and this has not been read on this device before");
  });

  it("does not serve a cached container status while online (Part II §41: max_age 0)", async () => {
    const { registry, remote } = build();
    await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    expect(remote.requests).toHaveLength(2);     // status is never answered from cache while online
  });

  it("falls back to cache when the service fails (I-9)", async () => {
    const { registry, remote } = build();
    await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    remote.failWith = AppError.of("unavailable", "gateway down");
    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } }, context(),
    );
    expect(record.result.ok).toBe(true);
    expect(record.result.degraded).toBe(true);
  });

  it("bounds a hanging service call (I-9)", async () => {
    const remote = new TestRemoteAgentStore();
    remote.fetchBusinessData = () => new Promise(() => {});   // never settles
    const registry = new DefaultToolRegistry(nullLogger);
    registry.register(new BusinessDataTool({
      id: "slow.tool", name: "Slow", description: "", service: "slow", operation: "op",
      permissions: [], input: z.object({}), maxAgeMs: 0, timeoutMs: 40,
      cacheKey: () => "slow",
    }, { remote }));

    const record = await registry.execute({ name: "slow.tool", args: {} }, context());
    expect(record.result.ok).toBe(false);
    expect(record.result.error?.kind).toBe("timeout");
  });
});

describe("schema projection", () => {
  it("describes required and optional fields for the model", () => {
    const schema = toJsonSchema(z.object({
      containerNo: z.string().describe("ISO 6346"),
      limit: z.number().optional(),
    }));
    expect(schema["type"]).toBe("object");
    expect(schema["required"]).toEqual(["containerNo"]);
  });
});

describe("result contract", () => {
  it("wraps service failures as typed results, never thrown strings (§0.7)", async () => {
    const remote = new TestRemoteAgentStore();
    remote.fetchBusinessData = async () => err(AppError.of("not_found", "no such container"));
    const registry = new DefaultToolRegistry(nullLogger);
    for (const tool of createShippingTools({ remote })) registry.register(tool);

    const record = await registry.execute(
      { name: "shipping.container.lookup", args: { containerNo: "ZZZU0000000" } }, context(),
    );
    expect(record.result.ok).toBe(false);
    expect(record.result.error?.kind).toBe("not_found");
  });

  it("passes a successful result straight through", async () => {
    const remote = new TestRemoteAgentStore();
    remote.fetchBusinessData = async () => ok({
      source: "s", retrievedAt: "2026-08-12T08:00:00.000Z", authority: "live_service",
      data: { bookingNo: "BKG12345", status: "CONFIRMED" },
    });
    const registry = new DefaultToolRegistry(nullLogger);
    for (const tool of createShippingTools({ remote })) registry.register(tool);

    const record = await registry.execute(
      { name: "shipping.booking.lookup", args: { bookingNo: "BKG12345" } }, context(),
    );
    expect(record.result.ok).toBe(true);
    expect((record.result.data as { status: string }).status).toBe("CONFIRMED");
  });
});
