import {
  AppError, SEALED_PREFIX, isSealed,
  type DeviceKeyProvider, type FieldCipher,
} from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

const IV_BYTES = 12;
const KEY_BYTES = 32;

const toBase64 = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * ADR-0012 — AES-256-GCM through WebCrypto, so the same adapter runs in the Android WebView, a
 * browser and Node. A fresh random 96-bit IV per value (never reused under one key), and the AAD
 * authenticates where the value belongs. Envelope: `enc:v1:<iv>:<ciphertext+tag>`, base64.
 */
export class WebCryptoFieldCipher implements FieldCipher {
  private key: Promise<CryptoKey> | undefined;

  constructor(private readonly keys: DeviceKeyProvider, private readonly timeoutMs = 5_000) {}

  private importKey(): Promise<CryptoKey> {
    this.key ??= (async () => {
      const held = this.keys.cryptoKey;
      if (held !== undefined) {
        // ADR-0015: a browser key that cannot be exported is used as it is.
        return withTimeout(() => held.call(this.keys), this.timeoutMs, "device key");
      }
      const raw = await withTimeout(() => this.keys.dataKey(), this.timeoutMs, "device key");
      if (raw.length !== KEY_BYTES) {
        throw AppError.of("internal", "device data key must be 32 bytes", { invariant: "I-9" });
      }
      return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    })().catch((e: unknown) => {
      this.key = undefined;   // a failure to get the key is retried, not cached
      throw e;
    });
    return this.key;
  }

  async seal(plain: string, aad: string): Promise<string> {
    const key = await this.importKey();
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
      key, new TextEncoder().encode(plain),
    );
    return `${SEALED_PREFIX}${toBase64(iv)}:${toBase64(new Uint8Array(ct))}`;
  }

  async open(stored: string, aad: string): Promise<string> {
    if (!isSealed(stored)) return stored;   // written before encryption was enabled
    const [iv, ct] = stored.slice(SEALED_PREFIX.length).split(":");
    if (iv === undefined || ct === undefined) {
      throw AppError.of("internal", "malformed sealed value", { invariant: "I-9" });
    }
    const key = await this.importKey();
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(iv), additionalData: new TextEncoder().encode(aad) },
        key, fromBase64(ct),
      );
      return new TextDecoder().decode(plain);
    } catch {
      // Wrong key (after a wipe or restore), a tampered value or one moved to another row.
      throw AppError.of("internal", "stored value cannot be decrypted", { invariant: "I-9" });
    }
  }
}

/** JSON column: the stored form of `value` is the envelope as a JSON string. */
export async function sealJson(
  cipher: FieldCipher | undefined, value: unknown, aad: string,
): Promise<unknown> {
  if (cipher === undefined) return value;
  return cipher.seal(JSON.stringify(value ?? null), aad);
}

export async function openJson(
  cipher: FieldCipher | undefined, stored: unknown, aad: string,
): Promise<unknown> {
  if (!isSealed(stored)) return stored;
  if (cipher === undefined) {
    throw AppError.of("unavailable", "data is encrypted and no device key is available", {
      invariant: "I-13",
    });
  }
  return JSON.parse(await cipher.open(stored, aad)) as unknown;
}

export async function sealText(
  cipher: FieldCipher | undefined, text: string, aad: string,
): Promise<string> {
  return cipher === undefined ? text : cipher.seal(text, aad);
}

export async function openText(
  cipher: FieldCipher | undefined, stored: string, aad: string,
): Promise<string> {
  if (!isSealed(stored)) return stored;
  if (cipher === undefined) {
    throw AppError.of("unavailable", "data is encrypted and no device key is available", {
      invariant: "I-13",
    });
  }
  return cipher.open(stored, aad);
}
