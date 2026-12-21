import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { runSavedQuery } from "@/lib/services/queries";

async function getSession(request: Request) {
  const { auth } = await import("@/lib/auth/config");
  return auth(request);
}

/*
 * The caller is checked at the run, not only where the query was written.
 *
 * This route used to resolve a saved query by id and execute it on a session check alone — no
 * read-only test and no `validateQueryAccess` — so any signed-in account could run any saved
 * query, including one it had just written to say `DELETE FROM users`. `runSavedQuery` repeats
 * both checks rather than trusting save time: rows predate the save-time check, and the person
 * running a query is frequently not the person who saved it.
 */
export const Route = createFileRoute("/api/queries/$id/execute")({
  server: {
    handlers: {
      POST: withApiHandler("/api/queries/$id/execute", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const data = await runSavedQuery({ actor: session.user }, params.id);
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to execute query");
        }
      }),
    },
  },
});
