import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { readSessionToken, verifySession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";

/** One field's pending edits, as the batch field editor sends them: its id and what changes. */
const FieldChangeSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    is_display_field: z.boolean().optional(),
    is_searchable: z.boolean().optional(),
    display_order: z.number().int().optional(),
    relationship_ui_type: z.enum(["dropdown", "popup"]).nullable().optional(),
  })
  .strict();

const BatchSchema = z.object({
  updates: z.array(FieldChangeSchema).min(1, "updates array is required"),
});

async function getSession(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const token = readSessionToken(cookie);
  if (!token) return null;
  return verifySession(token);
}

export const Route = createFileRoute("/api/metadata/entities/$id/fields/batch")({
  server: {
    handlers: {
      POST: withApiHandler(
        "/api/metadata/entities/$id/fields/batch",
        async ({ request, params }: { request: Request; params: { id: string } }) => {
          try {
            const session = await getSession(request);
            if (!session?.user) {
              return json({ error: { message: "Unauthorized" } }, { status: 401 });
            }

            const denied = refuseWithoutPermission(session.user, "metadata_entity", "edit");
            if (denied) return denied;

            const parsed = BatchSchema.safeParse(await request.json().catch(() => null));
            if (!parsed.success) {
              return json(
                { error: { message: parsed.error.issues[0]?.message ?? "Invalid field updates" } },
                { status: 400 }
              );
            }

            // All the fields change together or none do.
            const now = new Date().toISOString();
            const results = await getDb()
              .transaction()
              .execute(async (trx) => {
                const saved = [];
                for (const { id, ...change } of parsed.data.updates) {
                  const updated = await trx
                    .updateTable("metadata_entity_field")
                    .set({ ...change, updated_at: now })
                    .where("id", "=", id)
                    .where("entity_header_id", "=", params.id)
                    .returningAll()
                    .executeTakeFirst();
                  if (updated) saved.push(updated);
                }
                return saved;
              });

            return json({ success: true, data: results });
          } catch (error) {
            throw serverFailure(error, "Internal server error");
          }
        }
      ),
    },
  },
});
