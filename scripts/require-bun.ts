#!/usr/bin/env bun
/**
 * Refuse to go on unless this is exactly Bun 1.5.0.
 *
 * Every script in this repository runs on Bun, and the static checks *are* Bun:
 * the type-check is `bun check`, and the lint and format checks are `bun lint`
 * and `bun fmt`, built in since Bun 1.5. An older Bun has no `lint` or `fmt`
 * command and would fail with a message about an unknown script rather than
 * about its own version. CI pins `BUN_VERSION: 1.5.0`
 * (`.github/workflows/ci.yml`), and the browser bundles it builds differ byte for
 * byte between Bun versions, so a different Bun — older or newer — is a different
 * answer. Run first by `type-check`, `type-check:language`, `lint` and `format:check`.
 *
 *   bun scripts/require-bun.ts
 */

const REQUIRED = "1.5.0";

const bun = (globalThis as { Bun?: { version: string } }).Bun;
if (!bun) {
  console.error(`This script runs on Bun ${REQUIRED}, not Node. Run it with \`bun\`.`);
  process.exit(1);
}
if (bun.version !== REQUIRED) {
  console.error(
    `Bun ${REQUIRED} is required, and no other version; this is Bun ${bun.version}. ` +
      `Install it with: curl -fsSL https://bun.sh/install | bash -s "bun-v${REQUIRED}"`
  );
  process.exit(1);
}
