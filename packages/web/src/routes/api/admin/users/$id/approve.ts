import { createFileRoute } from "@tanstack/react-router";
import { getSessionToken } from "@/lib/auth-server";

export const Route = createFileRoute("/api/admin/users/$id/approve")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const { getDatabase } = await import("@appwithai/core/services");
          const token = getSessionToken(request);
          if (!token) {
            return new Response(JSON.stringify({ error: "Unauthorized" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
          }

          const db = getDatabase();
          const session = await db
            .selectFrom("auth_sessions")
            .selectAll()
            .where("token", "=", token)
            .executeTakeFirst();

          if (!session) {
            return new Response(JSON.stringify({ error: "Unauthorized" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
          }

          const currentUser = await db
            .selectFrom("auth_users")
            .selectAll()
            .where("id", "=", session.userId)
            .executeTakeFirst();

          if (!currentUser || currentUser.role !== "admin") {
            return new Response(JSON.stringify({ error: "Forbidden" }), {
              status: 403,
              headers: { "Content-Type": "application/json" },
            });
          }

          const userId = params.id;

          await db
            .updateTable("auth_users")
            .set({ status: "approved" })
            .where("id", "=", userId)
            .execute();

          const user = await db
            .selectFrom("auth_users")
            .selectAll()
            .where("id", "=", userId)
            .executeTakeFirst();

          if (!user) {
            return new Response(JSON.stringify({ error: "User not found" }), {
              status: 404,
              headers: { "Content-Type": "application/json" },
            });
          }

          return new Response(
            JSON.stringify({
              user: {
                id: user.id,
                email: user.email,
                name: user.name,
                status: user.status,
                role: user.role,
              },
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          );
        } catch (error) {
          return new Response(
            JSON.stringify({
              error: error instanceof Error ? error.message : "Failed to approve user",
            }),
            {
              status: 500,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
      },
    },
  },
});
