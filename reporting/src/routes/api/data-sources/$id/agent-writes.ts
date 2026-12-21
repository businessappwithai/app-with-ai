import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { appError, serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { getDb } from "@/lib/db/config";
import { isAdminUser } from "@/lib/permissions/resource-guard";
import { json } from "@/lib/server/response";
import { audit } from "@/lib/services/service-call";

const PATH = "/api/data-sources/$id/agent-writes";

const bodySchema = z.object({ mode: z.enum(["none", "insert_update", "all"]) });

/**
 * Which writes the platform makes into a data source's records (screen and agents alike).
 * Administrators only, and never for a generated application's database, which is written
 * through the application's own API and nothing else.
 */
export const Route = createFileRoute("/api/data-sources/$id/agent-writes")({
  server: {
    handlers: {
      PUT: withApiHandler(PATH, async ({ request, params }) => {
        try {
          const { auth } = await import("@/lib/auth/config");
          const session = await auth(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }
          if (!isAdminUser(session.user)) {
            throw appError("FORBIDDEN", { message: "Only an administrator can change this" });
          }

          const parsed = bodySchema.safeParse(await request.json().catch(() => undefined));
          if (!parsed.success) {
            throw appError("INVALID_INPUT", { message: "mode must be none, insert_update or all" });
          }

          const db = getDb();
          const source = await db
            .selectFrom("data_sources")
            .select(["id", "name", "agent_writes", "is_generated_application"])
            .where("id", "=", params.id)
            .where("is_deleted", "=", false)
            .executeTakeFirst();
          if (!source) throw appError("NOT_FOUND", { message: "Data source not found" });
          if (source.is_generated_application && parsed.data.mode !== "none") {
            throw appError("FORBIDDEN", {
              message:
                "This is a generated application's database. Its records are written through the application's own API, never from here.",
            });
          }

          await db
            .updateTable("data_sources")
            .set({ agent_writes: parsed.data.mode, updated_at: new Date().toISOString() })
            .where("id", "=", params.id)
            .execute();
          await audit(
            { actor: session.user },
            {
              action: "update",
              resourceType: "data_source",
              resourceId: params.id,
              details: { operation: "agent_writes", from: source.agent_writes, to: parsed.data.mode },
            }
          );
          return json({ success: true, data: { id: params.id, mode: parsed.data.mode } });
        } catch (error) {
          throw serverFailure(error, "Failed to change the setting");
        }
      }),
    },
  },
});
