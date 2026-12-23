/** Labels an administrator renamed, read before the next seeds rewrite them. */

import type { Kysely } from 'kysely';
import { rememberRenames } from '../src/common/i18n-store';

export async function seed(db: Kysely<any>): Promise<void> {
  await rememberRenames(db);
}
