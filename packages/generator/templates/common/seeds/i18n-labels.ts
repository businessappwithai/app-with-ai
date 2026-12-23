/** Every label's key in the i18n files, and the renamed labels put back. Runs last. */

import type { Kysely } from 'kysely';
import { restoreRenames } from '../src/common/i18n-store';

export async function seed(db: Kysely<any>): Promise<void> {
  const restored = await restoreRenames(db);
  console.log(`✓ Labels keyed for i18n${restored > 0 ? ` (${restored} renamed ones kept)` : ''}`);
}
