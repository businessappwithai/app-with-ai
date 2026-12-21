/**
 * The reasoning model, asked for a JSON answer that satisfies a schema. The one place the form
 * copilot reaches the model; `form-interpret.ts` is given this as `complete`.
 */

import { createReasoningClient } from "@/lib/voice/llama-client";
import type { Complete } from "./form-interpret";

const MODEL = process.env.LLAMA_REASONING_MODEL || "qwen3.6";

export const completeWithReasoningModel: Complete = async ({ system, user, schema }) => {
  const response = await createReasoningClient().chat.completions.create({
    model: MODEL,
    temperature: 0,
    max_tokens: 800,
    response_format: {
      type: "json_schema",
      json_schema: { name: "form_patch", strict: true, schema },
    },
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  return response.choices[0]?.message.content ?? null;
};
