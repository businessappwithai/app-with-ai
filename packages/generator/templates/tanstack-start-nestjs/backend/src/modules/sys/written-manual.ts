/**
 * The manual written at generation, as a PDF.
 *
 * `manual.html` is a page of the front end that anybody may open without signing in, and this is
 * that page and nothing more. The manual of the person who is signed in, written from the
 * dictionary as it is now, is `modules/bus/manual.service.ts`.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { manualFileName, manualPdf } from '../../common/manual-pdf';

export interface WrittenManual {
  fileName: string;
  pdf: Uint8Array;
}

/** In the project, and in a built one that carries only what the front end serves. */
const PLACES = ['public', '.output/public'].map((place) =>
  join(process.cwd(), '..', 'frontend', place, 'manual.html'),
);

/** Made once for each writing of the file: nobody signs in to ask for it, however often. */
let made: { from: string; manual: Promise<WrittenManual> } | undefined;

/** Nothing when the project carries no manual. */
export async function writtenManual(): Promise<WrittenManual | undefined> {
  for (const file of PLACES) {
    const found = await stat(file).catch(() => undefined);
    if (!found) continue;
    const from = `${file} ${found.mtimeMs} ${found.size}`;
    if (made?.from !== from) {
      const manual = make(file);
      made = { from, manual };
      // One that failed is tried again at the next request.
      manual.catch(() => {
        if (made?.manual === manual) made = undefined;
      });
    }
    return made.manual;
  }
  return undefined;
}

async function make(file: string): Promise<WrittenManual> {
  const html = await readFile(file, 'utf-8');
  // The page's own title, which is the application's name.
  const name = html.match(/<h1>([^<]*)<\/h1>/)?.[1] ?? '';
  return { fileName: manualFileName(name.replace(/&[a-z0-9#]+;/g, ' ')), pdf: await manualPdf(html) };
}
