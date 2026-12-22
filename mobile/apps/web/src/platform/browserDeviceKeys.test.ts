import { describe, expect, it } from "vitest";
import { nullLogger } from "@lap/shared-kernel";
import { WebCryptoFieldCipher } from "@lap/local-store";
import { WebCryptoDeviceKeys, type CryptoKeyStore } from "./browserDeviceKeys.js";
import { openDeviceCipher } from "./deviceEncryption.js";

/** ADR-0015: a browser with no native key store still seals the person's data. */

function memoryStore(): CryptoKeyStore & { held: CryptoKey | undefined } {
  const store = {
    held: undefined as CryptoKey | undefined,
    get: async () => store.held,
    put: async (key: CryptoKey) => { store.held = key; },
    clear: async () => { store.held = undefined; },
  };
  return store;
}

describe("WebCryptoDeviceKeys", () => {
  it("makes a non-extractable key once and keeps it", async () => {
    const store = memoryStore();
    const key = await new WebCryptoDeviceKeys(store).cryptoKey();
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    expect(await new WebCryptoDeviceKeys(store).cryptoKey()).toBe(key);
  });

  it("never hands out raw key bytes", async () => {
    await expect(new WebCryptoDeviceKeys(memoryStore()).dataKey()).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("seals through WebCryptoFieldCipher, and a sealed value is not the plain text", async () => {
    const store = memoryStore();
    const keys = new WebCryptoDeviceKeys(store);
    const opened = await openDeviceCipher(keys, (k) => new WebCryptoFieldCipher(k), nullLogger);
    expect(opened.status).toBe("sealed");
    const sealed = await opened.cipher?.seal("Order 1042: Ada Lovelace", "aad");
    expect(sealed).toMatch(/^enc:v1:/);
    expect(sealed).not.toContain("Ada");
    // Another launch, same browser: the same key opens it.
    const again = new WebCryptoFieldCipher(new WebCryptoDeviceKeys(store));
    expect(await again.open(sealed ?? "", "aad")).toBe("Order 1042: Ada Lovelace");
  });

  it("destroy() makes every sealed value unreadable", async () => {
    const store = memoryStore();
    const keys = new WebCryptoDeviceKeys(store);
    const sealed = await new WebCryptoFieldCipher(keys).seal("secret", "aad");
    await keys.destroy();
    expect(store.held).toBeUndefined();
    await expect(new WebCryptoFieldCipher(new WebCryptoDeviceKeys(store)).open(sealed, "aad")).rejects.toBeDefined();
  });
});
