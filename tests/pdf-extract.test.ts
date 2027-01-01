import { describe, expect, it } from "vitest";
import { extractPdfWithValidation } from "@/lib/narrative/pdf-extract";

/**
 * Builds a minimal, structurally valid PDF 1.4 buffer with accurate xref offsets
 * for deterministic unit testing of text-selectable, scanned/image-only, and partial PDFs.
 */
function buildMinimalPdf(pageTexts: string[]): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica Font
  objects.push(""); // placeholder 1
  objects.push(""); // placeholder 2
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  for (const text of pageTexts) {
    const contentObjNum = objects.length + 1;
    const escaped = text
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    const streamBody = text
      ? `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
      : "";
    objects.push(
      `<< /Length ${Buffer.byteLength(streamBody, "latin1")} >>\nstream\n${streamBody}\nendstream`
    );

    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefStart = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

describe("Validated PDF extraction (unpdf + scanned-PDF detection)", () => {
  it("extracts text cleanly from a selectable-text PDF with quality='good'", async () => {
    const buf = buildMinimalPdf([
      "Chapter 1: Rashel stood at the courtyard gate watching the rain fall across the stones as Seth approached from the main hall.",
    ]);
    const res = await extractPdfWithValidation(buf);

    expect(res.extractionQuality).toBe("good");
    expect(res.isLikelyScanned).toBe(false);
    expect(res.pageCount).toBe(1);
    expect(res.emptyPages).toBe(0);
    expect(res.warnings).toHaveLength(0);
    expect(res.text).toContain("Rashel stood at the courtyard gate");
  });

  it("flags a scanned/image-only 0-text PDF as scanned_or_empty with explicit non-OCR warning", async () => {
    const buf = buildMinimalPdf(["", ""]);
    const res = await extractPdfWithValidation(buf);

    expect(res.extractionQuality).toBe("scanned_or_empty");
    expect(res.isLikelyScanned).toBe(true);
    expect(res.pageCount).toBe(2);
    expect(res.emptyPages).toBe(2);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings[0]).toContain("OCR is not enabled");
  });

  it("flags a partially extractable multi-page PDF with explicit incomplete-extraction warning", async () => {
    const buf = buildMinimalPdf([
      "Scene 1: Viola enters the dining room and sets the manila folder beside the crystal decanter.",
      "",
    ]);
    const res = await extractPdfWithValidation(buf);

    expect(res.extractionQuality).toBe("partial");
    expect(res.pageCount).toBe(2);
    expect(res.emptyPages).toBe(1);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings[0]).toContain("Incomplete PDF text extraction");
  });
});
