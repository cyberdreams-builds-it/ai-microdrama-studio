import zlib from "node:zlib";
import { NextRequest, NextResponse } from "next/server";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseFdxXml(xml: string): string {
  const paragraphs: string[] = [];
  const pRegex = /<Paragraph[^>]*>([\s\S]*?)<\/Paragraph>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    const inner = pMatch[1];
    const texts: string[] = [];
    const tRegex = /<Text[^>]*>([\s\S]*?)<\/Text>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      texts.push(decodeXmlEntities(tMatch[1]));
    }
    if (texts.length > 0) {
      paragraphs.push(texts.join(""));
    }
  }
  return paragraphs.join("\n\n").trim() || xml.replace(/<[^>]+>/g, " ").trim();
}

function extractDocxText(buf: Buffer): string {
  // Minimal ZIP local-file-header scanner for word/document.xml
  let offset = 0;
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compression = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf
      .subarray(offset + 30, offset + 30 + nameLen)
      .toString("utf-8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compressedSize;

    if (name === "word/document.xml" && dataEnd <= buf.length) {
      const slice = buf.subarray(dataStart, dataEnd);
      const xmlBuf =
        compression === 8 ? zlib.inflateRawSync(slice) : slice;
      const xml = xmlBuf.toString("utf-8");
      return decodeXmlEntities(
        xml
          .replace(/<\/w:p>/gi, "\n\n")
          .replace(/<w:tab\/>/gi, "\t")
          .replace(/<[^>]+>/g, "")
      )
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    offset = dataEnd;
  }
  throw new Error("Could not locate word/document.xml inside DOCX archive.");
}

function extractBasicPdfText(buf: Buffer): string {
  // Lightweight text-literal extraction for uncompressed / Flate PDF text streams
  const raw = buf.toString("latin1");
  const chunks: string[] = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const bin = Buffer.from(match[1], "latin1");
    let decoded = "";
    try {
      decoded = zlib.inflateSync(bin).toString("latin1");
    } catch {
      decoded = match[1];
    }
    const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = strRegex.exec(decoded)) !== null) {
      chunks.push(
        sMatch[1]
          .replace(/\\n/g, "\n")
          .replace(/\\\(/g, "(")
          .replace(/\\\)/g, ")")
      );
    }
    const arrRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = arrRegex.exec(decoded)) !== null) {
      const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let lMatch: RegExpExecArray | null;
      const lineParts: string[] = [];
      while ((lMatch = litRegex.exec(aMatch[1])) !== null) {
        lineParts.push(
          lMatch[1]
            .replace(/\\\(/g, "(")
            .replace(/\\\)/g, ")")
        );
      }
      if (lineParts.length > 0) chunks.push(lineParts.join(""));
    }
  }

  const joined = chunks.join(" ").replace(/\s{2,}/g, " ").trim();
  return (
    joined ||
    "PDF imported. Paste or refine plain manuscript prose here before running Analyze Script."
  );
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No script file uploaded" }, { status: 400 });
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "File exceeds 10 MB maximum upload limit." },
        { status: 413 }
      );
    }

    const filename = file.name || "Untitled Script";
    const ext = filename.split(".").pop()?.toLowerCase() || "txt";
    const baseTitle =
      filename
        .replace(/\.[^.]+$/, "")
        .replace(/[_-]+/g, " ")
        .trim() || "Untitled Script";

    const arrayBuffer = await file.arrayBuffer();
    const buf = Buffer.from(arrayBuffer);

    let extractedText = "";
    if (ext === "fdx") {
      extractedText = parseFdxXml(buf.toString("utf-8"));
    } else if (ext === "docx") {
      extractedText = extractDocxText(buf);
    } else if (ext === "pdf") {
      extractedText = extractBasicPdfText(buf);
    } else {
      extractedText = buf.toString("utf-8");
    }

    return NextResponse.json({
      ok: true,
      title: baseTitle,
      text: extractedText,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to parse uploaded script";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
