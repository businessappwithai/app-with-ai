#!/usr/bin/env bun
/**
 * Retakes a story's application screenshots, once for each language.
 *
 *   bun scripts/showcase/capture.ts <story> --app <generated project> --database <url>
 *       [--languages zh,hi,es,fr,ar] [--only app-home,app-roles]
 *
 * The application must already be running on its usual ports. The story's records are loaded
 * afresh for every language, so an action taken for one screen leaves nothing behind for the next.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright";
import { constructionStory } from "./shots/construction";
import { crmStory } from "./shots/crm";
import { hospitalStory } from "./shots/hospital";
import { manufacturingStory } from "./shots/manufacturing";
import { Story } from "./story";

export interface Shot {
  name: string;
  /** Brings the page to the state the picture is of. */
  show: (page: Page) => Promise<void>;
}

export interface ShowcaseStory {
  /** Where the site keeps this story's pictures, under static/showcase-img. */
  folder: string;
  /** Loads the records and returns the screens to take of them. */
  prepare: (story: Story) => Promise<Shot[]>;
}

const STORIES: Record<string, ShowcaseStory> = {
  construction: constructionStory,
  crm: crmStory,
  hospital: hospitalStory,
  manufacturing: manufacturingStory,
};
const APP = "http://localhost:4000";
const SIZE = { width: 1600, height: 1000 };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    app: { type: "string" },
    database: { type: "string" },
    languages: { type: "string", default: "zh,hi,es,fr,ar" },
    only: { type: "string" },
  },
});
const chosen = STORIES[positionals[0] ?? ""];
if (!chosen || !values.app || !values.database) {
  console.error(
    `usage: bun scripts/showcase/capture.ts <${Object.keys(STORIES).join("|")}> --app <dir> --database <url>`
  );
  process.exit(2);
}

const env = await Bun.file(path.join(values.app, "backend/.env")).text();
const setting = (name: string) => {
  const found = new RegExp(`^${name}=(.*)$`, "m").exec(env)?.[1];
  if (!found) throw new Error(`${name} is not set in the application's backend/.env`);
  return found.trim();
};

const site = path.resolve(import.meta.dirname, "../../website/static/showcase-img");
const only = values.only?.split(",");
const story = new Story(values.database);
const browser = await chromium.launch();
const failures: string[] = [];

/** Pictures are stored as WebP, which the browser itself encodes. */
async function webp(page: Page, png: Buffer): Promise<Uint8Array> {
  const encoded = await page.evaluate(
    async (data) => {
      const image = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    `data:image/png;base64,${png.toString("base64")}`
  );
  return new Uint8Array(encoded);
}

try {
  for (const language of values.languages.split(",")) {
    const shots = await chosen.prepare(story);
    const context = await browser.newContext({ viewport: SIZE, baseURL: APP });
    await context.addCookies([{ name: "app_language", value: language, url: APP }]);
    const signIn = await context.request.post("/api/auth/sign-in/email", {
      headers: { origin: APP },
      data: { email: setting("ADMIN_EMAIL"), password: setting("ADMIN_PASSWORD") },
    });
    if (!signIn.ok()) throw new Error(`sign-in answered ${signIn.status()}`);
    // The development server floats a query inspector over every screen.
    await context.addInitScript(() => {
      addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = ".tsqd-open-btn-container { display: none !important; }";
        document.head.append(style);
      });
    });
    const encoder = await browser.newPage();
    const folder = path.join(site, chosen.folder, language);
    await mkdir(folder, { recursive: true });

    for (const shot of shots) {
      if (only && !only.includes(shot.name)) continue;
      const page = await context.newPage();
      try {
        await shot.show(page);
        await page.waitForLoadState("networkidle");
        // A refused or expired session draws the sign-in page: never a picture of the screen.
        if (await page.locator("input[type=password]").count()) {
          throw new Error("the application is showing its sign-in page");
        }
        const png = await page.screenshot({ animations: "disabled" });
        await Bun.write(path.join(folder, `${shot.name}.webp`), await webp(encoder, png));
        console.log(`${language} ${shot.name}`);
      } catch (error) {
        failures.push(`${language} ${shot.name}: ${String(error).split("\n")[0]}`);
        console.error(`✗ ${failures.at(-1)}`);
      }
      await page.close();
    }
    await encoder.close();
    await context.close();
  }
} finally {
  await browser.close();
  await story.close();
}

if (failures.length) {
  console.error(`\n${failures.length} screenshots were not taken`);
  process.exit(1);
}
