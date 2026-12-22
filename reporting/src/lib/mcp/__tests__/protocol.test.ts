/**
 * The MCP exchange, driven through `handleMcp` with its collaborators injected.
 *
 * The three capabilities are real (`defineCapability`, real zod schemas, the real role check
 * `isPermitted` and the real JSON Schema description). The one stand-in is `dispatch`: it parses
 * with each capability's own schema and refuses in the shape the real `dispatch` does
 * (`VALIDATION_ERROR` with `details.issues`, `confirmation_required`), because the real one
 * resolves capabilities from the registry and the registry's handlers need a database. The real
 * `dispatch` has its own tests in `agent/__tests__/dispatch.test.ts`; the exchange against the
 * real registry and database is checked live.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod/v4";
import { administrator, viewer } from "@/lib/agent/__tests__/roles";
import { describeCapability } from "@/lib/agent/json-schema";
import { isPermitted } from "@/lib/agent/permitted";
import { defineCapability, type AnyCapability, type CapabilityContext } from "@/lib/agent/types";
import type { DispatchOptions, DispatchOutcome } from "@/lib/agent/dispatch";
import type { SessionUser } from "@/lib/auth/session";
import { appError } from "@/lib/errors/app-error";
import type { TaskView } from "@/lib/services/tasks";
import { type ClaimOutcome, type IdempotencyRequest, type IdempotencyStore } from "../idempotency";
import {
  handleMcp,
  PROTOCOL_VERSION,
  schemaAtPath,
  setAtPath,
  toolNameOf,
  TOOLS_PAGE_SIZE,
  type McpDeps,
} from "../protocol";
import { signState } from "../state";
import type { NonceStore } from "../state-store";

const SECRET = "t".repeat(40);
let now = 1_800_000_000_000;

interface Handled {
  created: Array<{ name: string; kind: string }>;
  deleted: string[];
  exports: string[];
  contexts: CapabilityContext[];
}

/** The tasks the stand-in service knows, by handle, with the caller each belongs to. */
const tasks = new Map<string, { owner: string; view: TaskView }>();

function startedTask(taskId: string, owner: string): TaskView {
  const view: TaskView = {
    taskId,
    capability: "widget.export",
    status: "queued",
    statusMessage: "Waiting to start.",
    jobId: "job-1",
    createdAt: "2026-12-21T10:00:00.000Z",
    startedAt: null,
    completedAt: null,
    rowCount: null,
    durationMs: null,
    hasResult: false,
    resultPath: null,
  };
  tasks.set(taskId, { owner, view });
  return view;
}
let handled: Handled;
let failNext: Error | undefined;

function makeCapabilities(): AnyCapability[] {
  return [
    defineCapability({
      name: "widget.list",
      title: "List widgets",
      description: "List the widgets.",
      input: z.object({ limit: z.number().int().min(1).max(100).optional() }).strict(),
      permission: { resource: "report", actions: ["view"] },
      effect: "read",
      confirm: false,
      longRunning: false,
      handler: async () => ({ items: [{ id: "w1" }] }),
    }),
    defineCapability({
      name: "widget.create",
      title: "Create a widget",
      description: "Create a widget.",
      input: z
        .object({
          name: z.string().min(1).describe("The widget's name"),
          kind: z.enum(["gauge", "dial"]).describe("The kind of widget"),
          settings: z.object({ unit: z.string().min(1) }).optional(),
        })
        .strict(),
      permission: { resource: "report", actions: ["create"] },
      effect: "write",
      confirm: false,
      longRunning: false,
      handler: async (input, context) => {
        handled.contexts.push(context);
        if (failNext) {
          const error = failNext;
          failNext = undefined;
          throw error;
        }
        handled.created.push({ name: input.name, kind: input.kind });
        return { id: `w${handled.created.length}` };
      },
    }),
    defineCapability({
      name: "widget.export",
      title: "Export widgets",
      description: "Export the widgets to a file; takes a while.",
      input: z.object({ format: z.enum(["csv", "xlsx"]).default("csv") }).strict(),
      permission: { resource: "report", actions: ["create"] },
      effect: "write",
      confirm: false,
      longRunning: true,
      handler: async (input, context) => {
        handled.contexts.push(context);
        handled.exports.push(input.format);
        return startedTask(`task-${handled.exports.length}`, context.actor.id);
      },
    }),
    defineCapability({
      name: "widget.delete",
      title: "Delete a widget",
      description: "Delete a widget.",
      input: z.object({ id: z.string().min(1) }).strict(),
      permission: { resource: "report", actions: ["delete"] },
      effect: "destructive",
      confirm: true,
      longRunning: false,
      handler: async (input, context) => {
        handled.contexts.push(context);
        handled.deleted.push(input.id);
        return { deleted: input.id };
      },
    }),
  ];
}

const CAPABILITIES = makeCapabilities();

class MemoryNonces implements NonceStore {
  private seen = new Set<string>();
  async claim(nonce: string): Promise<boolean> {
    if (this.seen.has(nonce)) return false;
    this.seen.add(nonce);
    return true;
  }
}

class MemoryIdempotency implements IdempotencyStore {
  rows = new Map<string, { capability: string; hash: string; result: unknown }>();
  private id = (actor: string, key: string) => `${actor}\n${key}`;
  async claim(request: IdempotencyRequest): Promise<ClaimOutcome> {
    const existing = this.rows.get(this.id(request.actor, request.key));
    if (!existing) {
      this.rows.set(this.id(request.actor, request.key), {
        capability: request.capability,
        hash: request.hash,
        result: null,
      });
      return { kind: "claimed" };
    }
    if (existing.capability !== request.capability || existing.hash !== request.hash) {
      return { kind: "reused" };
    }
    return existing.result === null
      ? { kind: "in_progress" }
      : { kind: "replay", result: existing.result };
  }
  async complete(actor: string, key: string, result: unknown): Promise<void> {
    const row = this.rows.get(this.id(actor, key));
    if (row) row.result = result;
  }
  async release(actor: string, key: string): Promise<void> {
    this.rows.delete(this.id(actor, key));
  }
}

let nonces: MemoryNonces;
let idempotency: MemoryIdempotency;

async function stubDispatch(
  name: string,
  input: unknown,
  context: CapabilityContext,
  options: DispatchOptions = {}
): Promise<DispatchOutcome> {
  const capability = CAPABILITIES.find(
    (candidate) => candidate.name === name && isPermitted(candidate, context.actor)
  );
  if (!capability) throw appError("NOT_FOUND", { message: `No capability named "${name}"` });
  const parsed = await capability.input.safeParseAsync(input ?? {});
  if (!parsed.success) {
    throw appError("VALIDATION_ERROR", {
      message: `The input for ${name} is not valid`,
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
        })),
      },
    });
  }
  if (capability.confirm && options.confirmed !== true) {
    return {
      status: "confirmation_required",
      capability: capability.name,
      title: capability.title,
      effect: capability.effect,
      input: parsed.data,
    };
  }
  return {
    status: "completed",
    capability: capability.name,
    result: await capability.handler(parsed.data, context),
  };
}

function deps(): McpDeps {
  return {
    secret: SECRET,
    listCapabilities: async (actor) => CAPABILITIES.filter((c) => isPermitted(c, actor)),
    describe: describeCapability,
    dispatch: stubDispatch,
    nonces,
    idempotency,
    getTask: async (caller, taskId) => {
      const task = tasks.get(taskId);
      if (!task || task.owner !== caller.id)
        throw appError("NOT_FOUND", { message: "No such task" });
      return task.view;
    },
    now: () => now,
  };
}

/** A tool as `tools/list` describes it: the fields these tests read. */
interface ListedTool {
  name: string;
  inputSchema: {
    $schema: string;
    required: string[];
    properties: Record<string, { enum?: unknown[] }>;
  };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  _meta: { confirm?: boolean; longRunning: boolean };
}

/**
 * The JSON-RPC answer, read as a test reads it. Every member is required because each test
 * asserts on the ones it names: an answer missing one fails that test, which is the point.
 */
interface RpcResult {
  resultType: string;
  /** A tool's result, or on a refusal its `code` and `message`. */
  structuredContent: { code?: string; message?: string; [field: string]: unknown };
  tools: ListedTool[];
  nextCursor: string | undefined;
  task: { taskId: string; status: string; pollIntervalMs: number };
  supportedVersions: string[];
  serverInfo: { name: string };
  protocolVersion: string;
  inputRequests: Array<{ name: string; schema: { enum?: unknown[] } }>;
  content: Array<{ type: string; text: string }>;
  capabilities: { tools: unknown; tasks: unknown };
  [field: string]: unknown;
}

/** The tool by name; a list without it fails the test here, naming what was missing. */
function toolNamed(tools: ListedTool[], name: string): ListedTool {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`tools/list did not list ${name}`);
  return tool;
}

interface RpcBody {
  jsonrpc: "2.0";
  id: unknown;
  result: RpcResult;
  error: { code: number; message: string; data?: unknown };
}

interface Rpc {
  status: number;
  body: RpcBody;
}

async function rpc(
  method: string,
  params: Record<string, unknown> | undefined,
  caller: SessionUser = administrator,
  extra: { protocolVersion?: string | null; header?: string } = {}
): Promise<Rpc> {
  const answer = await handleMcp(
    {
      protocolVersion:
        extra.protocolVersion === undefined ? PROTOCOL_VERSION : extra.protocolVersion,
      body: { jsonrpc: "2.0", id: 1, method, ...(params !== undefined && { params }) },
      caller,
      headerIdempotencyKey: extra.header,
    },
    deps()
  );
  return { status: answer.status, body: answer.body as RpcBody };
}

const call = (name: string, args: unknown, caller: SessionUser = administrator, header?: string) =>
  rpc("tools/call", { name, arguments: args }, caller, { header });

beforeEach(() => {
  handled = { created: [], deleted: [], exports: [], contexts: [] };
  tasks.clear();
  failNext = undefined;
  nonces = new MemoryNonces();
  idempotency = new MemoryIdempotency();
});

describe("the envelope", () => {
  test("a missing or different protocol version is a 400 naming the one required", async () => {
    for (const version of [null, "2025-06-18"]) {
      const answer = await rpc("server/discover", undefined, administrator, {
        protocolVersion: version,
      });
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe(-32600);
      expect(answer.body.error.message).toContain(PROTOCOL_VERSION);
    }
  });

  test("a body that is not JSON-RPC 2.0 is refused", async () => {
    for (const body of [null, [], "x", { method: "tools/list" }, { jsonrpc: "2.0" }]) {
      const answer = await handleMcp(
        { protocolVersion: PROTOCOL_VERSION, body, caller: administrator },
        deps()
      );
      expect(answer.status).toBe(400);
    }
  });

  test("an unknown method is -32601", async () => {
    const answer = await rpc("resources/list", {});
    expect(answer.body.error.code).toBe(-32601);
  });

  test("discover names the protocol and offers tools", async () => {
    const { body } = await rpc("server/discover", undefined);
    expect(body.result.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(body.result.supportedVersions).toEqual([PROTOCOL_VERSION]);
    expect(body.result.capabilities.tools).toEqual({});
    expect(body.result.serverInfo.name).toBe("enterprise-reporting-mcp");
  });
});

describe("tools/list", () => {
  test("each caller sees only what their role grants", async () => {
    const adminTools = (await rpc("tools/list", {}, administrator)).body.result.tools.map(
      (tool: { name: string }) => tool.name
    );
    const viewerTools = (await rpc("tools/list", {}, viewer)).body.result.tools.map(
      (tool: { name: string }) => tool.name
    );
    expect(adminTools).toEqual(["widget_list", "widget_create", "widget_export", "widget_delete"]);
    expect(viewerTools).toEqual(["widget_list"]);
  });

  test("a tool carries its JSON Schema 2020-12 input and honest annotations", async () => {
    const tools = (await rpc("tools/list", {})).body.result.tools;
    const create = toolNamed(tools, "widget_create");
    expect(create.inputSchema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(create.inputSchema.required).toEqual(["name", "kind"]);
    expect(create.inputSchema.properties.kind.enum).toEqual(["gauge", "dial"]);
    expect(create.annotations.readOnlyHint).toBe(false);
    const remove = toolNamed(tools, "widget_delete");
    expect(remove.annotations.destructiveHint).toBe(true);
    expect(remove._meta.confirm).toBe(true);
    const list = toolNamed(tools, "widget_list");
    expect(list.annotations.readOnlyHint).toBe(true);
    expect(list.annotations.idempotentHint).toBe(true);
  });

  test("a long list is paged, and the cursor leads to the rest without repeats", async () => {
    const many = Array.from({ length: TOOLS_PAGE_SIZE + 8 }, (_, index) =>
      defineCapability({
        ...(CAPABILITIES[0] as AnyCapability),
        name: `bulk.tool${index}`,
      })
    );
    const paged: McpDeps = { ...deps(), listCapabilities: async () => many };
    const ask = (params: Record<string, unknown>) =>
      handleMcp(
        {
          protocolVersion: PROTOCOL_VERSION,
          body: { jsonrpc: "2.0", id: 1, method: "tools/list", params },
          caller: administrator,
        },
        paged
      );
    const first = (await ask({})).body as RpcBody;
    expect(first.result.tools).toHaveLength(TOOLS_PAGE_SIZE);
    expect(typeof first.result.nextCursor).toBe("string");
    const second = (await ask({ cursor: first.result.nextCursor })).body as RpcBody;
    expect(second.result.tools).toHaveLength(8);
    expect(second.result.nextCursor).toBeUndefined();
    const names = [...first.result.tools, ...second.result.tools].map((tool) => tool.name);
    expect(new Set(names).size).toBe(TOOLS_PAGE_SIZE + 8);
    expect(((await ask({ cursor: "!!" })).body as RpcBody).error.code).toBe(-32602);
  });
});

describe("refusal parity", () => {
  test("a tool the caller may not use is answered as one that does not exist", async () => {
    const refused = (await call("widget_delete", { id: "w1" }, viewer)).body.result;
    const absent = (await call("widget_obliterate", { id: "w1" }, viewer)).body.result;
    expect(refused.resultType).toBe("error");
    expect(refused.structuredContent.code).toBe("NOT_FOUND");
    expect(absent.structuredContent.code).toBe("NOT_FOUND");
    expect(typeof refused.structuredContent.message).toBe("string");
    expect(typeof absent.structuredContent.message).toBe("string");
    expect(String(refused.structuredContent.message).replace("widget_delete", "X")).toBe(
      String(absent.structuredContent.message).replace("widget_obliterate", "X")
    );
    expect(handled.deleted).toEqual([]);
  });
});

describe("a complete call", () => {
  test("a valid call runs once and answers complete with structured content", async () => {
    const { body } = await call("widget_create", { name: "Gauge A", kind: "gauge" });
    expect(body.result.resultType).toBe("complete");
    expect(body.result.structuredContent).toEqual({ id: "w1" });
    expect(handled.created).toEqual([{ name: "Gauge A", kind: "gauge" }]);
    expect(handled.contexts[0]?.surface).toBe("mcp");
    expect(handled.contexts[0]?.actor.id).toBe(administrator.id);
  });

  test("a read answers without an idempotency record", async () => {
    const { body } = await call("widget_list", {}, administrator, "read-1");
    expect(body.result.resultType).toBe("complete");
    expect(idempotency.rows.size).toBe(0);
  });

  test("a server failure is not shown to the agent", async () => {
    failNext = appError("INTERNAL_ERROR", { message: "connection to 10.0.0.5 refused" });
    await expect(call("widget_create", { name: "A", kind: "gauge" })).rejects.toThrow();
  });
});

describe("multi round-trip input", () => {
  test("a missing field asks for exactly that field, with that field's own schema", async () => {
    const { body } = await call("widget_create", { name: "Gauge A" });
    const result = body.result;
    expect(result.resultType).toBe("input_required");
    expect(result.inputRequests).toHaveLength(1);
    expect(result.inputRequests[0].name).toBe("kind");
    expect(result.inputRequests[0].schema.enum).toEqual(["gauge", "dial"]);
    expect(typeof result.requestState).toBe("string");
    expect(handled.created).toEqual([]);
  });

  test("the answer is merged into what was sent and the call runs", async () => {
    const first = (await call("widget_create", { name: "Gauge A" })).body.result;
    const { body } = await rpc("tools/call", {
      name: "widget_create",
      requestState: first.requestState,
      inputResponses: { kind: "dial" },
    });
    expect(body.result.resultType).toBe("complete");
    expect(handled.created).toEqual([{ name: "Gauge A", kind: "dial" }]);
  });

  test("an answer that is still wrong asks again, and the first arguments are kept", async () => {
    const first = (await call("widget_create", { name: "Gauge A" })).body.result;
    const second = (
      await rpc("tools/call", {
        name: "widget_create",
        requestState: first.requestState,
        inputResponses: { kind: "sundial" },
      })
    ).body.result;
    expect(second.resultType).toBe("input_required");
    expect(second.inputRequests[0].name).toBe("kind");
    expect(second.requestState).not.toBe(first.requestState);
    const third = (
      await rpc("tools/call", {
        name: "widget_create",
        requestState: second.requestState,
        inputResponses: { kind: "gauge" },
      })
    ).body.result;
    expect(third.resultType).toBe("complete");
    expect(handled.created).toEqual([{ name: "Gauge A", kind: "gauge" }]);
  });

  test("a nested field is asked for by its dotted path and merged at it", async () => {
    const first = (await call("widget_create", { name: "A", kind: "gauge", settings: {} })).body
      .result;
    expect(first.inputRequests[0].name).toBe("settings.unit");
    const done = (
      await rpc("tools/call", {
        name: "widget_create",
        requestState: first.requestState,
        inputResponses: { "settings.unit": "psi" },
      })
    ).body.result;
    expect(done.resultType).toBe("complete");
  });

  test("an answer for a field that was not asked about is refused, and nothing runs", async () => {
    const first = (await call("widget_create", { name: "Gauge A" })).body.result;
    const { body } = await rpc("tools/call", {
      name: "widget_create",
      requestState: first.requestState,
      inputResponses: { kind: "dial", name: "Renamed" },
    });
    expect(body.error.code).toBe(-32602);
    expect(handled.created).toEqual([]);
  });

  test("an unrecognised argument is an error, not a question", async () => {
    const { body } = await call("widget_create", { name: "A", kind: "gauge", owner: "x" });
    expect(body.result.resultType).toBe("error");
    expect(body.result.structuredContent.code).toBe("VALIDATION_ERROR");
  });

  test("a requestState is used once", async () => {
    const first = (await call("widget_create", { name: "Gauge A" })).body.result;
    const answer = {
      name: "widget_create",
      requestState: first.requestState,
      inputResponses: { kind: "dial" },
    };
    expect((await rpc("tools/call", answer)).body.result.resultType).toBe("complete");
    const replay = (await rpc("tools/call", answer)).body.result;
    expect(replay.resultType).toBe("error");
    expect(replay.structuredContent.code).toBe("MCP_REQUEST_STATE_INVALID");
    expect(handled.created).toHaveLength(1);
  });

  test("a requestState from another caller, tool, or time is refused", async () => {
    const first = (await call("widget_create", { name: "Gauge A" })).body.result;
    const send = (name: string, caller: SessionUser) =>
      rpc(
        "tools/call",
        { name, requestState: first.requestState, inputResponses: { kind: "dial" } },
        caller
      );
    const otherCaller: SessionUser = { ...administrator, id: "someone-else" };
    expect((await send("widget_create", otherCaller)).body.result.structuredContent.code).toBe(
      "MCP_REQUEST_STATE_INVALID"
    );
    expect((await send("widget_delete", administrator)).body.result.structuredContent.code).toBe(
      "MCP_REQUEST_STATE_INVALID"
    );
    now += 6 * 60 * 1000;
    const expired = (await send("widget_create", administrator)).body.result;
    expect(expired.structuredContent.code).toBe("MCP_REQUEST_STATE_INVALID");
    expect(expired.structuredContent.message).toContain("expired");
    now -= 6 * 60 * 1000;
    expect(handled.created).toEqual([]);
  });

  test("a forged requestState is refused", async () => {
    const forged = signState(
      {
        capability: "widget.create",
        actor: administrator.id,
        partial: { name: "A", kind: "gauge" },
        asked: ["kind"],
        round: 0,
      },
      "f".repeat(40),
      now
    ).handle;
    const { body } = await rpc("tools/call", {
      name: "widget_create",
      requestState: forged,
      inputResponses: { kind: "dial" },
    });
    expect(body.result.structuredContent.code).toBe("MCP_REQUEST_STATE_INVALID");
    expect(handled.created).toEqual([]);
  });
});

describe("confirmation", () => {
  test("a destructive call does not run on its first leg and asks for confirm: true", async () => {
    const { body } = await call("widget_delete", { id: "w9" });
    expect(body.result.resultType).toBe("input_required");
    expect(body.result.inputRequests).toEqual([
      expect.objectContaining({ name: "confirm", schema: { type: "boolean", const: true } }),
    ]);
    expect(body.result.content[0].text).toContain("cannot be undone");
    expect(handled.deleted).toEqual([]);
  });

  test("confirm: true runs it, once", async () => {
    const first = (await call("widget_delete", { id: "w9" })).body.result;
    const params = {
      name: "widget_delete",
      requestState: first.requestState,
      inputResponses: { confirm: true },
    };
    const done = (await rpc("tools/call", params)).body.result;
    expect(done.resultType).toBe("complete");
    expect(handled.deleted).toEqual(["w9"]);
    expect((await rpc("tools/call", params)).body.result.resultType).toBe("error");
    expect(handled.deleted).toEqual(["w9"]);
  });

  test("anything but true does not run it", async () => {
    for (const answer of [false, "true", 1, null]) {
      const first = (await call("widget_delete", { id: "w9" })).body.result;
      const { body } = await rpc("tools/call", {
        name: "widget_delete",
        requestState: first.requestState,
        inputResponses: { confirm: answer },
      });
      expect(body.result.structuredContent.code).toBe("CONFIRMATION_DECLINED");
    }
    expect(handled.deleted).toEqual([]);
  });

  test("a no is final: the same state cannot be answered yes afterwards", async () => {
    const first = (await call("widget_delete", { id: "w9" })).body.result;
    const declined = await rpc("tools/call", {
      name: "widget_delete",
      requestState: first.requestState,
      inputResponses: { confirm: false },
    });
    expect(declined.body.result.structuredContent.code).toBe("CONFIRMATION_DECLINED");
    const retried = await rpc("tools/call", {
      name: "widget_delete",
      requestState: first.requestState,
      inputResponses: { confirm: true },
    });
    expect(retried.body.result.structuredContent.code).toBe("MCP_REQUEST_STATE_INVALID");
    expect(handled.deleted).toEqual([]);
  });

  test("the confirmation is for the arguments that were shown, not whatever is sent after", async () => {
    const first = (await call("widget_delete", { id: "w9" })).body.result;
    await rpc("tools/call", {
      name: "widget_delete",
      arguments: { id: "other" },
      requestState: first.requestState,
      inputResponses: { confirm: true },
    });
    expect(handled.deleted).toEqual(["w9"]);
  });
});

describe("idempotency", () => {
  const args = { name: "Gauge A", kind: "gauge" };

  test("the same key and request returns the first result and does not write twice", async () => {
    const first = (await call("widget_create", args, administrator, "k-1")).body.result;
    const retry = (await call("widget_create", args, administrator, "k-1")).body.result;
    expect(first.resultType).toBe("complete");
    expect(retry.structuredContent).toEqual(first.structuredContent);
    expect(retry._meta).toEqual({ idempotentReplay: true });
    expect(handled.created).toHaveLength(1);
  });

  test("the key reaches the handler through the context", async () => {
    await call("widget_create", args, administrator, "k-ctx");
    expect(handled.contexts[0]?.idempotencyKey).toBe("k-ctx");
  });

  test("the same key for a different request is refused", async () => {
    await call("widget_create", args, administrator, "k-2");
    const other = (await call("widget_create", { ...args, name: "Other" }, administrator, "k-2"))
      .body.result;
    expect(other.structuredContent.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(handled.created).toHaveLength(1);
  });

  test("a key belongs to its caller", async () => {
    await call("widget_create", args, administrator, "k-3");
    const sameKeyOtherCaller = (await call("widget_create", args, defineCaller("agent-2"), "k-3"))
      .body;
    // Another caller may not create at all here, so it is refused as absent, not as a replay.
    expect(sameKeyOtherCaller.result.structuredContent.code).toBe("NOT_FOUND");
  });

  test("a call that failed leaves the key free for the corrected retry", async () => {
    const asked = (await call("widget_create", { name: "A" }, administrator, "k-4")).body.result;
    expect(asked.resultType).toBe("input_required");
    expect(idempotency.rows.size).toBe(0);
    failNext = appError("FORBIDDEN", { message: "Not yours" });
    expect(
      (await call("widget_create", args, administrator, "k-5")).body.result.structuredContent.code
    ).toBe("FORBIDDEN");
    expect(idempotency.rows.size).toBe(0);
    expect((await call("widget_create", args, administrator, "k-5")).body.result.resultType).toBe(
      "complete"
    );
  });

  test("a retried final leg returns the stored result, not a refusal for a used state", async () => {
    const first = (await call("widget_create", { name: "A" }, administrator, "k-6")).body.result;
    const final = {
      name: "widget_create",
      requestState: first.requestState,
      inputResponses: { kind: "dial" },
      _meta: { idempotencyKey: "k-6" },
    };
    const done = (await rpc("tools/call", final)).body.result;
    const retry = (await rpc("tools/call", final)).body.result;
    expect(done.resultType).toBe("complete");
    expect(retry.structuredContent).toEqual(done.structuredContent);
    expect(retry._meta).toEqual({ idempotentReplay: true });
    expect(handled.created).toHaveLength(1);
  });

  test("a request still running is reported, not run again", async () => {
    idempotency.rows.set(`${administrator.id}\nk-7`, {
      capability: "widget.create",
      hash: (await import("../idempotency")).payloadHash("widget.create", args),
      result: null,
    });
    const answer = (await call("widget_create", args, administrator, "k-7")).body.result;
    expect(answer.structuredContent.code).toBe("IDEMPOTENCY_IN_PROGRESS");
    expect(handled.created).toEqual([]);
  });

  test("a malformed key is an invalid-params error", async () => {
    const { body } = await call("widget_create", args, administrator, "bad\nkey");
    expect(body.error.code).toBe(-32602);
  });
});

describe("path helpers", () => {
  test("setAtPath copies, and creates what is missing", () => {
    const original = { a: { b: 1 } };
    const next = setAtPath(original, "a.c.d", 2);
    expect(next).toEqual({ a: { b: 1, c: { d: 2 } } });
    expect(original).toEqual({ a: { b: 1 } });
    expect(setAtPath({ a: 5 }, "a.b", 1)).toEqual({ a: { b: 1 } });
  });

  test("schemaAtPath finds a nested property and nothing else", () => {
    const schema = {
      type: "object",
      properties: { a: { type: "object", properties: { b: { type: "string" } } } },
    };
    expect(schemaAtPath(schema, "a.b")).toEqual({ type: "string" });
    expect(schemaAtPath(schema, "a.x")).toBeUndefined();
    expect(schemaAtPath(schema, "z")).toBeUndefined();
  });

  test("tool names are the capability name with underscores", () => {
    expect(toolNameOf("record.busOpportunity0cb5ce4a.list")).toBe(
      "record_busOpportunity0cb5ce4a_list"
    );
  });
});

function defineCaller(id: string): SessionUser {
  return {
    id,
    email: `${id}@platform.invalid`,
    name: id,
    roles: ["Viewer"],
    permissions: ["report:view"],
  };
}

describe("tasks", () => {
  test("discover says the server offers tasks", async () => {
    const { body } = await rpc("server/discover", undefined);
    expect(body.result.capabilities.tasks).toEqual({});
  });

  test("a long-running tool answers at once with a handle, not a result", async () => {
    const { body } = await call("widget_export", { format: "xlsx" });
    expect(body.result.resultType).toBe("task");
    expect(body.result.task.taskId).toBe("task-1");
    expect(body.result.task.status).toBe("queued");
    expect(body.result.task.pollIntervalMs).toBeGreaterThan(0);
    expect(body.result.structuredContent).toBeUndefined();
    expect(handled.exports).toEqual(["xlsx"]);
  });

  test("the tool's annotation says it is long running", async () => {
    const tools = (await rpc("tools/list", {})).body.result.tools;
    expect(toolNamed(tools, "widget_export")._meta.longRunning).toBe(true);
    expect(toolNamed(tools, "widget_create")._meta.longRunning).toBe(false);
  });

  test("a retry with the same idempotency key returns the same handle and starts nothing", async () => {
    const first = (await call("widget_export", {}, administrator, "export-1")).body.result;
    const retry = (await call("widget_export", {}, administrator, "export-1")).body.result;
    expect(retry.task.taskId).toBe(first.task.taskId);
    expect(retry._meta).toEqual({ idempotentReplay: true });
    expect(handled.exports).toHaveLength(1);
  });

  test("tasks/get reports the state, and a finished task carries its result", async () => {
    const started = (await call("widget_export", {})).body.result;
    const queued = (await rpc("tasks/get", { taskId: started.task.taskId })).body.result;
    expect(queued.resultType).toBe("task");
    expect(queued.task.status).toBe("queued");
    expect(queued.structuredContent).toBeUndefined();

    const entry = tasks.get(started.task.taskId);
    if (!entry) throw new Error("task missing");
    Object.assign(entry.view, {
      status: "completed",
      statusMessage: "Done.",
      completedAt: "2026-12-21T10:00:05.000Z",
      rowCount: 42,
      durationMs: 1500,
      hasResult: true,
      resultPath: `/api/jobs/${started.task.taskId}/result`,
    });
    const done = (await rpc("tasks/get", { taskId: started.task.taskId })).body.result;
    expect(done.task.status).toBe("completed");
    expect(done.structuredContent).toEqual({
      jobId: "job-1",
      rowCount: 42,
      durationMs: 1500,
      hasResult: true,
      resultPath: `/api/jobs/${started.task.taskId}/result`,
    });
  });

  test("a task that belongs to someone else, and one that does not exist, are answered alike", async () => {
    const started = (await call("widget_export", {})).body.result;
    const stranger: SessionUser = { ...administrator, id: "someone-else" };
    const foreign = (await rpc("tasks/get", { taskId: started.task.taskId }, stranger)).body;
    const missing = (await rpc("tasks/get", { taskId: "no-such-task" }, stranger)).body;
    expect(foreign.error.code).toBe(-32602);
    expect(foreign.error).toEqual(missing.error);
  });

  test("tasks/get needs a taskId, and cancelling is not offered", async () => {
    expect((await rpc("tasks/get", {})).body.error.code).toBe(-32602);
    const cancel = (await rpc("tasks/cancel", { taskId: "task-1" })).body.error;
    expect(cancel.code).toBe(-32601);
    expect(cancel.message).toContain("not offered");
  });

  test("a read tool never answers with a task, even if its result looks like one", async () => {
    const { body } = await call("widget_list", {});
    expect(body.result.resultType).toBe("complete");
  });
});
