/** The reasoning model, asked to extract the values of an operation from a message. */

import { createReasoningClient } from "@/lib/voice/llama-client";
import type { ExtractComplete } from "./ingest/extract";

const MODEL = process.env.LLAMA_REASONING_MODEL || "qwen3.6";

export const completeForExtraction: ExtractComplete = async ({ system, user, schema }) => {
  try {
    const response = await createReasoningClient().chat.completions.create({
      model: MODEL,
      temperature: 0,
      max_tokens: 1200,
      response_format: { type: "json_schema", json_schema: { name: "extraction", strict: true, schema } },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
    return response.choices[0]?.message.content ?? null;
  } catch {
    // No model server, or it refused: the item waits for a person rather than being guessed at.
    return null;
  }
};
