/**
 * The one way this service reaches either product's data: their MCP servers (MCP 2026-07-28,
 * `POST <product>/api/mcp`), as the signed-in person.
 *
 * Nothing here decides access, exactly as before: the person's own session travels with every call
 * (the application's session cookie, the reporting platform's delegated one) and each product's MCP
 * server asks the same question its own screens do — `%%rbac` in the application, role and query
 * access in the reporting platform. A refusal comes back as a refusal.
 *
 * What an answer becomes:
 *
 *   complete                 the tool's structured content
 *   error (isError)          ProductError, its status read from the result's code (404, 403, 409, …)
 *   input_required           ProductError 400 — the assistant never answers a question for the person,
 *                            and its writes name everything they need, so asking means refusing
 *   JSON-RPC -32001 / 401    ProductError 401 (signed out)
 *   JSON-RPC -32002 / 429    ProductError 429
 *   any other HTTP failure   ProductError with that status (a 5xx stays a fault, not a refusal)
 *
 * Handshakes that carry no data stay plain HTTP and are not here: the browser's sign-in, the reporting
 * session's delegation, and the product pages opened in the frame.
 */

export const MCP_PROTOCOL_VERSION = "2026-07-28";

export class ProductError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The product's own code for a refusal (`VERSION_CONFLICT`, `NOT_FOUND`), when it named one. */
    readonly code?: string
  ) {
    super(message);
  }
}

/** The status a refusal's code stands for. Unknown codes are a plain refusal (400). */
const STATUS_OF_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ACCESS_DENIED: 403,
  QUERY_ACCESS_DENIED: 403,
  TRANSITION_FORBIDDEN: 403,
  STATE_FIELD_SYSTEM_MANAGED: 403,
  CHAT_ONLY: 403,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  RECORD_FINAL: 409,
  INVALID_TRANSITION: 409,
  UNIQUE_VIOLATION: 409,
  REFERENCE_VIOLATION: 409,
  PRECONDITION_REQUIRED: 428,
  UNPROCESSABLE: 422,
  WORKFLOW_FAILED: 422,
  RATE_LIMITED: 429,
};

export const statusOfCode = (code: string | undefined): number =>
  (code !== undefined && STATUS_OF_CODE[code]) || 400;

interface RpcBody {
  result?: {
    resultType?: string;
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string; data?: unknown }>;
    /** With `input_required`: each field the product refused, and why. */
    inputRequests?: Array<{ name?: string; description?: string }>;
  };
  error?: { code?: number; message?: string };
}

/** One product's MCP server, called with one person's credentials. */
export class McpClient {
  private nextId = 1;

  constructor(
    /** `http://host:port/report/api/mcp`. */
    private readonly endpoint: string,
    /** The person's cookie and whatever else the product reads; asked per call (a bridge statement expires). */
    private readonly headers: () => Promise<Record<string, string>>
  ) {}

  /** Call a tool; its structured content, or a ProductError. */
  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    const body = await this.rpc("tools/call", { name, arguments: args });
    const result = body.result ?? {};
    const text = (result.content ?? [])
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join(" ");

    if (result.resultType === "input_required") {
      // The summary line alone ("please correct the following fields") names none of them.
      const fields = (result.inputRequests ?? [])
        .filter((request) => typeof request.name === "string" && request.name !== "")
        .map((request) =>
          request.name === "_form"
            ? String(request.description ?? "")
            : `${request.name}: ${String(request.description ?? "required")}`
        )
        .filter(Boolean);
      const summary = text || "The product needs more than was sent.";
      throw new ProductError(
        400,
        fields.length > 0 ? `${summary}: ${fields.join("; ")}` : summary,
        "INPUT_REQUIRED"
      );
    }
    if (result.isError === true || result.resultType === "error") {
      const code =
        typeof result.structuredContent?.code === "string"
          ? result.structuredContent.code
          : undefined;
      throw new ProductError(statusOfCode(code), text || code || "Refused", code);
    }
    if (result.resultType !== "complete") {
      throw new ProductError(
        502,
        `The product answered "${String(result.resultType)}", which the assistant does not use.`
      );
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    // An older server puts the value beside the text instead.
    return (result.content ?? []).find((part) => part.data !== undefined)?.data ?? null;
  }

  private async rpc(method: string, params: Record<string, unknown>): Promise<RpcBody> {
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        ...(await this.headers()),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
    });
    const text = await response.text();
    let body: RpcBody;
    try {
      body = text ? (JSON.parse(text) as RpcBody) : {};
    } catch {
      body = {};
    }
    if (body.error?.code === -32001 || response.status === 401) {
      throw new ProductError(401, body.error?.message ?? "Not signed in");
    }
    if (body.error?.code === -32002 || response.status === 429) {
      throw new ProductError(429, body.error?.message ?? "Too many requests");
    }
    if (!response.ok || body.error) {
      // A JSON-RPC error inside a 200 is the server failing the call, not refusing the person.
      const status = response.ok ? 502 : response.status;
      throw new ProductError(
        status,
        body.error?.message ?? response.statusText ?? "The product did not answer"
      );
    }
    return body;
  }
}
