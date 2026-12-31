/**
 * The PDF maker for a page: a manual's own HTML in, a downloaded file out.
 *
 * Built by `scripts/vendor-manual-pdf.ts` into the website, and imported only when somebody
 * presses a Download button: with its WebAssembly it is about 4 MB.
 */
import { manualFileName, manualPdf } from "../../templates/common/manual-pdf";

export { manualFileName, manualPdf };

/** Make the PDF of a manual and hand it to the reader as a download. */
export async function downloadManual(html: string): Promise<void> {
  const pdf = await manualPdf(html);
  const name = html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? "";
  const url = URL.createObjectURL(
    new Blob([pdf as Uint8Array<ArrayBuffer>], { type: "application/pdf" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = manualFileName(name);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
