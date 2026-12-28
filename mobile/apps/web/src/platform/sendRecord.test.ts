import { describe, expect, it } from "vitest";
import { AppError } from "@lap/agent-domain";
import { TEST_AGENT, TEST_TENANT, TestRemoteAgentStore } from "@lap/agent-domain/testing";
import { findRecipients, finishReceived, sendRecord } from "./sendRecord.js";

/** ADR-0021: Send and Mark as done, through the RemoteAgentStore port's fake. */

const SCOPE = { tenantId: TEST_TENANT, agentId: TEST_AGENT };
const TARGET = { entity: "Patient", id: "p-1", title: "Mary Johnson" };
const live = (data: Record<string, unknown>) => ({
  source: "appwithai-service", retrievedAt: "2026-12-28T10:00:00Z", authority: "live_service" as const, data,
});

describe("sending a record", () => {
  it("reads who it may go to, leaving out what it cannot name", async () => {
    const remote = new TestRemoteAgentStore();
    remote.live = live({ roles: [{ key: "nurse", name: "Nurse", people: 2 }, { key: "x" }], people: [{ id: "u-2", name: "Bob" }, null], more: true });
    const result = await findRecipients(remote, SCOPE, TARGET, " bo ");
    expect(remote.requests[0]).toMatchObject({ operation: "send_recipients", arguments: { entity: "Patient", id: "p-1", search: "bo" } });
    expect(remote.updates).toEqual([]);
    expect(result.ok && result.value).toEqual({
      roles: [{ key: "nurse", name: "Nurse", people: 2 }], people: [{ id: "u-2", name: "Bob", roles: [] }], more: true,
    });
  });

  it("sends to a person or a role on the save path, a blank note left out", async () => {
    const remote = new TestRemoteAgentStore();
    remote.live = live({ sentTo: "Bob" });
    const result = await sendRecord(remote, SCOPE, TARGET, { kind: "person", id: "u-2", name: "Bob" }, " Please check ");
    expect(result.ok && result.value).toBe("Bob");
    await sendRecord(remote, SCOPE, TARGET, { kind: "role", key: "nurse", name: "Nurse" }, "  ");
    expect(remote.requests).toEqual([]);
    expect(remote.updates.map((u) => u.arguments)).toEqual([
      { entity: "Patient", id: "p-1", to: "u-2", note: "Please check" },
      { entity: "Patient", id: "p-1", toRole: "nurse" },
    ]);
  });

  it("finishes one, and passes on a refusal", async () => {
    const remote = new TestRemoteAgentStore();
    remote.live = live({});
    expect(await finishReceived(remote, SCOPE, TARGET)).toEqual({ ok: true, value: TARGET });
    expect(remote.updates[0]).toMatchObject({ operation: "finish_received", arguments: { entity: "Patient", id: "p-1" } });
    remote.failWith = AppError.of("policy_denied", "This record is closed.");
    const refused = await finishReceived(remote, SCOPE, TARGET);
    expect(!refused.ok && refused.error.message).toBe("This record is closed.");
  });
});
