import { describe, expect, it, vi } from "vitest";
import { TestDeviceKeyProvider, TestFieldCipher } from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { openDeviceCipher, signOutAndWipe, wipeDeviceData } from "./deviceEncryption.js";

describe("openDeviceCipher", () => {
  it("is sealed when the key store supplies a key", async () => {
    const r = await openDeviceCipher(new TestDeviceKeyProvider(), () => new TestFieldCipher(), nullLogger);
    expect(r.status).toBe("sealed");
    expect(r.cipher).toBeDefined();
  });

  it("is unsealed, not failed, in a browser with no key store", async () => {
    const r = await openDeviceCipher(undefined, () => new TestFieldCipher(), nullLogger);
    expect(r).toEqual({ status: "unsealed" });
  });

  it("is unavailable, and still boots, when the key store fails", async () => {
    const keys = new TestDeviceKeyProvider();
    await keys.destroy();
    const r = await openDeviceCipher(keys, () => new TestFieldCipher(), nullLogger);
    expect(r.status).toBe("unavailable");
    expect(r.cipher).toBeUndefined();
  });
});

describe("wipeDeviceData", () => {
  const fakeIdb = (names: string[]) => {
    const deleted: string[] = [];
    return {
      deleted,
      idb: {
        databases: async () => names.map((name) => ({ name, version: 1 })),
        deleteDatabase: (name: string) => {
          deleted.push(name);
          const req = {} as IDBOpenDBRequest;
          setTimeout(() => req.onsuccess?.(new Event("success")), 0);
          return req;
        },
      },
    };
  };

  it("destroys the key first and deletes only this app's databases", async () => {
    const keys = new TestDeviceKeyProvider();
    const { idb, deleted } = fakeIdb(["/pglite/lap-agent", "other-app"]);
    const r = await wipeDeviceData(keys, idb, "lap-agent");
    expect(keys.destroyed).toBe(true);
    expect(r).toEqual({ keyDestroyed: true, databasesDeleted: ["/pglite/lap-agent"] });
    expect(deleted).toEqual(["/pglite/lap-agent"]);
  });

  it("still destroys the key when there is no database to delete", async () => {
    const keys = new TestDeviceKeyProvider();
    const r = await wipeDeviceData(keys, undefined, "lap-agent");
    expect(r).toEqual({ keyDestroyed: true, databasesDeleted: [] });
    expect(keys.destroyed).toBe(true);
  });

  it("reports honestly when there was no key to destroy", async () => {
    const r = await wipeDeviceData(undefined, undefined, "lap-agent");
    expect(r.keyDestroyed).toBe(false);
  });

  it("a key that is destroyed cannot be read back", async () => {
    const keys = new TestDeviceKeyProvider();
    const spy = vi.spyOn(keys, "destroy");
    await wipeDeviceData(keys, undefined, "x");
    expect(spy).toHaveBeenCalledOnce();
    await expect(keys.dataKey()).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("signOutAndWipe", () => {
  const order: string[] = [];
  const parts = (over: Partial<Parameters<typeof signOutAndWipe>[0]> = {}) => {
    order.length = 0;
    const keys = new TestDeviceKeyProvider();
    const destroy = keys.destroy.bind(keys);
    keys.destroy = async () => { order.push("key"); await destroy(); };
    return {
      keys,
      args: {
        auth: { signOut: async () => { order.push("session"); } },
        keys,
        indexedDb: undefined,
        closeDatabase: async () => { order.push("close"); },
        databaseName: "lap-agent",
        ...over,
      },
    };
  };

  it("ends the session, closes the database, then destroys the key", async () => {
    const { args, keys } = parts();
    const r = await signOutAndWipe(args);
    expect(order).toEqual(["session", "close", "key"]);
    expect(r).toMatchObject({ signedOut: true, keyDestroyed: true, problems: [] });
    expect(keys.destroyed).toBe(true);
  });

  it("still destroys the key when the issuer cannot be reached or the database will not close", async () => {
    const { args, keys } = parts({
      auth: { signOut: async () => { throw new Error("offline"); } },
      closeDatabase: async () => { throw new Error("busy"); },
    });
    const r = await signOutAndWipe(args);
    expect(keys.destroyed).toBe(true);
    expect(r.signedOut).toBe(false);
    expect(r.problems.join(" ")).toContain("offline");
    expect(r.problems.join(" ")).toContain("busy");
  });

  it("reports a failed delete as a problem, never as a clean wipe, and still destroys the key", async () => {
    const idb = {
      databases: async () => { throw new Error("denied"); },
      deleteDatabase: () => ({}) as IDBOpenDBRequest,
    };
    const { args, keys } = parts({ indexedDb: idb });
    const r = await signOutAndWipe(args);
    expect(r.problems.join(" ")).toContain("denied");
    expect(keys.destroyed).toBe(true);
    expect(r.keyDestroyed).toBe(true);
  });

  it("works with no session and no key store, as in a browser", async () => {
    const r = await signOutAndWipe({ auth: undefined, keys: undefined, indexedDb: undefined, closeDatabase: async () => undefined, databaseName: "x" });
    expect(r).toEqual({ signedOut: false, keyDestroyed: false, databasesDeleted: [], problems: [] });
  });
});
