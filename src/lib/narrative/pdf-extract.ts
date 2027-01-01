import { extractText, getDocumentProxy } from "unpdf";

export type PdfExtractionQuality = "good" | "partial" | "scanned_or_empty";

export interface PdfExtractionResult {
  text: string;
  pageCount: number;
  nonEmptyPages: number;
  emptyPages: number;
  avgCharsPerPage: number;
  isLikelyScanned: boolean;
  extractionQuality: PdfExtractionQuality;
  warnings: string[];
}

const MIN_TOTAL_CHARS = 25;
const MIN_AVG_CHARS_PER_PAGE = 40;
const MIN_PAGE_TEXT_CHARS = 15;

/**
 * Extracts text from a PDF buffer using `unpdf` (maintained serverless pdfjs-dist),
 * validates per-page text density, and explicitly flags scanned/image-only or partially
 * extractable PDFs without silently passing incomplete text through.
 *
 * Note: OCR is intentionally NOT performed.
 */
export async function extractPdfWithValidation(
  buffer: Uint8Array | Buffer
): Promise<PdfExtractionResult> {
  const bytes =
    buffer instanceof Uint8Array && !(buffer instanceof Buffer)
      ? buffer
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  const pdf = await getDocumentProxy(bytes);
  const { totalPages, text: perPageTexts } = await extractText(pdf, {
    mergePages: false,
  });

  const pages = Array.isArray(perPageTexts) ? perPageTexts : [];
  const pageCount = Math.max(totalPages || 0, pages.length);

  let nonEmptyPages = 0;
  let emptyPages = 0;
  const cleanedPages: string[] = [];

  for (let i = 0; i < pages.length; i++) {
    const pageText = (pages[i] || "").replace(/\r\n/g, "\n").trim();
    if (pageText.length >= MIN_PAGE_TEXT_CHARS) {
      nonEmptyPages++;
      cleanedPages.push(pageText);
    } else {
      emptyPages++;
      if (pageText.length > 0) {
        cleanedPages.push(pageText);
      }
    }
  }

  const joinedText = cleanedPages.join("\n\n").trim();
  const totalChars = joinedText.length;
  const avgCharsPerPage =
    pageCount > 0 ? Math.round(totalChars / pageCount) : 0;

  const warnings: string[] = [];
  let isLikelyScanned = false;
  let extractionQuality: PdfExtractionQuality = "good";

  if (
    pageCount === 0 ||
    totalChars < MIN_TOTAL_CHARS ||
    (pageCount >= 1 && nonEmptyPages === 0)
  ) {
    isLikelyScanned = true;
    extractionQuality = "scanned_or_empty";
    warnings.push(
      `PDF appears to be scanned/image-only or contains no selectable text (${pageCount} page${pageCount === 1 ? "" : "s"}, ${totalChars} extracted characters). OCR is not enabled — upload a text-selectable PDF, DOCX, FDX, TXT, or MD file.`
    );
  } else if (
    (pageCount >= 2 && emptyPages / pageCount >= 0.5) ||
    avgCharsPerPage < MIN_AVG_CHARS_PER_PAGE
  ) {
    isLikelyScanned = emptyPages / pageCount >= 0.5;
    extractionQuality = "partial";
    warnings.push(
      `Incomplete PDF text extraction detected: ${emptyPages} of ${pageCount} page${pageCount === 1 ? "" : "s"} yielded little or no selectable text (avg ${avgCharsPerPage} chars/page). Some pages may be scanned images — review the extracted manuscript carefully before analyzing.`
    );
  } else if (emptyPages > 0) {
    warnings.push(
      `${emptyPages} of ${pageCount} PDF page${pageCount === 1 ? "" : "s"} had minimal or no selectable text (possibly cover art or blank pages).`
    );
  }

  return {
    text: joinedText,
    pageCount,
    nonEmptyPages,
    emptyPages,
    avgCharsPerPage,
    isLikelyScanned,
    extractionQuality,
    warnings,
  };
}
