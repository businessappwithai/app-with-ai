/**
 * Each `requestState` is accepted once. Verifying the signature says the handle is genuine;
 * it cannot say it has not been used. The nonce row is the claim: one INSERT that either
 * creates it (this leg owns the handle) or finds it (someone already used it).
 */

import { getDb } from "@/lib/db/config";

export interface NonceStore {
  /** True the first time a nonce is presented, false every time after. */
  claim(nonce: string, expiresAt: number): Promise<boolean>;
}

export const databaseNonceStore: NonceStore = {
  async claim(nonce, expiresAt) {
    const db = getDb();
    // Rows whose handle could no longer verify are of no use; dropping them here keeps the
    // table the size of one TTL's traffic without a job of its own.
    await db.deleteFrom("mcp_state_nonces").where("expires_at", "<", Date.now()).execute();
    const inserted = await db
      .insertInto("mcp_state_nonces")
      .values({ nonce, expires_at: expiresAt })
      .onConflict((conflict) => conflict.column("nonce").doNothing())
      .returning("nonce")
      .executeTakeFirst();
    return inserted !== undefined;
  },
};
