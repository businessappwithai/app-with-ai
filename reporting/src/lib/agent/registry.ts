/**
 * Every capability the platform offers an agent, and who may see each one.
 *
 * Not offered, by design: users, roles and permissions; data-source creation and editing
 * (connection credentials, and the SSRF surface of a host an agent chooses); settings, SMTP and
 * log levels. They are installation configuration, done by a person on the screens.
 */

import type { SessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/permissions";
import { chartCapabilities } from "./capabilities/charts";
import { dashboardCapabilities } from "./capabilities/dashboards";
import { jobCapabilities } from "./capabilities/jobs";
import { queryCapabilities } from "./capabilities/queries";
import { reportCapabilities } from "./capabilities/reports";
import type { AnyCapability } from "./types";

/** A capability name: lower-case segments separated by dots, each starting with a letter. */
export const CAPABILITY_NAME = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;

function indexByName(capabilities: readonly AnyCapability[]): ReadonlyMap<string, AnyCapability> {
  const byName = new Map<string, AnyCapability>();
  for (const capability of capabilities) {
    if (!CAPABILITY_NAME.test(capability.name)) {
      throw new Error(`Capability name "${capability.name}" is not dotted lower camel case`);
    }
    if (byName.has(capability.name)) {
      throw new Error(`Capability "${capability.name}" is defined twice`);
    }
    byName.set(capability.name, capability);
  }
  return byName;
}

export const CAPABILITIES: readonly AnyCapability[] = [
  ...reportCapabilities,
  ...chartCapabilities,
  ...dashboardCapabilities,
  ...queryCapabilities,
  ...jobCapabilities,
];

const BY_NAME = indexByName(CAPABILITIES);

/** Whether the caller's roles grant what the capability needs. */
export function isPermitted(capability: AnyCapability, actor: Pick<SessionUser, "permissions" | "roles">): boolean {
  const { resource, actions } = capability.permission;
  return actions.some((action) =>
    hasPermission(actor.permissions ?? [], resource, action, actor.roles ?? [])
  );
}

/**
 * The capability of that name, if the caller may use it. A name that exists and a name the
 * caller is refused are answered alike, so the list of what others can do is not discoverable
 * by guessing.
 */
export function capabilityFor(
  name: string,
  actor: Pick<SessionUser, "permissions" | "roles">
): AnyCapability | undefined {
  const capability = BY_NAME.get(name);
  return capability && isPermitted(capability, actor) ? capability : undefined;
}

/** The capabilities this caller may use, in registry order. */
export function capabilitiesFor(actor: Pick<SessionUser, "permissions" | "roles">): AnyCapability[] {
  return CAPABILITIES.filter((capability) => isPermitted(capability, actor));
}
