/**
 * Input pieces several capabilities share, and the one way a capability builds its call to a
 * service.
 */

import { z } from "zod/v4";
import type { ServiceCall } from "@/lib/services/service-call";
import type { CapabilityContext } from "../types";

/**
 * A row id. Not `z.uuid()`: rows the reporting-pack seeder and the bootstrap write carry fixed
 * ids that are not UUIDs, and an id the schema refused could never be named at all.
 */
export const rowId = (what: string) =>
  z.string().trim().min(1).max(255).describe(`The ${what}'s id, as a list or search returned it.`);

/** The largest page an agent may ask for; the screens ask for 20. */
export const MAX_AGENT_PAGE_SIZE = 100;

export const pageInput = z.strictObject({
  page: z.number().int().min(0).default(0).describe("Zero-based page number."),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(MAX_AGENT_PAGE_SIZE)
    .default(20)
    .describe("Rows per page."),
});

export const nameInput = z.string().trim().min(1).max(255);
export const descriptionInput = z.string().max(1000);

/** The service call for a capability: the caller, and where the call came from for the audit. */
export function serviceCall(context: CapabilityContext, capability: string): ServiceCall {
  return {
    actor: context.actor,
    origin: {
      surface: context.surface,
      capability,
      ...(context.onBehalfOf !== undefined && { onBehalfOf: context.onBehalfOf }),
      ...(context.idempotencyKey !== undefined && { idempotencyKey: context.idempotencyKey }),
    },
  };
}
