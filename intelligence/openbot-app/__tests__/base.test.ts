/**
 * The one rule that moves OpenBot's absolute API addresses under the base path it is served at, and
 * the one list of what of OpenBot this deployment offers.
 */
import { describe, expect, test } from "bun:test";
import { basePrefix, underBase } from "../appwithai/base";
import { CONTROLS_OUT_OF_SCOPE, inScopeNavigation, inScopePath } from "../appwithai/scope";

const page = { href: "http://localhost:4080/chat/channel/abc", host: "localhost:4080" };

describe("underBase", () => {
  test("the base prefix drops its trailing slash", () => {
    expect(basePrefix("/chat/")).toBe("/chat");
    expect(basePrefix("/")).toBe("");
  });

  test("a relative /api address on this host is moved under the base, and stays relative", () => {
    expect(underBase("/api/v2/organizations/default/deployment", "/chat/", page)).toBe(
      "/chat/api/v2/organizations/default/deployment"
    );
    expect(underBase("/api", "/chat/", page)).toBe("/chat/api");
    expect(underBase("/api/copilotkit?x=1#y", "/chat/", page)).toBe("/chat/api/copilotkit?x=1#y");
  });

  test("an absolute address on this host keeps its scheme, including a socket's", () => {
    expect(underBase("http://localhost:4080/api/auth/get-session", "/chat/", page)).toBe(
      "http://localhost:4080/chat/api/auth/get-session"
    );
    expect(underBase("ws://localhost:4080/api/v2/events", "/chat/", page)).toBe(
      "ws://localhost:4080/chat/api/v2/events"
    );
  });

  test("anything else is left alone", () => {
    for (const url of [
      "/chat/api/v2/x", // already under the base
      "/apis/x", // not /api
      "/assets/index.js",
      "https://example.com/api/x", // another host
      "data:text/plain,api",
    ]) {
      expect(underBase(url, "/chat/", page)).toBe(url);
    }
    expect(underBase("/api/x", "/", page)).toBe("/api/x"); // served at the root
  });
});

describe("what of OpenBot is offered", () => {
  test("navigation keeps Memory only", () => {
    const ids = [
      "memory",
      "bots",
      "agents",
      "routines",
      "skills",
      "connections",
      "settings",
      "admin",
      "teams",
    ];
    expect(ids.filter((id) => inScopeNavigation({ id }))).toEqual(["memory"]);
  });

  test("a conversation's addresses are open, every other screen is not", () => {
    for (const path of [
      "/",
      "",
      "/channel/new",
      "/channel/abc",
      "/start/abc",
      "/memory",
      "/onboarding",
    ]) {
      expect(inScopePath(path)).toBe(true);
    }
    for (const path of [
      "/agents",
      "/bots",
      "/bots/default/skills",
      "/routines",
      "/connections",
      "/skills",
      "/settings",
      "/admin/audit",
      "/teams",
      "/browser",
      "/capabilities",
      "/start/a/b",
    ]) {
      expect(inScopePath(path)).toBe(false);
    }
  });

  test("the composer's attachment, voice, computer and Bot controls are hidden", () => {
    for (const name of [
      "Attach a file",
      "Dictate a message",
      "Open Computer",
      "This conversation's Bot",
    ]) {
      expect(CONTROLS_OUT_OF_SCOPE.some((selector) => selector.includes(name))).toBe(true);
    }
  });
});
