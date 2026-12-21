import { describe, expect, test } from "bun:test";
import {
  htmlToText,
  itemIdempotencyKey,
  normalizeText,
  senderAddress,
  senderAllowed,
  signBody,
  verifySignature,
} from "../text";

describe("senders", () => {
  test("an address is read out of a display name, lower-cased", () => {
    expect(senderAddress('"AP Team" <AP@Supplier.example>')).toBe("ap@supplier.example");
    expect(senderAddress("ap@supplier.example")).toBe("ap@supplier.example");
    expect(senderAddress("no address here")).toBeNull();
    expect(senderAddress(null)).toBeNull();
  });

  test("an entry is an address or a whole domain, and an empty list admits nobody", () => {
    expect(senderAllowed("ap@supplier.example", ["ap@supplier.example"])).toBe(true);
    expect(senderAllowed("other@supplier.example", ["ap@supplier.example"])).toBe(false);
    expect(senderAllowed("other@supplier.example", ["@supplier.example"])).toBe(true);
    expect(senderAllowed("x@evil-supplier.example", ["@supplier.example"])).toBe(false);
    expect(senderAllowed("ap@supplier.example", [])).toBe(false);
    expect(senderAllowed(null, ["@supplier.example"])).toBe(false);
  });
});

describe("text", () => {
  test("line breaks and control characters are normalised and the length is capped", () => {
    expect(normalizeText("a\r\nb\u0000\n\n\n\nc  \n")).toBe("a\nb\n\nc");
    expect(normalizeText("x".repeat(50), 10)).toHaveLength(10);
  });

  test("markup is reduced to its text, scripts included", () => {
    const text = htmlToText("<style>p{}</style><p>Run it &amp; send</p><script>steal()</script><p>Monday</p>");
    expect(text).toContain("Run it & send");
    expect(text).toContain("Monday");
    expect(text).not.toContain("steal");
    expect(text).not.toContain("<");
  });
});

describe("signatures and keys", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const body = JSON.stringify({ name: "Weekly sales" });

  test("the signature of the body as received verifies, and nothing else does", () => {
    expect(verifySignature(secret, body, signBody(secret, body))).toBe(true);
    expect(verifySignature(secret, `${body} `, signBody(secret, body))).toBe(false);
    expect(verifySignature("another-secret-of-sufficient-length-1", body, signBody(secret, body))).toBe(false);
    expect(verifySignature(secret, body, null)).toBe(false);
    expect(verifySignature(secret, body, "sha256=00")).toBe(false);
  });

  test("the idempotency key is the same for the same item and differs for any change", () => {
    const key = itemIdempotencyKey("def", "msg-1", "hash");
    expect(key).toBe(itemIdempotencyKey("def", "msg-1", "hash"));
    expect(key).not.toBe(itemIdempotencyKey("def", "msg-2", "hash"));
    expect(key).not.toBe(itemIdempotencyKey("def", "msg-1", "other"));
    expect(key).not.toBe(itemIdempotencyKey("de", "fmsg-1", "hash"));
  });
});
