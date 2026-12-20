/**
 * The Share dialog's one write: `{ isPublic }` (or `{ is_public }`) on a chart or a dashboard.
 *
 * The refusal is a 422 with code `INVALID_INPUT`, as the PATCH routes have always answered it;
 * the catalogue's INVALID_INPUT is a 400, so the error is built with its status rather than
 * through `appError`.
 */

import { ServerFunctionError } from "@/lib/errors/app-error";

export function readVisibility(body: unknown): boolean {
  const fields = (body ?? null) as { isPublic?: unknown; is_public?: unknown } | null;
  const isPublic = fields?.isPublic ?? fields?.is_public;
  if (typeof isPublic !== "boolean") {
    throw new ServerFunctionError("isPublic must be true or false", "INVALID_INPUT", 422);
  }
  return isPublic;
}
