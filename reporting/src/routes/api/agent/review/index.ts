import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/config";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/** GET /api/agent/review — the items waiting for the caller: their own agents', or all for an administrator. */
export const Route = createFileRoute("/api/agent/review/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/agent/review/", async ({ request }) => {
        try {
          const session = await auth(request);
          if (!session?.user) {
            return json({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 });
          }
          const { listReviewItems } = await import("@/lib/agent/ingest/review");
          return json(
            { success: true, data: { items: await listReviewItems(session.user) } },
            { headers: { "content-type": "application/json", "cache-control": "private, no-store" } }
          );
        } catch (error) {
          throw serverFailure(error, "Failed to list items for review");
        }
      }),
    },
  },
});
