import { createFileRoute } from "@tanstack/react-router";
import { checkPatch } from "@/lib/agent/form-patch";
import { checkBody, formContext, readBody } from "@/lib/agent/form-route";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * POST /api/agent/forms/:name/check — may these values go into this form?
 *
 * Body `{ values, patch }`: what the form holds and what somebody wants to change. The answer is
 * which fields may be set, which may not and why (never the value), and what is still missing.
 * It saves nothing: the form's own Save does, through the same capability's checks.
 */
export const Route = createFileRoute("/api/agent/forms/$name/check")({
  server: {
    handlers: {
      POST: withApiHandler("/api/agent/forms/$name/check", async ({ request, params }) => {
        const { actor, capability } = await formContext(request, params.name);
        const body = await readBody(request, checkBody);
        const result = await checkPatch(capability, actor, body.values, body.patch, body.fields);
        return json(
          { success: true, data: result },
          { headers: { "content-type": "application/json", "cache-control": "private, no-store" } }
        );
      }),
    },
  },
});
