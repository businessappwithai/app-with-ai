/**
 * Stand-ins for the two products and the language model, as real HTTP servers.
 *
 * The fake application enforces a small role table the way the generated one
 * does — by refusing — so the tests can ask the question that matters: does
 * the assistant ever show a person something the application would not?
 */
import { verifyStatement } from "../signing";

export const SECRET = "test-secret-test-secret-test-secret-123";

export const USERS: Record<
  string,
  { email: string; name: string; roles: string[]; master: boolean; reads: string[] }
> = {
  "tok-agent": {
    email: "support.agent@crm.example.com",
    name: "Support Agent",
    roles: ["support_agent"],
    master: false,
    reads: ["bus_ticket", "bus_account"],
  },
  "tok-sales": {
    email: "sales.manager@crm.example.com",
    name: "Sales Manager",
    roles: ["sales_manager"],
    master: false,
    reads: ["bus_account", "bus_opportunity"],
  },
  "tok-admin": {
    email: "admin@admin.com",
    name: "Administrator",
    roles: ["administrator"],
    master: true,
    reads: ["bus_ticket", "bus_account", "bus_opportunity"],
  },
};

export const RECORDS: Record<string, Array<Record<string, unknown>>> = {
  bus_account: [
    { id: "a1", name: "Acme Corporation", industry: "Manufacturing", version: 1 },
    { id: "a2", name: "Globex", industry: "Energy" },
  ],
  bus_opportunity: [
    { id: "o1", name: "Acme renewal", amount: 120000, stage: "negotiation", version: 1 },
  ],
  bus_ticket: [{ id: "t1", subject: "Acme cannot sign in", status: "open" }],
};

const LABELS: Record<string, string> = {
  bus_account: "Account",
  bus_opportunity: "Opportunity",
  bus_ticket: "Ticket",
};

const sessionOf = (request: Request) => {
  const match = /(?:^|;\s*)crm_app\.session_token=([^;]+)/.exec(
    request.headers.get("cookie") ?? ""
  );
  return match ? (USERS[match[1] ?? ""] ?? null) : null;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Writes the fake application accepted, so a test can see what ran and with which version. */
export const writes: Array<{ tool: string; args: Record<string, unknown>; user: string }> = [];

/**
 * Every request either stand-in product received, as `METHOD path`. The assistant reaches the products'
 * data only through MCP, so apart from the sign-in and the reporting delegation, this holds nothing
 * but `POST …/api/mcp`. The stand-ins answer no REST data route at all: a call that strays fails.
 */
export const productRequests: string[] = [];

const PROTOCOL = "2026-07-28";

/** One MCP tool result, as both products answer: structured content, or an error with a code. */
const complete = (data: Record<string, unknown>) => ({
  resultType: "complete",
  content: [{ type: "text", text: "ok" }],
  structuredContent: data,
});
const refused = (code: string, text: string) => ({
  resultType: "complete",
  isError: true,
  content: [{ type: "text", text }],
  structuredContent: { code },
});
const NOT_AVAILABLE = refused("NOT_FOUND", "That record or record type is not available.");

/**
 * Read a JSON-RPC 2026-07-28 `tools/call` (or answer the envelope's own refusals) and hand the
 * tool's name and arguments to `tool`, whose return value is the result.
 */
async function mcpEnvelope(
  request: Request,
  tool: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown
): Promise<Response> {
  if (request.headers.get("mcp-protocol-version") !== PROTOCOL) {
    return json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: `MCP-Protocol-Version must be ${PROTOCOL}` },
      },
      400
    );
  }
  const rpc = (await request.json()) as {
    id?: unknown;
    method?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  };
  if (rpc.method !== "tools/call") {
    return json({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code: -32601, message: "Method not found" },
    });
  }
  const result = await tool(String(rpc.params?.name ?? ""), rpc.params?.arguments ?? {});
  return json({ jsonrpc: "2.0", id: rpc.id ?? null, result });
}

const unauthenticated = () =>
  json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Not authenticated" } }, 401);

export function startFakeApp(switches: { chatEnabled?: boolean; chatOnlyMode?: boolean } = {}) {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname;
      productRequests.push(`${request.method} ${path}`);
      if (path === "/api/auth/sign-in/email" && request.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "content-type": "application/json",
            "set-cookie": "crm_app.session_token=tok-agent; Path=/; HttpOnly; SameSite=Lax",
          },
        });
      }
      if (path === "/api/auth/sign-out" && request.method === "POST") {
        // As the application's own sign-out does: the session cookie is expired.
        return new Response(JSON.stringify({ ok: true }), {
          headers: {
            "content-type": "application/json",
            "set-cookie": "crm_app.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
          },
        });
      }
      if (path !== "/api/mcp" || request.method !== "POST")
        return json({ message: "Not found" }, 404);
      const user = sessionOf(request);
      if (!user) return unauthenticated();

      return mcpEnvelope(request, async (name, args) => {
        if (name === "session_me") {
          return complete({
            email: user.email,
            name: user.name,
            roles: user.roles,
            isMaster: user.master,
          });
        }
        if (name === "app_info") return complete({ name: "CRM", ...switches });
        if (name === "catalog_entities") {
          return complete({
            entities: user.reads.map((table) => ({
              table,
              entity: table.slice(4),
              label: LABELS[table],
              description: "",
            })),
          });
        }
        if (name === "catalog_admin_pages") {
          return complete({
            pages: user.master ? [{ label: "Users", route: "/admin/users" }] : [],
          });
        }
        const match = /^(list|read|actions|transition|update|create)_([a-z_]+)$/.exec(name);
        if (!match) return NOT_AVAILABLE;
        const [, action, entity = ""] = match;
        const table = `bus_${entity}`;
        // A refused entity and a missing record are the same answer, as on the real server.
        if (!user.reads.includes(table)) return NOT_AVAILABLE;
        const rows = RECORDS[table] ?? [];
        if (action === "create") {
          // As a %%rbac line would: the sales manager may create accounts, nobody here anything else.
          if (table !== "bus_account" || !user.roles.includes("sales_manager"))
            return refused("FORBIDDEN", "FORBIDDEN");
          writes.push({ tool: name, args, user: user.email });
          return complete({ id: "a-new" });
        }
        if (action === "list") {
          const search = String(args.search ?? "").toLowerCase();
          const found = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(search));
          return complete({ data: found, meta: { total: found.length } });
        }
        const row = rows.find((candidate) => candidate.id === args.id);
        if (!row) return NOT_AVAILABLE;
        if (action === "read") return complete(row);

        // Only the sales manager holds the Approve button, as a %%rbac line would give it.
        const mayApprove = table === "bus_opportunity" && user.roles.includes("sales_manager");
        if (action === "actions") {
          return complete({
            actions: mayApprove ? [{ event: "approve", to: "approved", label: "Approve" }] : [],
          });
        }
        if (!Number.isInteger(args.version))
          return refused("PRECONDITION_REQUIRED", "Name the version you read.");
        if (action === "transition") {
          if (!mayApprove) return refused("TRANSITION_FORBIDDEN", "TRANSITION_FORBIDDEN");
          if (args.version !== 1) return refused("VERSION_CONFLICT", "VERSION_CONFLICT");
          writes.push({ tool: name, args, user: user.email });
          return complete({ id: row.id, stage: "approved" });
        }
        // update
        if (args.version !== (row.version ?? 1))
          return refused("VERSION_CONFLICT", "VERSION_CONFLICT");
        writes.push({ tool: name, args, user: user.email });
        return complete({ id: row.id });
      });
    },
  });
}

export function startFakeReport() {
  const delegated: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      productRequests.push(`${request.method} ${path}`);
      if (path === "/report/api/chat/delegate" && request.method === "POST") {
        const { assertion } = (await request.json()) as { assertion: string };
        const claims = await verifyStatement(SECRET, assertion, "report-delegate");
        if (!claims) return json({ error: "Refused" }, 401);
        delegated.push(claims.sub);
        return json({
          setCookie: [`ers.session_token=for-${claims.sub}; Path=/; HttpOnly; SameSite=Lax`],
          expiresAt: Date.now() + 600_000,
        });
      }
      if (path !== "/report/api/mcp" || request.method !== "POST")
        return json({ error: "Not found" }, 404);
      const cookie = request.headers.get("cookie") ?? "";
      if (!cookie.includes("ers.session_token=for-")) return unauthenticated();
      const agent = cookie.includes("support.agent");

      return mcpEnvelope(request, (name, args) => {
        const id = String(args.id ?? "");
        if (name === "catalog_search") {
          return complete({
            items: [{ kind: "report", id: "r1", name: "Accounts by status", description: null }],
          });
        }
        if (name === "report_get" && id === "r1") {
          // The Support Agent's reporting role does not include this report.
          return agent ? refused("FORBIDDEN", "Forbidden") : complete({ id: "r1" });
        }
        // Definitions are readable by every reporting role; what a chart or report DRAWS is decided by the
        // tables its query reads, as on the real platform: the Support Agent may not read Opportunity.
        const definitions: Record<string, string[]> = {
          chart_get: ["c1", "c2"],
          report_get: ["r2", "r3"],
          dashboard_get: ["d1"],
        };
        if (definitions[name]?.includes(id)) return complete({ id });
        if (
          (name === "chart_show" && ["c1", "c2"].includes(id)) ||
          (name === "report_preview" && ["r1", "r2", "r3"].includes(id))
        ) {
          const readsOpportunity = id === "c1" || id === "r2";
          if (readsOpportunity && agent)
            return refused("FORBIDDEN", "You don't have permission to access: bus_opportunity");
          return complete({ rows: [{ stage: "proposal", value: 3 }], totalRows: 1 });
        }
        return refused("NOT_FOUND", `No capability or row for ${name}`);
      });
    },
  });
  return { server, delegated };
}

/**
 * An OpenAI-compatible endpoint that plays a script: one streamed response per
 * request, each either a tool call or plain text.
 */
export type ScriptStep =
  | { tool: string; args: Record<string, unknown> }
  | { text: string }
  /** The model endpoint itself fails with this HTTP status. */
  | { fail: number };

export function startFakeModel(script: ScriptStep[]) {
  // The chat-completion requests the assistant sent, as JSON, for a test to search.
  const requests: unknown[] = [];
  let turn = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push(await request.json());
      const step = script[Math.min(turn++, script.length - 1)] ?? { text: "" };
      if ("fail" in step) return new Response("model unavailable", { status: step.fail });
      const chunk = (delta: unknown, finish: string | null = null) =>
        `data: ${JSON.stringify({
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "fake",
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`;
      const body =
        "tool" in step
          ? chunk({
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: `call_${turn}`,
                  type: "function",
                  function: { name: step.tool, arguments: JSON.stringify(step.args) },
                },
              ],
            }) + chunk({}, "tool_calls")
          : chunk({ role: "assistant", content: step.text }) + chunk({}, "stop");
      return new Response(`${body}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  return { server, requests };
}
