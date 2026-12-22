/**
 * OpenBot's page and the assistant's instructions: the page's one inline script (the theme, set
 * before the first paint) is allowed by its hash and nothing else, and the model is told to answer
 * only from the two products.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { inlineScriptHashes, pageHeaders } from "../static";
import { OUT_OF_SCOPE_REPLY, SYSTEM_PROMPT } from "../tools";

describe("the page's content security policy", () => {
  test("an inline script is allowed by its sha256, and a script file is not hashed", () => {
    const body = "document.documentElement.dataset.theme = 'light';";
    const html = `<!doctype html><script>${body}</script><script type="module" src="/chat/assets/a.js"></script>`;
    const hash = `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
    expect(inlineScriptHashes(html)).toEqual([hash]);
    const csp = pageHeaders(html)["content-security-policy"]!;
    expect(csp).toContain(`script-src 'self' ${hash}`);
    const scriptSrc = csp
      .split(";")
      .find((directive) => directive.trim().startsWith("script-src"))!;
    expect(scriptSrc).not.toContain("unsafe-inline");
  });

  test("a page with no inline script keeps script-src 'self' alone", () => {
    const csp = pageHeaders("<!doctype html><title>chat</title>")["content-security-policy"]!;
    expect(csp).toMatch(/script-src 'self'(;|$)/);
  });
});

describe("the assistant answers only from the application and its reports", () => {
  test("the scope rule comes first, with the exact reply for anything else", () => {
    const scope = SYSTEM_PROMPT.indexOf("Scope");
    expect(scope).toBeGreaterThan(-1);
    expect(scope).toBeLessThan(SYSTEM_PROMPT.indexOf("How to work"));
    expect(SYSTEM_PROMPT).toContain(
      `make no tool call and reply with exactly: "${OUT_OF_SCOPE_REPLY}"`
    );
    expect(SYSTEM_PROMPT).toContain("Never answer from your own knowledge");
  });

  test("the chat finds the record and the person works in the application's own form", () => {
    // Editing goes through search_records then open_record, adding through open_new_record; the
    // propose_* tools stay for when the person asks the assistant to make the change itself.
    expect(SYSTEM_PROMPT).toContain("find it with search_records and open it with open_record");
    expect(SYSTEM_PROMPT).toContain("call open_new_record for its type");
  });
});
