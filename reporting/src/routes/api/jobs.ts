import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { auth } from "@/lib/auth/config";
import { hasPermission } from "@/lib/permissions/permissions";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { createJobSchema } from "@/lib/jobs/job-input";
import { createJob, JOB_CREATE_ACTIONS, listJobs } from "@/lib/services/jobs";
import { json } from "@/lib/server/response";

async function getSession(request: Request) {
  return auth(request);
}

export const Route = createFileRoute("/api/jobs")({
  server: {
    handlers: {
      GET: withApiHandler("/api/jobs", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "job", "view");
          if (denied) return denied;

          const { searchParams } = new URL(request.url);
          const page = parseInt(searchParams.get("page") || "0", 10);
          const pageSize = Math.min(parseInt(searchParams.get("pageSize") || "50", 10), 1000);

          const data = await listJobs({ actor: session.user }, { page, pageSize });
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch jobs");
        }
      }),

      POST: withApiHandler("/api/jobs", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          // A job runs unattended on a schedule, so creating one is `job:create` — or
          // `job:execute`, which is what the seeded Analyst role holds and what let
          // analysts schedule jobs before this was checked at all.
          const user = session.user;
          const mayCreate = JOB_CREATE_ACTIONS.some((action) =>
            hasPermission(user.permissions ?? [], "job", action, user.roles ?? [])
          );
          if (!mayCreate) {
            return json(
              {
                success: false,
                error: { code: "FORBIDDEN", message: "You do not have permission to create jobs" },
              },
              { status: 403 }
            );
          }

          let raw: unknown;
          try {
            raw = await request.json();
          } catch {
            return json(
              { success: false, error: { code: "INVALID_INPUT", message: "Body must be JSON" } },
              { status: 400 }
            );
          }
          const parsed = createJobSchema.safeParse(raw);
          if (!parsed.success) {
            return json(
              {
                success: false,
                error: {
                  code: "INVALID_INPUT",
                  message: parsed.error.issues
                    .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
                    .join("; "),
                },
              },
              { status: 400 }
            );
          }
          const data = await createJob({ actor: user }, parsed.data);
          return json({ success: true, data }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to create job");
        }
      }),
    },
  },
});
