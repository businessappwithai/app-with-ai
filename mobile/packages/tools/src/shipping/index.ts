import { z } from "zod";
import type { Tool } from "@lap/agent-domain";
import { BusinessDataTool, type BusinessDataToolDeps } from "./BusinessDataTool.js";

/** ISO 6346 container number: 4 letters + 7 digits (Part II §III.11). */
export const ContainerNoSchema = z.string().regex(/^[A-Z]{4}\d{7}$/, "expected e.g. MSCU1234567")
  .describe("ISO 6346 container number, e.g. MSCU1234567");

export const BookingNoSchema = z.string().regex(/^[A-Z0-9-]{5,20}$/i)
  .describe("Carrier booking reference");

export const VesselNameSchema = z.string().min(2).max(60).describe("Vessel name or IMO number");

/**
 * Part II §41's freshness policy, expressed where it is enforced:
 *   container_status 0s · booking_status 1m · vessel_position 5m
 */
export function createShippingTools(deps: BusinessDataToolDeps): Tool[] {
  return [
    new BusinessDataTool({
      id: "shipping.container.lookup",
      name: "Get container status",
      description: "Returns the latest status, terminal and last event for a container.",
      service: "shipping",
      sourceTitle: "Shipping system",
      operation: "get_container",
      permissions: ["shipping:read"],
      input: z.object({ containerNo: ContainerNoSchema }),
      maxAgeMs: 0,          // container status is never served from cache while online
      timeoutMs: 4000,
      cacheKey: (args) => `container:${String(args["containerNo"])}`,
    }, deps),

    new BusinessDataTool({
      id: "shipping.booking.lookup",
      name: "Get booking status",
      description: "Returns booking status, cutoff dates and party details for a booking.",
      service: "shipping",
      sourceTitle: "Shipping system",
      operation: "get_booking",
      permissions: ["shipping:read"],
      input: z.object({ bookingNo: BookingNoSchema }),
      maxAgeMs: 60_000,
      timeoutMs: 4000,
      cacheKey: (args) => `booking:${String(args["bookingNo"]).toUpperCase()}`,
    }, deps),

    new BusinessDataTool({
      id: "shipping.vessel.schedule",
      name: "Get vessel schedule",
      description: "Returns the vessel's next ports, ETA and ETD.",
      service: "shipping",
      sourceTitle: "Shipping system",
      operation: "get_vessel",
      permissions: ["shipping:read"],
      input: z.object({ vesselName: VesselNameSchema }),
      maxAgeMs: 5 * 60_000,
      timeoutMs: 4000,
      cacheKey: (args) => `vessel:${String(args["vesselName"]).toUpperCase()}`,
    }, deps),
  ];
}

export * from "./BusinessDataTool.js";
