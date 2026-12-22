import {
  AppError, type ServiceConnector, type ServiceContext, type ServiceOperation,
} from "@lap/agent-domain";

/**
 * Part II §40 — the shipping connector. It maps agent-level operations onto the carrier/TMS HTTP
 * surface and nothing else: no business rules, no formatting, no caching. Credentials belong to
 * the gateway's HTTP client, never to an agent package (I-12).
 */
export class ShippingServiceConnector implements ServiceConnector {
  id(): string {
    return "shipping";
  }

  operations(): readonly ServiceOperation[] {
    // Freshness contracts mirror Part II §41.
    return [
      { id: "get_container", permission: "shipping:read", maxAgeMs: 0 },
      { id: "get_booking", permission: "shipping:read", maxAgeMs: 60_000 },
      { id: "get_vessel", permission: "shipping:read", maxAgeMs: 5 * 60_000 },
    ];
  }

  async execute(operation: string, input: unknown, context: ServiceContext): Promise<unknown> {
    const args = (input ?? {}) as Record<string, unknown>;

    switch (operation) {
      case "get_container": {
        const containerNo = requireString(args, "containerNo", /^[A-Z]{4}\d{7}$/);
        return context.http.get(`/containers/${encodeURIComponent(containerNo)}`);
      }
      case "get_booking": {
        const bookingNo = requireString(args, "bookingNo", /^[A-Z0-9-]{5,20}$/i);
        return context.http.get(`/bookings/${encodeURIComponent(bookingNo)}`);
      }
      case "get_vessel": {
        const vesselName = requireString(args, "vesselName", /^[\w .'-]{2,60}$/);
        return context.http.get("/vessels", { name: vesselName });
      }
      default:
        throw AppError.of("not_found", `Unsupported operation: ${operation}`);
    }
  }
}

/** Connector inputs are validated before they reach a URL — the agent side is not trusted. */
function requireString(
  args: Record<string, unknown>,
  key: string,
  pattern: RegExp,
): string {
  const value = args[key];
  if (typeof value !== "string" || !pattern.test(value)) {
    throw AppError.of("validation", `invalid ${key} for shipping connector`);
  }
  return value;
}
