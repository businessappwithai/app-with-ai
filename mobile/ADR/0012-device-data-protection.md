# ADR-0012: Sensitive device columns are sealed with a Keystore-held key
Date: 2026-12-02
Status: accepted (implemented; Keystore behavior unverified on a device)

## Context
The device holds a real PostgreSQL (PGlite) in the WebView's IndexedDB, with the user's
conversations, the agent's memory of callers and a cache of live business data. PGlite has no
equivalent of SQLCipher, so nothing is encrypted by the database. The roadmap offered three
options: (a) app-level encryption of sensitive columns, (b) an encrypted VFS for PGlite, (c) rely on
Android file-based encryption (FBE) plus destroying a key on remote wipe.

FBE protects a powered-off phone. It does nothing against a backup extraction, a rooted device, or a
forensic copy taken while the user is unlocked, which is exactly what a lost or stolen business phone
risks. An encrypted VFS means forking the storage layer of a pinned dependency and a performance cost
on every page, with no way to measure it here.

## Decision
1. **FBE is the floor, and backups are closed.** `android:allowBackup="false"` and
   `data_extraction_rules.xml` exclude every domain from cloud backup and device transfer.
2. **Sensitive columns are sealed at the application layer** (option a): `agent_memory.value`,
   `conversation_turn.content`, `local_business_cache.payload` and `sync_queue.payload`. The domain
   defines a `FieldCipher` port and a `DeviceKeyProvider`; `WebCryptoFieldCipher` (in `local-store`)
   is AES-256-GCM with a fresh random 96-bit IV per value and the column's identity as AAD, so a
   sealed value copied to another row or tenant fails to open. Envelope: `enc:v1:<iv>:<ct+tag>`.
3. **The key is Keystore-wrapped.** `DeviceKeyStore` (Kotlin) generates a random 32-byte data key,
   wraps it with a non-exportable AES-GCM key in the Android Keystore and stores only the wrapped
   form. The bridge hands the data key to the WebView once per launch (`deviceKey()`); WebCrypto holds
   it as a non-extractable `CryptoKey`. Per-value bridge calls were rejected: a JNI round trip per
   column would dominate a recall.
4. **Sealing happens at the three places that write these columns**: the repositories, the sync
   writer (rows arrive from the server in the clear and are sealed before they reach the database)
   and the outbox. Reads open them, including the vector-recall path that bypasses the repositories.
5. **Failure is a mode, not an error (I-13).** No bridge (a browser) means `unsealed`; a key store that
   cannot supply a key means `unavailable`. Both start the app and are reported on `DeviceContext`.
   A sealed row read without a key is `unavailable`; a sealed row that fails authentication is
   `internal` (wrong key, tampering, or a row moved elsewhere).
6. **Existing plaintext keeps working.** `open` passes a value without the envelope prefix through, so
   turning encryption on needs no migration to remain readable; rows become sealed when next written.
7. **Remote wipe** destroys the key first (`wipeDeviceKey`), then deletes the app's IndexedDB
   databases. The key destruction alone makes sealed values unreadable.

## Not covered (stated, not hidden)
- Keys, ids, timestamps, `memory_embedding` vectors and knowledge chunks are not sealed. Embeddings
  are derived from memory text and can leak some of it; sealing them would break vector search.
  Memory *keys* such as `entity_containerNo` reveal what kind of fact is held.
- `conversation_turn.metadata` and `conversation.summary` are not sealed. Revisit if tools begin
  writing personal data there.
- A device that is unlocked and compromised at runtime exposes the in-memory key. This protects data
  at rest, not a live attacker.
- Rows written before this change are sealed by `sealExistingRows` at launch, at most 2,000 per launch and 10 s, so a large history finishes over several launches. Until then they are plaintext.
- `AndroidKeystoreWrapper` has never run: Robolectric has no `AndroidKeyStore` provider. The lifecycle
  (create once, survive restart, destroy, degrade, tamper) runs against a JCE wrapper. Hardware
  backing, `KeyGenParameterSpec` acceptance and key invalidation on lock-screen change need a device.
- Wipe is user-initiated ("Sign out and erase this device" in the agent sheet: session, then key, then database; every step runs even if an earlier one fails). No MDM or server-pushed wipe trigger exists.
- Whether PGlite's IndexedDB database name matches the one `wipeDeviceData` filters on is assumed.

## Consequences
Sealing costs one AES-GCM operation per sensitive value, which is microseconds in WebCrypto; it has
not been measured on a phone (ADR-0001's 2 GB budget remains open). SQL can no longer filter or sort
on a sealed column, so none of the sealed columns may be used in a predicate.

## Addendum (2026-12-03, ADR-0015): a browser with no native key store
The phone web app of an AppWithAI deployment runs in a plain browser, where this ADR left data
unsealed. In `AUTH_MODE=appwithai` the device now seals under `WebCryptoDeviceKeys`
(`apps/web/src/platform/browserDeviceKeys.ts`): a non-extractable AES-256-GCM `CryptoKey`, generated
by WebCrypto and kept as an object in its own IndexedDB database (`lap-device-key`). Script can use
it and cannot read its bytes; the port gained an optional `cryptoKey()` for this, which
`WebCryptoFieldCipher` prefers over `dataKey()`. Sign-out, a session the server refuses, and a
different person signing in destroy it before the data is deleted.

What it does not give, stated: the key lives in the same browser profile as the data. It protects
against reading the IndexedDB files off the disk and against other origins, not against code running
on this origin or someone with the unlocked profile. It is weaker than the Keystore-wrapped key and
is never used when the shell supplies one. Dev mode in a browser is unchanged (unsealed).
