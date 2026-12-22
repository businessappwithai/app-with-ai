/**
 * ADR-0012 — encryption of sensitive device columns at rest.
 *
 * A port, so the domain never sees a crypto SDK (I-1). `seal` returns a self-describing envelope;
 * `open` returns plaintext for an envelope and passes any other string through unchanged, which is
 * what lets a database written before encryption was switched on keep working until it is migrated.
 * `aad` binds a ciphertext to where it lives: an envelope copied into another row fails to open.
 */
export interface FieldCipher {
  seal(plain: string, aad: string): Promise<string>;
  open(stored: string, aad: string): Promise<string>;
}

export const SEALED_PREFIX = "enc:v1:";

export function isSealed(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(SEALED_PREFIX);
}

/**
 * Which synced columns are sensitive, and what each is bound to. Single-sourced here so the sync
 * writer and the repositories that read the column cannot disagree (a mismatch would make every
 * row unreadable). Returns undefined for a column that is stored as-is.
 */
export function protectedColumnAad(
  table: string, column: string, row: Readonly<Record<string, unknown>>,
): string | undefined {
  if (table === "agent_memory" && column === "value") {
    return `agent_memory.value:${String(row["tenant_id"])}`;
  }
  if (table === "local_business_cache" && column === "payload") {
    return `local_business_cache.payload:${String(row["tenant_id"])}:${String(row["key"])}`;
  }
  return undefined;
}

/** The device can hold the key or not (a browser without a native key store, a wiped phone). */
export interface DeviceKeyProvider {
  /**
   * The 32-byte data key. Rejects with `unavailable` when the device cannot supply one — and
   * always, for a provider whose key cannot leave its store (see `cryptoKey`).
   */
  dataKey(): Promise<Uint8Array>;
  /**
   * ADR-0015 (ADR-0012 addendum): a non-extractable AES-GCM key, for a browser with no native key
   * store. When present it is used instead of `dataKey`, so the raw key never exists in script.
   */
  cryptoKey?(): Promise<CryptoKey>;
  /** Remote wipe / sign-out: destroys the key, which makes every sealed value unreadable. */
  destroy(): Promise<void>;
}
