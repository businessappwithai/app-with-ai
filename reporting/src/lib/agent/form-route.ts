/**
 * What the two form routes share: who is asking, which capability, and what they sent.
 * A capability the caller may not use, one that does not exist and one that is not a form are
 * answered alike (404), as the schema endpoint does.
 */

import { z } from "zod";
import { appError } from "@/lib/errors/app-error";
import { isFormCapability, type FormValues } from "./form-patch";
import { resolveCapability } from "./registry";
import type { AnyCapability } from "./types";
import type { SessionUser } from "@/lib/auth/session";

const values = z.record(z.string(), z.unknown());

/** `fields`: the ones this form shows. Omitted, every field of the capability's input. */
const fields = z.array(z.string().max(100)).max(100).optional();

export const checkBody = z.object({ values: values.default({}), patch: values, fields });
export const interpretBody = z.object({
  values: values.default({}),
  utterance: z.string().max(2000),
  fields,
});

export async function formContext(
  request: Request,
  name: string
): Promise<{ actor: SessionUser; capability: AnyCapability }> {
  const { auth } = await import("@/lib/auth/config");
  const session = await auth(request);
  if (!session?.user) throw appError("UNAUTHORIZED");
  const capability = await resolveCapability(name, session.user);
  if (!capability || !isFormCapability(capability)) {
    throw appError("NOT_FOUND", { message: `No form is available to you for "${name}"` });
  }
  return { actor: session.user, capability };
}

export async function readBody<T extends z.ZodTypeAny>(request: Request, schema: T): Promise<z.output<T>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw appError("INVALID_INPUT", { message: "The request body must be JSON." });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw appError("INVALID_INPUT", { message: "The request body is not valid." });
  return parsed.data;
}

export type { FormValues };
