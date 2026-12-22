import { describe, expect, it } from "vitest";
import { bearerHeader } from "./index.js";

describe("bearerHeader (§89)", () => {
  it("sends no header when there is no provider (AUTH_MODE=dev)", async () => {
    expect(await bearerHeader(undefined)).toEqual({});
  });

  it("builds an Authorization header from the provider's current token", async () => {
    expect(await bearerHeader(async () => "abc.def.ghi")).toEqual({
      authorization: "Bearer abc.def.ghi",
    });
  });

  it("asks the provider every time, because access tokens expire", async () => {
    let n = 0;
    const provider = async () => `token-${(n += 1)}`;
    expect((await bearerHeader(provider)).authorization).toBe("Bearer token-1");
    expect((await bearerHeader(provider)).authorization).toBe("Bearer token-2");
  });

  it.each([[undefined], [""]])("sends no header when the provider has nothing (%j)", async (value) => {
    expect(await bearerHeader(async () => value)).toEqual({});
  });

  it("reports a failing provider as unauthorized, keeping the cause (I-7)", async () => {
    const boom = new Error("not logged in");
    await expect(bearerHeader(async () => { throw boom; }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7", cause: boom });
  });

  it("does not wait forever on a provider that hangs (I-9)", async () => {
    await expect(bearerHeader(() => new Promise<string>(() => {}), 25))
      .rejects.toMatchObject({ kind: "unauthorized" });
  });
});
