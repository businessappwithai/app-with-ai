import { AppError, type DeviceKeyProvider } from "@lap/agent-domain";

/**
 * ADR-0015 (an addendum to ADR-0012) — a device key for a plain browser.
 *
 * The phone web app of an AppWithAI deployment runs in a browser with no Android Keystore, where
 * `openDeviceCipher` would otherwise leave the person's cached records unsealed in IndexedDB. This
 * provider generates a non-extractable AES-256-GCM key with WebCrypto and keeps the `CryptoKey`
 * object (not its bytes) in IndexedDB: script can use it but never read it.
 *
 * What it does not do, recorded in the ADR: the key lives in the same browser profile as the data,
 * so it protects against reading the IndexedDB files off the disk and against another origin, not
 * against code running on this origin or someone who controls the unlocked profile. Sign-out (and a
 * session the application refuses) destroys it, which makes every sealed value unreadable.
 */
export interface CryptoKeyStore {
  get(): Promise<CryptoKey | undefined>;
  put(key: CryptoKey): Promise<void>;
  clear(): Promise<void>;
}

export class WebCryptoDeviceKeys implements DeviceKeyProvider {
  private key: Promise<CryptoKey> | undefined;

  constructor(private readonly store: CryptoKeyStore = indexedDbKeyStore()) {}

  dataKey(): Promise<Uint8Array> {
    return Promise.reject(AppError.of("unavailable", "the browser device key cannot be exported", {
      invariant: "I-12",
    }));
  }

  cryptoKey(): Promise<CryptoKey> {
    this.key ??= (async () => {
      const held = await this.store.get();
      if (held !== undefined) return held;
      const fresh = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
      );
      await this.store.put(fresh);
      return fresh;
    })().catch((e: unknown) => {
      this.key = undefined;
      throw AppError.from(e, "unavailable");
    });
    return this.key;
  }

  async destroy(): Promise<void> {
    this.key = undefined;
    await this.store.clear();
  }
}

const DB = "lap-device-key";
const STORE = "keys";
const ENTRY = "data";

/** The key's home: its own IndexedDB database, so wiping the data databases never orphans it. */
export function indexedDbKeyStore(factory: IDBFactory | undefined = globalThis.indexedDB): CryptoKeyStore {
  const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
    if (factory === undefined) {
      reject(AppError.of("unavailable", "this browser has no IndexedDB"));
      return;
    }
    const req = factory.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("could not open the key store"));
  });
  const run = async <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = op(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error ?? new Error("key store request failed"));
      });
    } finally {
      db.close();
    }
  };
  return {
    get: () => run<CryptoKey | undefined>("readonly", (s) => s.get(ENTRY)),
    put: async (key) => { await run("readwrite", (s) => s.put(key, ENTRY)); },
    clear: async () => {
      if (factory === undefined) return;
      await new Promise<void>((resolve, reject) => {
        const req = factory.deleteDatabase(DB);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error("could not delete the key store"));
        req.onblocked = () => resolve();
      });
    },
  };
}
