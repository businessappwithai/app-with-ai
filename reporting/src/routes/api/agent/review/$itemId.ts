import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { auth } from "@/lib/auth/config";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), values: z.record(z.unknown()).optional() }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(500).optional() }),
]);

/**
 * POST /api/agent/review/:itemId — `{action: "approve", values?}` or `{action: "reject", reason?}`.
 * Approving carries the item out as its agent account with the reviewer recorded; `values`
 * replaces what the agent extracted, and is checked exactly as the extraction was.
 */
export const Route = createFileRoute("/api/agent/review/$itemId")({
  server: {
    handlers: {
      POST: withApiHandler("/api/agent/review/$itemId", async ({ request, params }) => {
        try {
          const session = await auth(request);
          if (!session?.user) {
            return json({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } }, { status: 401 });
          }
          const parsed = bodySchema.safeParse(await request.json().catch(() => null));
          if (!parsed.success) {
            return json(
              { success: false, error: { code: "VALIDATION_ERROR", message: "The request is not valid" } },
              { status: 422 }
            );
          }
          const { approveItem, rejectItem } = await import("@/lib/agent/ingest/review");
          if (parsed.data.action === "reject") {
            await rejectItem(params.itemId, session.user, parsed.data.reason ?? null);
            return json({ success: true, data: { status: "rejected" } });
          }
          const { result } = await approveItem(params.itemId, session.user, parsed.data.values);
          return json({ success: true, data: { status: "approved", result } });
        } catch (error) {
          throw serverFailure(error, "Failed to review the item");
        }
      }),
    },
  },
});
