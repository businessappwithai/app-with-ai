import { AppError, type ServiceContext } from "@lap/agent-domain";
import type { Clock } from "@lap/shared-kernel";
import { systemClock } from "@lap/shared-kernel";

/**
 * A shipping upstream with known data.
 *
 * The gateway needs *some* system of record behind it to be exercisable end to end — in
 * development, in CI, and in the golden agent evals (Part II §109). This fixture set plays that
 * role. It is a stand-in for a carrier/TMS API, not a simulation of one: it answers the three
 * documented operations with Part II §132-shaped payloads and 404s everything else.
 */
export interface ContainerFixture {
  containerNo: string;
  status: string;
  terminal: { code: string; name: string };
  lastEvent: { type: string; timestamp: string };
  vesselName: string;
  bookingNo: string;
  freeTimeExpiresAt?: string;
}

export interface BookingFixture {
  bookingNo: string;
  status: string;
  customer: string;
  pol: string;
  pod: string;
  vesselName: string;
  documentationCutoff: string;
  vgmCutoff: string;
  containers: string[];
}

export interface VesselFixture {
  vesselName: string;
  imo: string;
  voyage: string;
  eta: string;
  etd: string;
  nextPorts: string[];
  status: string;
}

export const CONTAINER_FIXTURES: Record<string, ContainerFixture> = {
  MSCU1234567: {
    containerNo: "MSCU1234567",
    status: "DISCHARGED",
    terminal: { code: "CCT", name: "Chennai Container Terminal" },
    lastEvent: { type: "DISCHARGED", timestamp: "2026-08-12T08:32:00+05:30" },
    vesselName: "MSC ARIES",
    bookingNo: "BKG12345",
    freeTimeExpiresAt: "2026-08-16T23:59:00+05:30",
  },
  TGHU7654321: {
    containerNo: "TGHU7654321",
    status: "GATE_IN",
    terminal: { code: "CCT", name: "Chennai Container Terminal" },
    lastEvent: { type: "GATE_IN", timestamp: "2026-08-12T06:10:00+05:30" },
    vesselName: "MAERSK KOTA",
    bookingNo: "BKG77881",
  },
  FCIU4455667: {
    containerNo: "FCIU4455667",
    status: "ON_VESSEL",
    terminal: { code: "NSICT", name: "Nhava Sheva International Container Terminal" },
    lastEvent: { type: "LOADED", timestamp: "2026-08-11T22:45:00+05:30" },
    vesselName: "MSC ARIES",
    bookingNo: "BKG12345",
  },
};

export const BOOKING_FIXTURES: Record<string, BookingFixture> = {
  BKG12345: {
    bookingNo: "BKG12345",
    status: "CONFIRMED",
    customer: "ABC Logistics",
    pol: "INMAA",
    pod: "AEJEA",
    vesselName: "MSC ARIES",
    documentationCutoff: "2026-08-14T18:00:00+05:30",
    vgmCutoff: "2026-08-14T12:00:00+05:30",
    containers: ["MSCU1234567", "FCIU4455667"],
  },
  BKG77881: {
    bookingNo: "BKG77881",
    status: "AWAITING_DOCUMENTS",
    customer: "Deccan Freight",
    pol: "INMAA",
    pod: "SGSIN",
    vesselName: "MAERSK KOTA",
    documentationCutoff: "2026-08-13T18:00:00+05:30",
    vgmCutoff: "2026-08-13T12:00:00+05:30",
    containers: ["TGHU7654321"],
  },
};

export const VESSEL_FIXTURES: Record<string, VesselFixture> = {
  "MSC ARIES": {
    vesselName: "MSC ARIES",
    imo: "9876543",
    voyage: "234E",
    eta: "2026-08-16T14:00:00+04:00",
    etd: "2026-08-12T21:00:00+05:30",
    nextPorts: ["AEJEA", "SAJED"],
    status: "IN_TRANSIT",
  },
  "MAERSK KOTA": {
    vesselName: "MAERSK KOTA",
    imo: "9123456",
    voyage: "118W",
    eta: "2026-08-15T09:00:00+08:00",
    etd: "2026-08-13T19:00:00+05:30",
    nextPorts: ["SGSIN"],
    status: "BERTHED",
  },
};

export interface FixtureOptions {
  clock?: Clock;
  /** Simulate an unreachable upstream, for offline/degradation tests (I-13). */
  failing?: boolean;
  latencyMs?: number;
}

/** In-process upstream: the same `http` surface a connector gets from a real gateway. */
export function fixtureShippingHttp(options: FixtureOptions = {}): ServiceContext["http"] {
  const clock = options.clock ?? systemClock;

  const respond = async (path: string, query?: Record<string, string>): Promise<unknown> => {
    if (options.failing === true) {
      throw AppError.of("unavailable", "shipping upstream unreachable", { invariant: "I-9" });
    }
    if (options.latencyMs !== undefined && options.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, options.latencyMs));
    }

    const container = /^\/?containers\/([^/?]+)$/.exec(path);
    if (container?.[1] !== undefined) {
      const fixture = CONTAINER_FIXTURES[decodeURIComponent(container[1]).toUpperCase()];
      if (fixture === undefined) {
        throw AppError.of("not_found", `container ${container[1]} not found`);
      }
      return { ...fixture, source: "shipping-service", retrievedAt: clock.now().toISOString() };
    }

    const booking = /^\/?bookings\/([^/?]+)$/.exec(path);
    if (booking?.[1] !== undefined) {
      const fixture = BOOKING_FIXTURES[decodeURIComponent(booking[1]).toUpperCase()];
      if (fixture === undefined) {
        throw AppError.of("not_found", `booking ${booking[1]} not found`);
      }
      return { ...fixture, source: "shipping-service", retrievedAt: clock.now().toISOString() };
    }

    if (/^\/?vessels$/.test(path)) {
      const name = (query?.["name"] ?? "").toUpperCase();
      const fixture = VESSEL_FIXTURES[name];
      if (fixture === undefined) throw AppError.of("not_found", `vessel ${name} not found`);
      return { ...fixture, source: "shipping-service", retrievedAt: clock.now().toISOString() };
    }

    throw AppError.of("not_found", `no fixture for ${path}`);
  };

  return {
    get: (path, query) => respond(path, query),
    post: (path) => respond(path),
  };
}
