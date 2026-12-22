import { describe, expect, it } from "vitest";
import {
  ageLabel, disclosureTone, groupRepeats, humanizeError, isRetryable, isTechnical, lastIndexWhere,
  memoryLabel, memoryValueText, notesBeside, presentDisclosures, provenanceLabel, toolLabel,
} from "./present.js";
import { conversationLabel } from "./sheets.js";

describe("humanizeError", () => {
  it.each([
    "Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed",
    "TypeError: fetch failed", "connect ECONNREFUSED 127.0.0.1:8787", "net::ERR_INTERNET_DISCONNECTED",
  ])("rewords the transport error %j", (raw) => {
    expect(humanizeError(raw)).toBe("Couldn't reach the server.");
  });

  it("rewords a timeout", () => {
    expect(humanizeError("shipping.get_container: timed out after 4000ms"))
      .toBe("The server took too long to answer.");
  });

  it("leaves a message it does not recognise exactly as it came", () => {
    expect(humanizeError("container ZZZZ9999999 not found")).toBe("container ZZZZ9999999 not found");
    expect(humanizeError("  trimmed  ")).toBe("trimmed");
  });

  it("knows which messages are machine output", () => {
    expect(isTechnical("Failed to fetch")).toBe(true);
    expect(isTechnical("I couldn't reach the live shipping system (unavailable).")).toBe(false);
  });
});

describe("notesBeside", () => {
  it("does not repeat under an answer what the answer says", () => {
    const refusal = "no record type called \"Payroll\" that you can see";
    expect(notesBeside(`The application could not answer that: ${refusal}.`, [refusal, "Live data from the application."]))
      .toEqual(["Live data from the application."]);
  });
});

describe("disclosureTone", () => {
  it.each([
    "I couldn't reach the live shipping system (unavailable).",
    "Answered from cached data; it may be out of date.",
    "The shipping system has not synchronized yet.",
    "You are offline.",
  ])("treats %j as a caution", (text) => {
    expect(disclosureTone(text)).toBe("caution");
  });

  it("treats a plain statement of provenance as information", () => {
    expect(disclosureTone("Live data from shipping-service.")).toBe("info");
  });
});

describe("isRetryable", () => {
  it.each([
    "Failed to fetch", "shipping.get_container: timed out after 4000ms",
    "shipping circuit is open", "the shipping upstream is unavailable",
  ])("offers a retry for %j", (raw) => {
    expect(isRetryable(raw)).toBe(true);
  });

  it.each([
    "container ZZZZ9999999 not found", "policy denied: shipping:read", "invalid containerNo",
  ])("does not offer a retry for %j: asking again changes nothing", (raw) => {
    expect(isRetryable(raw)).toBe(false);
  });
});

describe("toolLabel", () => {
  it.each([
    ["container.lookup", "Container lookup"],
    ["shipping.container.lookup", "Container lookup"],
    ["shipping.vessel.get_schedule", "Vessel get schedule"],
    ["lookup", "Lookup"],
    ["a.b.container.lookup", "Container lookup"],
  ])("%s → %s", (name, label) => {
    expect(toolLabel(name)).toBe(label);
  });
});

describe("presentDisclosures", () => {
  it("drops a raw transport error that sits beside a plain sentence saying the same", () => {
    expect(presentDisclosures([
      "I couldn't reach the live shipping system (unavailable).", "Failed to fetch",
    ])).toEqual(["I couldn't reach the live shipping system (unavailable)."]);
  });

  it("keeps a raw error, translated, when it is the only note", () => {
    expect(presentDisclosures(["Failed to fetch"])).toEqual(["Couldn't reach the server."]);
  });

  it("says each note once, in order", () => {
    expect(presentDisclosures(["Cached data.", "Cached data.", " ", "Offline."]))
      .toEqual(["Cached data.", "Offline."]);
  });

  it("keeps the offline freshness note the e2e suite relies on", () => {
    expect(presentDisclosures(["The shipping system has not synchronized yet."]))
      .toEqual(["The shipping system has not synchronized yet."]);
  });

  it("returns nothing for nothing", () => {
    expect(presentDisclosures([])).toEqual([]);
  });
});

describe("lastIndexWhere", () => {
  it("finds the last match, or -1", () => {
    expect(lastIndexWhere([1, 2, 3, 2], (n) => n === 2)).toBe(3);
    expect(lastIndexWhere([1, 2, 3], (n) => n === 9)).toBe(-1);
    expect(lastIndexWhere([], () => true)).toBe(-1);
  });
});

describe("groupRepeats", () => {
  const key = (s: string): string => s[0] ?? "";

  it("collapses consecutive repeats into one entry with a count", () => {
    expect(groupRepeats(["a1", "a2", "b1", "a3"], key)).toEqual([
      { item: "a2", count: 2 }, { item: "b1", count: 1 }, { item: "a3", count: 1 },
    ]);
  });

  it("keeps the latest of a run, so the final attempt's result is the one shown", () => {
    expect(groupRepeats(["x-first", "x-last"], key)[0]?.item).toBe("x-last");
  });

  it("does not merge repeats that are separated by something else", () => {
    expect(groupRepeats(["a", "b", "a"], key).map((g) => g.count)).toEqual([1, 1, 1]);
  });

  it("handles no input", () => {
    expect(groupRepeats([], key)).toEqual([]);
  });
});

describe("conversationLabel", () => {
  it("names the channel in words and omits the normal 'open' status", () => {
    expect(conversationLabel({ channel: "chat", status: "open" })).toBe("Chat");
    expect(conversationLabel({ channel: "voice", status: "open" })).toBe("Voice");
  });

  it("shows a status that says something", () => {
    expect(conversationLabel({ channel: "chat", status: "closed" })).toBe("Chat · closed");
  });
});

describe("memory presentation", () => {
  it.each([
    ["entity_containerNo", "Container no"],
    ["common_topic", "Common topic"],
    ["organization", "Organization"],
    ["entity_", "entity_"],
  ])("labels %s as %s", (key, label) => {
    expect(memoryLabel(key)).toBe(label);
  });

  it("shows structures as JSON and never [object Object]", () => {
    expect(memoryValueText("abc")).toBe("abc");
    expect(memoryValueText({ n: 1 })).toBe('{"n":1}');
    expect(memoryValueText(null)).toBe("");
    expect(memoryValueText(42)).toBe("42");
  });
});

describe("provenance wording", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  it.each([
    ["2026-12-03T11:59:40Z", "just now"],
    ["2026-12-03T11:58:00Z", "2 min ago"],
    ["2026-12-03T09:00:00Z", "3 h ago"],
    ["2026-12-01T12:00:00Z", "2 d ago"],
    ["not a date", "time unknown"],
  ])("ages %s as %s", (iso, expected) => {
    expect(ageLabel(iso, now)).toBe(expected);
  });

  it("says kind, source and age in one line, and drops a missing source", () => {
    expect(provenanceLabel("live", "Terminal system", "2026-12-03T11:58:00Z", now))
      .toBe("Live · Terminal system · 2 min ago");
    expect(provenanceLabel("stale", undefined, "2026-12-03T09:00:00Z", now)).toBe("Stale · 3 h ago");
  });
});
