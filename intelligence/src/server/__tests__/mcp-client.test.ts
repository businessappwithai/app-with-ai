/**
 * The MCP client both products are reached through: what it sends, and what each kind of answer
 * becomes. One stand-in server whose next answer each test sets.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { verifyStatement } from "../signing";
import { loadConfig } from "../config";
import { McpClient, MCP_PROTOCOL_VERSION, ProductError, statusOfCode } from "../mcp/client";
import { AppClient } from "../products";
import { SECRET } from "./fakes";

let reply: { status: number; body: unknown } = { status: 200, body: {} };
/** A JSON-RPC request as the stand-in product received it. */
interface RpcRequest {
  jsonrpc?: string;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}
const received: Array<{ headers: Headers; body: RpcRequest }> = [];

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    received.push({ headers: request.headers, body: (await request.json()) as RpcRequest });
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  },
});
afterAll(() => server.stop(true));

const endpoint = `http://127.0.0.1:${server.port}/api/mcp`;
const client = new McpClient(endpoint, async () => ({ cookie: "crm_app.session_token=t" }));
const answer = (result: unknown, status = 200) => {
  reply = { status, body: { jsonrpc: "2.0", id: 1, result } };
};
const rpcError = (code: number, status = 200) => {
  reply = { status, body: { jsonrpc: "2.0", id: 1, error: { code, message: `error ${code}` } } };
};
const refusal = async (promise: Promise<unknown>): Promise<ProductError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProductError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("what the client sends", () => {
  test("a tools/call with the protocol version and the person's headers", async () => {
    received.length = 0;
    answer({ resultType: "complete", structuredContent: { ok: true } });
    await client.call("read_account", { id: "a1" });
    const [first] = received;
    expect(first!.headers.get("mcp-protocol-version")).toBe(MCP_PROTOCOL_VERSION);
    expect(first!.headers.get("cookie")).toBe("crm_app.session_token=t");
    expect(first!.body).toMatchObject({
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "read_account", arguments: { id: "a1" } },
    });
  });

  test("the application client carries a bridge statement the application can verify", async () => {
    received.length = 0;
    const config = loadConfig({
      CHAT_BRIDGE_SECRET: SECRET,
      APP_API_URL: `http://127.0.0.1:${server.port}`,
      REPORT_URL: "http://127.0.0.1:1",
      PUBLIC_ORIGIN: "http://localhost",
    });
    answer({ resultType: "complete", structuredContent: { email: "a@b.c", roles: [] } });
    await new AppClient(config, "crm_app.session_token=t").me();
    const headers = received[0]!.headers;
    expect(headers.get("origin")).toBe("http://localhost");
    expect(received[0]!.body.params?.name).toBe("session_me");
    const statement = headers.get("x-chat-bridge");
    expect(statement).toBeTruthy();
    expect(await verifyStatement(SECRET, statement!, "bridge")).not.toBeNull();
  });
});

describe("what an answer becomes", () => {
  test("complete: the structured content", async () => {
    answer({ resultType: "complete", structuredContent: { data: [1, 2] } });
    expect(await client.call("list_account", {})).toEqual({ data: [1, 2] });
  });

  test("complete with the value beside the text (an older server): that value", async () => {
    answer({
      resultType: "complete",
      content: [
        { type: "text", text: "ok" },
        { type: "data", data: { id: "a1" } },
      ],
    });
    expect(await client.call("read_account", { id: "a1" })).toEqual({ id: "a1" });
  });

  test("a refusal's code decides its status", async () => {
    const cases: Array<[string, number]> = [
      ["NOT_FOUND", 404],
      ["TRANSITION_FORBIDDEN", 403],
      ["VERSION_CONFLICT", 409],
      ["RECORD_FINAL", 409],
      ["PRECONDITION_REQUIRED", 428],
      ["WORKFLOW_FAILED", 422],
      ["SOMETHING_NEW", 400],
    ];
    for (const [code, status] of cases) {
      answer({
        resultType: "complete",
        isError: true,
        content: [{ type: "text", text: "no" }],
        structuredContent: { code },
      });
      const error = await refusal(client.call("update_account", {}));
      expect([error.status, error.code]).toEqual([status, code]);
    }
    expect(statusOfCode(undefined)).toBe(400);
  });

  test("input_required is a refusal: the assistant never answers for the person", async () => {
    answer({ resultType: "input_required", content: [{ type: "text", text: "Confirm?" }] });
    const error = await refusal(client.call("update_account", {}));
    expect([error.status, error.code]).toEqual([400, "INPUT_REQUIRED"]);
  });

  test("a validation refusal names the fields the product refused, and why", async () => {
    answer({
      resultType: "input_required",
      content: [{ type: "text", text: "Validation failed — please correct the following fields" }],
      inputRequests: [
        { name: "tier", description: "tier is required" },
        { name: "_form", description: "The website must be a URL" },
      ],
    });
    const error = await refusal(client.call("create_bus_account", {}));
    expect(error.message).toBe(
      "Validation failed — please correct the following fields: tier: tier is required; The website must be a URL"
    );
  });

  test("a result type the assistant does not use is a fault, not data", async () => {
    answer({ resultType: "task", task: { id: "t1" } });
    expect((await refusal(client.call("report_export", {}))).status).toBe(502);
  });

  test("signed out (-32001 or 401), rate limited (-32002 or 429)", async () => {
    rpcError(-32001, 401);
    expect((await refusal(client.call("session_me", {}))).status).toBe(401);
    rpcError(-32001);
    expect((await refusal(client.call("session_me", {}))).status).toBe(401);
    rpcError(-32002, 429);
    expect((await refusal(client.call("session_me", {}))).status).toBe(429);
  });

  test("a server failure stays a fault: its own 5xx, or 502 for an error inside a 200", async () => {
    reply = { status: 503, body: { error: "unavailable" } };
    expect((await refusal(client.call("session_me", {}))).status).toBe(503);
    rpcError(-32603);
    expect((await refusal(client.call("session_me", {}))).status).toBe(502);
  });
});
