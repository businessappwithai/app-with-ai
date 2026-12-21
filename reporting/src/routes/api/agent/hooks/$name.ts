import { createFileRoute } from "@tanstack/react-router";
import { RateLimiter } from "@/lib/mcp/rate-limit";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * POST /api/agent/hooks/:name — one signed delivery to an ingestion agent.
 *
 * The body is read as text and signed as received: `x-signature-256: sha256=<hmac of the body>`.
 * `x-delivery-id` names the delivery, so a sender's retry of the same delivery creates nothing.
 * An agent with no secret of 32 characters or more answers 503 to everything.
 */
export const Route = createFileRoute("/api/agent/hooks/$name")({
  server: {
    handlers: {
      POST: withApiHandler("/api/agent/hooks/$name", async ({ request, params }) => {
        const { receiveWebhook, WebhookRefusal, MAX_WEBHOOK_BYTES } = await import("@/lib/agent/ingest/run");
        const headers = { "content-type": "application/json", "cache-control": "no-store" };

        const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
        if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) {
          return json({ success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "The body is too large" } }, { status: 413, headers });
        }
        const decision = limiter.hit(params.name);
        if (!decision.allowed) {
          return json(
            { success: false, error: { code: "RATE_LIMITED", message: "Too many deliveries" } },
            { status: 429, headers: { ...headers, "retry-after": String(decision.retryAfterSeconds) } }
          );
        }
        try {
          const result = await receiveWebhook(params.name, await request.text(), {
            signature: request.headers.get("x-signature-256"),
            deliveryId: request.headers.get("x-delivery-id"),
          });
          return json({ success: true, data: result.body }, { status: result.status, headers });
        } catch (error) {
          if (error instanceof WebhookRefusal) {
            return json({ success: false, error: { code: error.code, message: error.message } }, { status: error.status, headers });
          }
          throw error;
        }
      }),
    },
  },
});

/** Deliveries per agent per minute: a sender in a loop cannot flood the pipeline. */
const limiter = new RateLimiter(
  (() => {
    const limit = Number.parseInt(process.env.AGENT_HOOK_RATE_LIMIT_PER_MINUTE ?? "", 10);
    return Number.isFinite(limit) && limit > 0 ? limit : 60;
  })()
);
