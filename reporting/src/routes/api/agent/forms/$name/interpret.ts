import { createFileRoute } from "@tanstack/react-router";
import { interpretUtterance } from "@/lib/agent/form-interpret";
import { formContext, interpretBody, readBody } from "@/lib/agent/form-route";
import { appError } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * POST /api/agent/forms/:name/interpret — what somebody said, as a patch for this form.
 *
 * Body `{ values, utterance }`. The reasoning model is asked for JSON in the shape of the
 * capability's input, names are resolved to ids by search, and the result is checked like any
 * other patch (`/check`). The answer is the patch that may be applied, a sentence to read back
 * and at most one question. It saves nothing.
 *
 * 503 `AI_UNAVAILABLE` when no reasoning model is reachable: there is no substitute that reads
 * speech, and a guess would put values in a form that nobody said.
 */
export const Route = createFileRoute("/api/agent/forms/$name/interpret")({
  server: {
    handlers: {
      POST: withApiHandler("/api/agent/forms/$name/interpret", async ({ request, params }) => {
        const { actor, capability } = await formContext(request, params.name);
        const body = await readBody(request, interpretBody);

        const { isLlamaReasoningAvailable } = await import("@/lib/voice/llama-client");
        if (!(await isLlamaReasoningAvailable())) throw appError("AI_UNAVAILABLE");
        const { completeWithReasoningModel } = await import("@/lib/agent/form-model");
        const { resolveName } = await import("@/lib/agent/name-resolution");

        const result = await interpretUtterance(capability, actor, body.values, body.utterance, {
          complete: completeWithReasoningModel,
          resolve: resolveName,
          now: () => new Date(),
        }, body.fields);
        return json(
          { success: true, data: result },
          { headers: { "content-type": "application/json", "cache-control": "private, no-store" } }
        );
      }),
    },
  },
});
