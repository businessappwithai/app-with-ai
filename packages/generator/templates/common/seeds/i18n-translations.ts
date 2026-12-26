/** The translations the application was generated with, into the database. Runs after the labels are keyed. */

import * as path from 'node:path';
import type { Kysely } from 'kysely';
import { importTranslations, syncHelpTranslations } from '../src/common/i18n-translations';

export async function seed(db: Kysely<any>): Promise<void> {
  const root = path.resolve(process.cwd(), '..', 'i18n');
  const { languages, texts } = await importTranslations(db, root);
  const helps = await syncHelpTranslations(db, root);
  console.log(`✓ Translations loaded: ${texts} texts and ${helps} help texts in ${languages} languages`);
}
