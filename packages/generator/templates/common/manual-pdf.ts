/**
 * The manual as a PDF, made from the manual's own page.
 *
 * takumi-pdf (MIT or Apache-2.0) lays out React elements or HTML and writes the PDF itself:
 * there is no browser to install or start. It reads the page's `@media print` styles, which
 * are the paper layout, and fills the contents with page numbers.
 *
 * One copy for the running application and for the website, which bundles it for a tab
 * (`scripts/vendor-manual-pdf.ts` in the generator's repository).
 */
import { render } from "takumi-pdf";
import { MANUAL_FONTS } from "./manual-fonts";

const bytesOf = (base64: string): Uint8Array =>
  Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));

/** Read once, at the first PDF. */
let fonts: Array<{ name: string; data: Uint8Array }> | undefined;

/** The name and the page at the foot of every page but the cover. */
function footer(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, " ").replace(/["\\<]/g, (one) => `\\${one.charCodeAt(0).toString(16)} `);
  const style = "font: 11px Inter; color: #6b6b6b;";
  return `@page { @bottom-left { content: "${words}"; ${style} } @bottom-right { content: counter(page) " of " counter(pages); ${style} } }
@page :first { @bottom-left { content: none; } @bottom-right { content: none; } }`;
}

/** `html` is what `renderManualPage` returned. */
export async function manualPdf(html: string): Promise<Uint8Array> {
  fonts ??= MANUAL_FONTS.map(({ name, data }) => ({ name, data: bytesOf(data) }));
  const name = html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? "";
  const made = html.match(/<time datetime="([^"]+)"/)?.[1];
  const page = html
    .replace("</style>", () => `${footer(plain(name))}</style>`)
    .replace(/<script>[\s\S]*?<\/script>/g, "")
    // A script does this on screen, in the reader's own language.
    .replace(/(<time [^>]*>)[^<]*/, (_, tag: string) =>
      made ? tag + new Date(made).toLocaleDateString("en-GB", { dateStyle: "long" }) : tag,
    );
  return render(page, {
    size: "a4",
    fonts,
    outline: true,
    // Headings, lists and tables marked as such, for a screen reader.
    tagged: true,
    lang: "en",
    // A character none of the fonts has is drawn as a box; one word in another script must
    // not cost the reader the whole document.
    uncoveredText: "placeholder",
    metadata: {
      title: `${plain(name)} manual`,
      ...(made ? { creationDate: made } : {}),
    },
  });
}

/** A file name for it: `northwind-crm-manual.pdf`. */
export function manualFileName(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "application"}-manual.pdf`;
}

function plain(html: string): string {
  return html
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
