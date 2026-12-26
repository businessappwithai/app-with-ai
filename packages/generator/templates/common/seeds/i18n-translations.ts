/** The translations the application was generated with, into the database. Runs after the labels are keyed. */

import * as path from 'node:path';
import type { Kysely } from 'kysely';
import { importTranslations } from '../src/common/i18n-translations';

export async function seed(db: Kysely<any>): Promise<void> {
  const { languages, texts } = await importTranslations(db, path.resolve(process.cwd(), '..', 'i18n'));
  console.log(`✓ Translations loaded: ${texts} texts in ${languages} languages`);
}
