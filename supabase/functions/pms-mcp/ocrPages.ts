// PDF pages that have no text layer (scans, "print to image" exports).
//
// read_document and the drawing index read text layers only. A sheet saved as
// an image therefore came back empty, which is what happened to E-651.00 on
// the Homeport submittal review: the sheet could not be checked against spec
// 26 51 19 at all.
//
// Until 2026-12-02 such a page was rendered and sent to Claude through a
// server-side ANTHROPIC_API_KEY. The user does not want the connector to hold
// an API key, and the caller is already a model that reads images, so
// read_document now attaches an image of each textless page for the caller to
// read (a few per call), and the indexers simply report the page as having no
// text. Pure of any storage or network (ocrPages.test.mjs).

export const OCR_MIN_CHARS = 50;              // below this a page is treated as having no text layer
export const PAGE_IMAGES_MAX_PER_CALL = 4;    // full-page images attached to one read_document answer

export function needsOcr(text: string | null | undefined): boolean {
  return String(text ?? "").replace(/\s+/g, "").length < OCR_MIN_CHARS;
}

// The marker read_document puts in the text where a textless page's image is.
export function pageImageMarker(page: number, imageNo: number | null): string {
  return imageNo
    ? `[No text layer: the image of page ${page} is attached as image ${imageNo}. Read it from the image.]`
    : `[No text layer: page ${page} is scanned or image-only. Its image was not attached (limit ${PAGE_IMAGES_MAX_PER_CALL} per call); call again with pages:"${page}".]`;
}

// What read_document tells the caller about textless pages.
//   attached     pages whose image rides on this answer, in image order
//   notAttached  textless pages shown as markers only (over the per-call limit)
//   notSearched  textless pages a find: scan could not search
export function pageImagesNote(attached: number[], notAttached: number[], notSearched: number[] = []): string | null {
  const parts: string[] = [];
  if (attached.length) parts.push(`Page(s) ${attached.join(", ")} have no text layer (scanned or image-only); their images are attached after the text, in that order. Read them from the images, and zoom with view_drawing (itemId, page, region) where the print is small.`);
  if (notAttached.length) parts.push(`Page(s) ${notAttached.join(", ")} also have no text layer and were not attached (limit ${PAGE_IMAGES_MAX_PER_CALL} per call): call again with pages for those.`);
  if (notSearched.length) parts.push(`${notSearched.length} page(s) in the range have no text layer and could not be searched for the term (${notSearched.slice(0, 20).join(", ")}${notSearched.length > 20 ? ", ..." : ""}): open them with pages or view_drawing.`);
  return parts.length ? parts.join(" ") : null;
}
