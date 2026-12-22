import { AppError, type DeviceKeyProvider, type FieldCipher } from "@lap/agent-domain";
import type { Logger } from "@lap/shared-kernel";

/**
 * ADR-0012 — what the device can promise about data at rest.
 *
 * `sealed`: a key was obtained and sensitive columns are encrypted. `unsealed`: this runtime has no
 * native key store (a browser) so nothing is encrypted, which is expected in development.
 * `unavailable`: the shell has a key store but it failed to produce a key, which is a fault the
 * user should be able to see rather than a silent downgrade.
 */
export type DeviceEncryption = "sealed" | "unsealed" | "unavailable";

export async function openDeviceCipher(
  keys: DeviceKeyProvider | undefined,
  makeCipher: (keys: DeviceKeyProvider) => FieldCipher,
  logger: Logger,
): Promise<{ cipher?: FieldCipher; status: DeviceEncryption }> {
  if (keys === undefined) {
    logger.info("no native key store: data is stored unsealed on this device");
    return { status: "unsealed" };
  }
  try {
    // Fail now, at launch, not on the first write.
    if (keys.cryptoKey !== undefined) await keys.cryptoKey();
    else await keys.dataKey();
    return { cipher: makeCipher(keys), status: "sealed" };
  } catch (e) {
    logger.error("the device key store did not supply a key: data is stored unsealed", {
      error: AppError.from(e).message,
    });
    return { status: "unavailable" };
  }
}

/**
 * Remote wipe and sign-out (ADR-0012). Destroying the key first is what matters: it makes every
 * sealed value unreadable even if deleting the database below is interrupted. Then the on-device
 * databases are deleted. Returns what was done so the caller can report a partial wipe honestly.
 */
export async function wipeDeviceData(
  keys: DeviceKeyProvider | undefined,
  indexedDb: Pick<IDBFactory, "databases" | "deleteDatabase"> | undefined,
  databaseName: string,
): Promise<{ keyDestroyed: boolean; databasesDeleted: string[] }> {
  let keyDestroyed = false;
  if (keys !== undefined) {
    await keys.destroy();
    keyDestroyed = true;
  }
  const deleted: string[] = [];
  if (indexedDb !== undefined) {
    const all = await indexedDb.databases();
    for (const db of all) {
      if (db.name !== undefined && db.name.includes(databaseName)) {
        await new Promise<void>((resolve, reject) => {
          const req = indexedDb.deleteDatabase(db.name as string);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error ?? new Error("could not delete database"));
          req.onblocked = () => resolve();   // an open connection delays the delete; the key is already gone
        });
        deleted.push(db.name);
      }
    }
  }
  return { keyDestroyed, databasesDeleted: deleted };
}

export interface SignOutParts {
  auth: { signOut(): Promise<void> } | undefined;
  keys: DeviceKeyProvider | undefined;
  indexedDb: Pick<IDBFactory, "databases" | "deleteDatabase"> | undefined;
  /** Closes the open database first; an open connection would block the delete. */
  closeDatabase: () => Promise<void>;
  databaseName: string;
}

export interface SignOutReport {
  signedOut: boolean;
  keyDestroyed: boolean;
  databasesDeleted: string[];
  /** What failed, in words, so a partial wipe is never reported as a clean one. */
  problems: string[];
}

/**
 * Sign-out and remote wipe are one operation (ADR-0012, ADR-0013): a phone that is handed back or
 * reported lost must end with no session, no key and no database. Every step runs even if an
 * earlier one fails, because the later steps matter more than the earlier ones: losing the network
 * must not leave the data readable. The order is session, then key, then data.
 */
export async function signOutAndWipe(parts: SignOutParts): Promise<SignOutReport> {
  const report: SignOutReport = { signedOut: false, keyDestroyed: false, databasesDeleted: [], problems: [] };
  try {
    if (parts.auth !== undefined) await parts.auth.signOut();
    report.signedOut = parts.auth !== undefined;
  } catch (e) {
    report.problems.push(`sign-out: ${AppError.from(e).message}`);
  }
  try {
    await parts.closeDatabase();
  } catch (e) {
    report.problems.push(`close database: ${AppError.from(e).message}`);
  }
  try {
    const wiped = await wipeDeviceData(parts.keys, parts.indexedDb, parts.databaseName);
    report.keyDestroyed = wiped.keyDestroyed;
    report.databasesDeleted = wiped.databasesDeleted;
  } catch (e) {
    report.problems.push(`wipe: ${AppError.from(e).message}`);
    // The key may still have been destroyed before the delete failed; try it on its own.
    try {
      await parts.keys?.destroy();
      report.keyDestroyed = parts.keys !== undefined;
    } catch (inner) {
      report.problems.push(`destroy key: ${AppError.from(inner).message}`);
    }
  }
  return report;
}
