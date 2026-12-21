/**
 * The MCP 2026-07-28 server: `server/discover`, `tools/list` and `tools/call`, with the multi
 * round-trip (MRTR) exchange a call needs when it cannot run yet.
 *
 * The envelope is the one the generated application's `/api/mcp` speaks, so a client written for
 * one product works against the other. What this server adds is what that one lacks:
 *
 *   - **Every call goes through `dispatch`**, which holds the role, ownership and query-access
 *     checks. `tools/list` shows only what the caller may use, and a name the caller is refused
 *     is answered as one that does not exist.
 *   - **The round trip completes.** A call that fails validation answers `input_required` with
 *     one request per field, each carrying that field's own JSON Schema; the retry sends
 *     `inputResponses`, which are merged into what was asked before and validated again from
 *     the top. An answer for a field that was not asked about is refused.
 *   - **A write that asks for confirmation does not run on the first leg.** It answers
 *     `input_required` with a `confirm` request; only `confirm: true` on the second leg runs it.
 *   - **A write can carry an idempotency key**, so a retry after a timeout returns the first
 *     result instead of making a second report.
 *
 * Everything outside this file is injected (`McpDeps`), so the exchange is tested without a
 * database, and `routes/api/mcp.ts` is the one place that wires the real ones.
 */

import type { SessionUser } from "@/lib/auth/session";
import type { DispatchOptions, DispatchOutcome, InputIssue } from "@/lib/agent/dispatch";
import type { CapabilityDescription, JsonSchema } from "@/lib/agent/json-schema";
import type { AnyCapability, CapabilityContext } from "@/lib/agent/types";
import { classify, ServerFunctionError } from "@/lib/errors/app-error";
import { POLL_INTERVAL_MS, type TaskView } from "@/lib/services/tasks";
import {
  isValidIdempotencyKey,
  payloadHash,
  type IdempotencyStore,
} from "./idempotency";
import {
  signState,
  STATE_REFUSAL_TEXT,
  verifyState,
  type McpState,
} from "./state";
import type { NonceStore } from "./state-store";

export const PROTOCOL_VERSION = "2026-07-28";
export const SERVER_NAME = "enterprise-reporting-mcp";
export const SERVER_VERSION = "1.0.0";
/** Tools per `tools/list` page. A role with every entity has hundreds. */
export const TOOLS_PAGE_SIZE = 50;

const INSTRUCTIONS =
  "Reports, charts, dashboards, saved queries, jobs and the records of the connected data " +
  "sources, as tools. Tools are listed for your own permissions only. Refer to things by the " +
  "ids that list and search tools return. A call that is missing or has wrong fields answers " +
  "input_required with one request per field; answer them in inputResponses with the " +
  "requestState. A tool that changes or deletes data asks you to confirm first.";

export interface McpDeps {
  secret: string;
  listCapabilities(actor: SessionUser): Promise<AnyCapability[]>;
  describe(capability: AnyCapability, actor: SessionUser): Promise<CapabilityDescription>;
  dispatch(
    name: string,
    input: unknown,
    context: CapabilityContext,
    options?: DispatchOptions
  ): Promise<DispatchOutcome>;
  nonces: NonceStore;
  idempotency: IdempotencyStore;
  /** A task by its handle, for the caller who started it. Throws `NOT_FOUND` for any other. */
  getTask(caller: SessionUser, taskId: string): Promise<TaskView>;
  now(): number;
}

export interface McpRequest {
  /** The `MCP-Protocol-Version` header, or null when it was not sent. */
  protocolVersion: string | null;
  body: unknown;
  caller: SessionUser;
  /** From `_meta.idempotencyKey` or the `Idempotency-Key` header; the header is read by the route. */
  headerIdempotencyKey?: string | undefined;
}

export interface McpResponse {
  status: number;
  body: unknown;
}

const RPC = {
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
} as const;

type RpcId = string | number | null;

function rpcResult(id: RpcId, result: unknown): McpResponse {
  return { status: 200, body: { jsonrpc: "2.0", id, result } };
}

function rpcError(
  id: RpcId,
  code: number,
  message: string,
  status = 200,
  data?: unknown
): McpResponse {
  return {
    status,
    body: { jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined && { data }) } },
  };
}

/** A capability's tool name: the dotted name with the dots made underscores. */
export function toolNameOf(capabilityName: string): string {
  return capabilityName.replaceAll(".", "_");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The subschema of a dotted field path, or undefined when the schema has no such field. */
export function schemaAtPath(schema: JsonSchema, path: string): JsonSchema | undefined {
  let node: JsonSchema | undefined = schema;
  for (const segment of path.split(".")) {
    const properties: unknown = node?.properties;
    node = isRecord(properties) ? (properties[segment] as JsonSchema | undefined) : undefined;
    if (!node) return undefined;
  }
  return node;
}

/** A copy of `target` with `value` set at a dotted path, creating objects on the way. */
export function setAtPath(
  target: Record<string, unknown>,
  path: string,
  value: unknown
): Record<string, unknown> {
  const [head, ...rest] = path.split(".");
  if (head === undefined) return target;
  if (rest.length === 0) return { ...target, [head]: value };
  const child = target[head];
  return { ...target, [head]: setAtPath(isRecord(child) ? child : {}, rest.join("."), value) };
}

function toolFailure(code: string, message: string, details?: unknown) {
  return {
    resultType: "error" as const,
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { code, message, ...(details !== undefined && { details }) },
  };
}

function isTaskView(value: unknown): value is TaskView {
  return (
    isRecord(value) && typeof value.taskId === "string" && typeof value.status === "string"
  );
}

/** A task as the Tasks extension describes it: the call's answer, and `tasks/get`'s. */
export function taskEnvelope(task: TaskView) {
  const finished = task.status === "completed" || task.status === "failed";
  return {
    resultType: "task" as const,
    task: {
      taskId: task.taskId,
      status: task.status,
      statusMessage: task.statusMessage,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      pollIntervalMs: POLL_INTERVAL_MS,
    },
    content: [{ type: "text", text: task.statusMessage }],
    ...(finished && {
      structuredContent: {
        jobId: task.jobId,
        rowCount: task.rowCount,
        durationMs: task.durationMs,
        hasResult: task.hasResult,
        resultPath: task.resultPath,
      },
    }),
  };
}

function completed(capability: AnyCapability, result: unknown) {
  // A long-running capability answers with the handle of the work it started, not its result.
  if (capability.longRunning && isTaskView(result)) return taskEnvelope(result);
  const structured = isRecord(result) ? result : { result };
  return {
    resultType: "complete" as const,
    content: [{ type: "text", text: `${capability.title}: done.` }],
    structuredContent: structured,
  };
}

interface InputRequest {
  name: string;
  description: string;
  schema: JsonSchema;
}

function inputRequired(text: string, requests: InputRequest[], handle: string) {
  return {
    resultType: "input_required" as const,
    content: [{ type: "text", text }],
    inputRequests: requests,
    requestState: handle,
  };
}

function summarize(input: unknown): string {
  const text = JSON.stringify(input) ?? "";
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

function confirmationText(capability: AnyCapability, input: unknown): string {
  const effect =
    capability.effect === "destructive"
      ? "This removes data and cannot be undone."
      : "This changes data.";
  return `${capability.title}. ${effect} With: ${summarize(input)}. Answer confirm: true to go ahead.`;
}

async function describeTools(
  capabilities: AnyCapability[],
  actor: SessionUser,
  deps: McpDeps
): Promise<unknown[]> {
  const tools: unknown[] = [];
  for (const capability of capabilities) {
    const description = await deps.describe(capability, actor);
    tools.push({
      name: toolNameOf(capability.name),
      title: capability.title,
      description: capability.description,
      inputSchema: description.inputSchema,
      ...(description.outputSchema !== undefined && { outputSchema: description.outputSchema }),
      annotations: {
        title: capability.title,
        readOnlyHint: description.annotations.readOnlyHint,
        destructiveHint: description.annotations.destructiveHint,
        idempotentHint: capability.effect === "read",
        openWorldHint: false,
      },
      _meta: {
        effect: capability.effect,
        confirm: capability.confirm,
        longRunning: capability.longRunning,
      },
    });
  }
  return tools;
}

function decodeCursor(cursor: unknown): number | null {
  if (cursor === undefined) return 0;
  if (typeof cursor !== "string") return null;
  const offset = Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10);
  return Number.isInteger(offset) && offset >= 0 ? offset : null;
}

async function listTools(id: RpcId, params: Record<string, unknown>, request: McpRequest, deps: McpDeps) {
  const offset = decodeCursor(params.cursor);
  if (offset === null) return rpcError(id, RPC.invalidParams, "The cursor is not valid");
  const all = await deps.listCapabilities(request.caller);
  const page = all.slice(offset, offset + TOOLS_PAGE_SIZE);
  const next = offset + TOOLS_PAGE_SIZE;
  return rpcResult(id, {
    tools: await describeTools(page, request.caller, deps),
    ...(next < all.length && { nextCursor: Buffer.from(String(next)).toString("base64url") }),
  });
}

/** The value of an idempotency key given in `_meta`, else the header, else none. */
function idempotencyKeyOf(params: Record<string, unknown>, request: McpRequest): string | undefined {
  const meta = isRecord(params._meta) ? params._meta : undefined;
  const given = meta?.idempotencyKey ?? request.headerIdempotencyKey;
  return given === undefined ? undefined : (given as string);
}

interface CallPlan {
  input: Record<string, unknown>;
  round: number;
  confirmed: boolean;
  state: McpState | undefined;
}

/** Read the legs of a call: first (arguments), or a continuation (state plus answers). */
async function planCall(
  id: RpcId,
  params: Record<string, unknown>,
  capability: AnyCapability,
  request: McpRequest,
  deps: McpDeps
): Promise<{ plan: CallPlan } | { response: McpResponse | ReturnType<typeof toolFailure> }> {
  if (params.requestState === undefined) {
    const args = params.arguments ?? {};
    if (!isRecord(args)) {
      return { response: rpcError(id, RPC.invalidParams, "arguments must be an object") };
    }
    return { plan: { input: args, round: 0, confirmed: false, state: undefined } };
  }

  if (typeof params.requestState !== "string") {
    return { response: rpcError(id, RPC.invalidParams, "requestState must be a string") };
  }
  const answers = params.inputResponses ?? {};
  if (!isRecord(answers)) {
    return { response: rpcError(id, RPC.invalidParams, "inputResponses must be an object") };
  }

  const checked = verifyState(
    params.requestState,
    { capability: capability.name, actor: request.caller.id },
    deps.secret,
    deps.now()
  );
  if (!checked.ok) {
    return {
      response: toolFailure("MCP_REQUEST_STATE_INVALID", STATE_REFUSAL_TEXT[checked.reason]),
    };
  }
  const state = checked.state;

  const unasked = Object.keys(answers).filter((field) => !state.asked.includes(field));
  if (unasked.length > 0) {
    return {
      response: rpcError(
        id,
        RPC.invalidParams,
        `inputResponses names fields that were not asked for: ${unasked.join(", ")}`
      ),
    };
  }

  if (state.asked.includes("confirm")) {
    if (answers.confirm !== true) {
      // A "no" is final: the handle is spent, so the same state cannot be answered "yes" afterwards.
      await deps.nonces.claim(state.nonce, state.exp);
      return {
        response: toolFailure("CONFIRMATION_DECLINED", `${capability.title} was not confirmed, so it did not run.`),
      };
    }
    return { plan: { input: state.partial, round: state.round + 1, confirmed: true, state } };
  }

  let merged = state.partial;
  for (const field of state.asked) {
    if (field in answers) merged = setAtPath(merged, field, answers[field]);
  }
  return { plan: { input: merged, round: state.round + 1, confirmed: false, state } };
}

function issuesOf(error: ServerFunctionError): InputIssue[] | null {
  const issues = error.details?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return null;
  return issues as InputIssue[];
}

async function callTool(
  id: RpcId,
  params: Record<string, unknown>,
  request: McpRequest,
  deps: McpDeps
): Promise<McpResponse> {
  const toolName = params.name;
  if (typeof toolName !== "string" || toolName === "") {
    return rpcError(id, RPC.invalidParams, "Missing required parameter: name");
  }

  const capabilities = await deps.listCapabilities(request.caller);
  const capability = capabilities.find((candidate) => toolNameOf(candidate.name) === toolName);
  // The same answer for a tool that does not exist and one the caller may not use.
  if (!capability) {
    return rpcResult(id, toolFailure("NOT_FOUND", `No tool named "${toolName}" is available to you`));
  }

  const planned = await planCall(id, params, capability, request, deps);
  if ("response" in planned) {
    return "status" in planned.response ? planned.response : rpcResult(id, planned.response);
  }
  const { plan } = planned;

  const rawKey = idempotencyKeyOf(params, request);
  if (rawKey !== undefined && !isValidIdempotencyKey(rawKey)) {
    return rpcError(id, RPC.invalidParams, "The idempotency key must be 1-255 printable characters");
  }
  // Only a change is worth a key; a read repeated is a read.
  const idempotencyKey = capability.effect === "read" ? undefined : rawKey;

  let claimed = false;
  if (idempotencyKey !== undefined) {
    const outcome = await deps.idempotency.claim({
      actor: request.caller.id,
      key: idempotencyKey,
      capability: capability.name,
      hash: payloadHash(capability.name, plan.input),
    });
    if (outcome.kind === "replay") {
      const stored = outcome.result as Record<string, unknown>;
      return rpcResult(id, { ...stored, _meta: { idempotentReplay: true } });
    }
    if (outcome.kind === "reused") {
      return rpcResult(
        id,
        toolFailure(
          "IDEMPOTENCY_KEY_REUSED",
          "That idempotency key was used for a different request. Use a new key for a new request."
        )
      );
    }
    if (outcome.kind === "in_progress") {
      return rpcResult(
        id,
        toolFailure("IDEMPOTENCY_IN_PROGRESS", "A request with that idempotency key is still running. Try again shortly.")
      );
    }
    claimed = true;
  }

  const release = async () => {
    if (claimed && idempotencyKey !== undefined) {
      await deps.idempotency.release(request.caller.id, idempotencyKey);
      claimed = false;
    }
  };

  try {
    // A handle is used once. It is claimed here, after the idempotency check, so a retried final
    // leg whose first attempt succeeded is answered from the stored result and not refused for
    // presenting a handle it already used.
    if (plan.state !== undefined) {
      const fresh = await deps.nonces.claim(plan.state.nonce, plan.state.exp);
      if (!fresh) {
        await release();
        return rpcResult(
          id,
          toolFailure("MCP_REQUEST_STATE_INVALID", "That requestState has already been used; start the call again")
        );
      }
    }

    const context: CapabilityContext = {
      actor: request.caller,
      surface: "mcp",
      ...(idempotencyKey !== undefined && { idempotencyKey }),
    };

    let outcome: DispatchOutcome;
    try {
      outcome = await deps.dispatch(capability.name, plan.input, context, {
        confirmed: plan.confirmed,
      });
    } catch (error) {
      await release();
      return await answerRefusal(id, error, capability, plan, request, deps);
    }

    if (outcome.status === "confirmation_required") {
      await release();
      const signed = signState(
        {
          capability: capability.name,
          actor: request.caller.id,
          partial: isRecord(outcome.input) ? outcome.input : {},
          asked: ["confirm"],
          round: plan.round,
        },
        deps.secret,
        deps.now()
      );
      return rpcResult(
        id,
        inputRequired(
          confirmationText(capability, outcome.input),
          [
            {
              name: "confirm",
              description: `Confirm: ${capability.title}`,
              schema: { type: "boolean", const: true },
            },
          ],
          signed.handle
        )
      );
    }

    const envelope = completed(capability, outcome.result);
    if (idempotencyKey !== undefined) {
      await deps.idempotency.complete(request.caller.id, idempotencyKey, envelope);
      claimed = false;
    }
    return rpcResult(id, envelope);
  } catch (error) {
    await release();
    throw error;
  }
}

/** What a refused or failed dispatch becomes: a request for the missing fields, or an error. */
async function answerRefusal(
  id: RpcId,
  error: unknown,
  capability: AnyCapability,
  plan: CallPlan,
  request: McpRequest,
  deps: McpDeps
): Promise<McpResponse> {
  if (!(error instanceof ServerFunctionError)) throw error;
  const classified = classify(error);
  // A server failure is not the agent's to fix, and its cause must not leave the server.
  if (classified.status >= 500) throw error;

  const issues = error.code === "VALIDATION_ERROR" ? issuesOf(error) : null;
  if (issues === null) {
    return rpcResult(id, toolFailure(classified.code, classified.message, classified.details));
  }

  const description = await deps.describe(capability, request.caller);
  const requests: InputRequest[] = [];
  for (const issue of issues) {
    const schema = issue.path === "" ? undefined : schemaAtPath(description.inputSchema, issue.path);
    // A field the schema does not have (an unrecognised key) cannot be answered: report it.
    if (schema === undefined || issue.message.startsWith("Unrecognized key")) {
      return rpcResult(id, toolFailure("VALIDATION_ERROR", classified.message, { issues }));
    }
    if (!requests.some((existing) => existing.name === issue.path)) {
      requests.push({ name: issue.path, description: issue.message, schema });
    }
  }

  const signed = signState(
    {
      capability: capability.name,
      actor: request.caller.id,
      partial: plan.input,
      asked: requests.map((entry) => entry.name),
      round: plan.round,
    },
    deps.secret,
    deps.now()
  );
  return rpcResult(
    id,
    inputRequired(
      `${capability.title} needs ${requests.length === 1 ? "one more value" : "more values"}: ${requests
        .map((entry) => entry.name)
        .join(", ")}.`,
      requests,
      signed.handle
    )
  );
}

async function getTaskStatus(
  id: RpcId,
  params: Record<string, unknown>,
  request: McpRequest,
  deps: McpDeps
): Promise<McpResponse> {
  if (typeof params.taskId !== "string" || params.taskId === "") {
    return rpcError(id, RPC.invalidParams, "Missing required parameter: taskId");
  }
  try {
    return rpcResult(id, taskEnvelope(await deps.getTask(request.caller, params.taskId)));
  } catch (error) {
    // A task that does not exist and one that belongs to someone else are answered alike.
    if (error instanceof ServerFunctionError && classify(error).status === 404) {
      return rpcError(id, RPC.invalidParams, "No such task");
    }
    throw error;
  }
}

function discover(id: RpcId) {
  return rpcResult(id, {
    protocolVersion: PROTOCOL_VERSION,
    supportedVersions: [PROTOCOL_VERSION],
    capabilities: { tools: {}, tasks: {} },
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    instructions: INSTRUCTIONS,
  });
}

export async function handleMcp(request: McpRequest, deps: McpDeps): Promise<McpResponse> {
  if (request.protocolVersion !== PROTOCOL_VERSION) {
    return rpcError(
      null,
      RPC.invalidRequest,
      `Unsupported MCP protocol version. Required: ${PROTOCOL_VERSION}`,
      400
    );
  }
  const body = request.body;
  if (
    !isRecord(body) ||
    body.jsonrpc !== "2.0" ||
    typeof body.method !== "string" ||
    body.method === ""
  ) {
    return rpcError(null, RPC.invalidRequest, "Invalid JSON-RPC 2.0 request", 400);
  }
  const id: RpcId = typeof body.id === "string" || typeof body.id === "number" ? body.id : null;
  const params = isRecord(body.params) ? body.params : {};

  switch (body.method) {
    case "server/discover":
      return discover(id);
    case "tools/list":
      return listTools(id, params, request, deps);
    case "tools/call":
      return callTool(id, params, request, deps);
    case "tasks/get":
      return getTaskStatus(id, params, request, deps);
    case "tasks/cancel":
      return rpcError(id, RPC.methodNotFound, "Cancelling a task is not offered: a run cannot be interrupted");
    default:
      return rpcError(id, RPC.methodNotFound, `Method not found: ${body.method}`);
  }
}
