import { describe, expect, test } from "bun:test";
import { toSourceItem } from "../imap";

const header = (extra: string) =>
  [
    "From: AP Team <AP@Supplier.example>",
    "To: intake@example.test",
    "Subject: Weekly report",
    "Date: Mon, 21 Dec 2026 08:00:00 +0000",
    extra,
  ]
    .filter(Boolean)
    .join("\r\n");

describe("toSourceItem", () => {
  test("a plain message becomes text, an address and a stable reference", async () => {
    const raw = Buffer.from(
      `${header("Message-ID: <abc@supplier.example>\r\nContent-Type: text/plain; charset=utf-8")}\r\n\r\nRun it every Monday.\r\n\r\n\r\n\r\nThanks`
    );
    const item = await toSourceItem(raw, 7, "42");
    expect(item.sender).toBe("ap@supplier.example");
    expect(item.subject).toBe("Weekly report");
    expect(item.text).toBe("Run it every Monday.\n\nThanks");
    expect(item.sourceRef).toBe("msgid:<abc@supplier.example>");
    expect(item.uid).toBe(7);
    expect((await toSourceItem(raw, 9, "43")).sourceRef).toBe(item.sourceRef);
    expect((await toSourceItem(raw, 9, "43")).payloadHash).toBe(item.payloadHash);
  });

  test("a message with no Message-ID is referenced by mailbox generation and uid", async () => {
    const raw = Buffer.from(`${header("Content-Type: text/plain")}\r\n\r\nhello`);
    expect((await toSourceItem(raw, 7, "42")).sourceRef).toBe("uid:42:7");
  });

  test("an HTML-only message is read as its text, without scripts", async () => {
    const raw = Buffer.from(
      `${header("Message-ID: <h@x>\r\nContent-Type: text/html; charset=utf-8")}\r\n\r\n<p>Cron: <b>0 8 * * 1</b></p><script>bad()</script>`
    );
    const item = await toSourceItem(raw, 1, "1");
    expect(item.text).toContain("0 8 * * 1");
    expect(item.text).not.toContain("bad()");
  });
});
