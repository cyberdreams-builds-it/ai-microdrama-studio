import crypto from "node:crypto";

export type SourceSegmentType = "chapter" | "scene" | "paragraph" | "other";

/**
 * Deterministic source segment indexed by exact JavaScript UTF-16 code unit offsets
 * into the immutable `source_documents.raw_text` string:
 *   `rawText.slice(rawStartOffset, rawEndOffset) === segment.rawText`
 */
export interface IndexedSourceSegment {
  segmentKey: string;
  segmentType: SourceSegmentType;
  ordinal: number;
  rawStartOffset: number;
  rawEndOffset: number;
  rawText: string;
  normalizedTextHash: string;
  parentSegmentKey: string | null;
}

export interface SegmentationResult {
  rawTextHash: string;
  offsetUnit: "utf16_code_units";
  segments: IndexedSourceSegment[];
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

/**
 * Lightweight normalized form for stable content hashing (never replaces raw text).
 */
export function normalizeForHash(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2012]/g, "-")
    .replace(/[\s\u00A0]+/g, " ")
    .trim()
    .toLowerCase();
}

const CHAPTER_HEADING_RE =
  /^(?:#{1,3}\s+)?(?:chapter|chap\.?|part|act|prologue|epilogue)\b[^\n]{0,120}$/i;
const SCENE_SLUGLINE_RE =
  /^(?:INT\.|EXT\.|INT\/EXT\.|I\/E\.|SCENE\s+\d+)(?:\s+[^\n]{0,160})?$/i;

function classifySegment(trimmed: string): SourceSegmentType {
  if (!trimmed) return "other";
  if (!trimmed.includes("\n")) {
    if (CHAPTER_HEADING_RE.test(trimmed)) return "chapter";
    if (SCENE_SLUGLINE_RE.test(trimmed)) return "scene";
  }
  return "paragraph";
}

/**
 * Deterministically segments raw manuscript/screenplay text by paragraph/structural blocks
 * without mutating the source text or splitting mid-paragraph.
 *
 * All offsets are exact JavaScript UTF-16 code units into `rawText`.
 */
export function segmentSourceText(
  rawText: string,
  sourceVersion = 1
): SegmentationResult {
  const rawTextHash = sha256Hex(rawText);
  const segments: IndexedSourceSegment[] = [];

  if (!rawText || rawText.trim().length === 0) {
    return {
      rawTextHash,
      offsetUnit: "utf16_code_units",
      segments,
    };
  }

  // Locate paragraph blocks separated by one or more blank lines (preserving both \r\n and \n).
  // Matches any contiguous non-blank-line block with exact UTF-16 start/end offsets.
  const blankLineSplitRe = /\r?\n[ \t]*\r?\n+/g;
  const blockRanges: { start: number; end: number }[] = [];

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = blankLineSplitRe.exec(rawText)) !== null) {
    const end = match.index;
    if (end > cursor) {
      blockRanges.push({ start: cursor, end });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < rawText.length) {
    blockRanges.push({ start: cursor, end: rawText.length });
  }

  let currentChapterKey: string | null = null;
  let currentSceneKey: string | null = null;
  let ordinal = 0;

  for (const range of blockRanges) {
    // Trim leading/trailing whitespace *only* by advancing/retreating exact offsets
    let start = range.start;
    let end = range.end;
    while (start < end && (rawText[start] === "\r" || rawText[start] === "\n")) {
      start++;
    }
    while (end > start && (rawText[end - 1] === "\r" || rawText[end - 1] === "\n")) {
      end--;
    }

    const slice = rawText.slice(start, end);
    const trimmed = slice.trim();
    if (!trimmed) continue;

    // Tighten start/end to exact trimmed boundaries inside rawText so slice === rawText.slice(start, end)
    const leadingWs = slice.length - slice.trimStart().length;
    const trailingWs = slice.length - slice.trimEnd().length;
    const exactStart = start + leadingWs;
    const exactEnd = end - trailingWs;
    const exactRaw = rawText.slice(exactStart, exactEnd);

    // If a single block has multiple lines where line 1 is a chapter/scene heading,
    // split out the heading line cleanly on the exact newline boundary so headings stay distinct.
    const firstNewlineIdx = exactRaw.search(/\r?\n/);
    if (firstNewlineIdx > 0) {
      const firstLine = exactRaw.slice(0, firstNewlineIdx).trim();
      const firstType = classifySegment(firstLine);
      if (firstType === "chapter" || firstType === "scene") {
        const headingEnd = exactStart + firstNewlineIdx;
        const headingRaw = rawText.slice(exactStart, headingEnd).trimEnd();
        const headingExactEnd = exactStart + headingRaw.length;
        const headingNormHash = sha256Hex(normalizeForHash(headingRaw));
        const headingOrdinal = ++ordinal;
        const headingKey = `v${sourceVersion}_s${String(headingOrdinal).padStart(4, "0")}_${headingNormHash.slice(0, 8)}`;

        const headingParent =
          firstType === "scene" ? currentChapterKey : null;
        segments.push({
          segmentKey: headingKey,
          segmentType: firstType,
          ordinal: headingOrdinal,
          rawStartOffset: exactStart,
          rawEndOffset: headingExactEnd,
          rawText: headingRaw,
          normalizedTextHash: headingNormHash,
          parentSegmentKey: headingParent,
        });
        if (firstType === "chapter") {
          currentChapterKey = headingKey;
          currentSceneKey = null;
        } else {
          currentSceneKey = headingKey;
        }

        // Remainder of the block
        let remStart = headingEnd;
        while (
          remStart < exactEnd &&
          (rawText[remStart] === "\r" ||
            rawText[remStart] === "\n" ||
            rawText[remStart] === " " ||
            rawText[remStart] === "\t")
        ) {
          remStart++;
        }
        if (remStart < exactEnd) {
          const remRaw = rawText.slice(remStart, exactEnd);
          const remNormHash = sha256Hex(normalizeForHash(remRaw));
          const remOrdinal = ++ordinal;
          const remKey = `v${sourceVersion}_s${String(remOrdinal).padStart(4, "0")}_${remNormHash.slice(0, 8)}`;
          segments.push({
            segmentKey: remKey,
            segmentType: "paragraph",
            ordinal: remOrdinal,
            rawStartOffset: remStart,
            rawEndOffset: exactEnd,
            rawText: remRaw,
            normalizedTextHash: remNormHash,
            parentSegmentKey: currentSceneKey ?? currentChapterKey,
          });
        }
        continue;
      }
    }

    const segType = classifySegment(exactRaw);
    const normHash = sha256Hex(normalizeForHash(exactRaw));
    const segOrdinal = ++ordinal;
    const segmentKey = `v${sourceVersion}_s${String(segOrdinal).padStart(4, "0")}_${normHash.slice(0, 8)}`;

    const parentKey =
      segType === "chapter"
        ? null
        : segType === "scene"
          ? currentChapterKey
          : currentSceneKey ?? currentChapterKey;

    segments.push({
      segmentKey,
      segmentType: segType,
      ordinal: segOrdinal,
      rawStartOffset: exactStart,
      rawEndOffset: exactEnd,
      rawText: exactRaw,
      normalizedTextHash: normHash,
      parentSegmentKey: parentKey,
    });

    if (segType === "chapter") {
      currentChapterKey = segmentKey;
      currentSceneKey = null;
    } else if (segType === "scene") {
      currentSceneKey = segmentKey;
    }
  }

  return {
    rawTextHash,
    offsetUnit: "utf16_code_units",
    segments,
  };
}

export interface SegmentChunk {
  chunkIndex: number;
  segments: IndexedSourceSegment[];
  startOrdinal: number;
  endOrdinal: number;
  charCount: number;
}

/**
 * Groups complete segments into bounded context chunks with segment-level overlap
 * (never splitting inside a paragraph).
 */
export function chunkSegmentsForContext(
  segments: IndexedSourceSegment[],
  maxChars = 12000,
  overlapSegments = 1
): SegmentChunk[] {
  if (segments.length === 0) return [];
  const safeMax = Math.max(500, maxChars);
  const safeOverlap = Math.max(0, Math.min(3, overlapSegments));

  const chunks: SegmentChunk[] = [];
  let idx = 0;

  while (idx < segments.length) {
    const startIdx = idx;
    let charCount = 0;
    const bucket: IndexedSourceSegment[] = [];

    while (idx < segments.length) {
      const seg = segments[idx];
      const nextLen = seg.rawText.length + 2;
      if (bucket.length > 0 && charCount + nextLen > safeMax) {
        break;
      }
      bucket.push(seg);
      charCount += nextLen;
      idx++;
    }

    chunks.push({
      chunkIndex: chunks.length,
      segments: bucket,
      startOrdinal: bucket[0].ordinal,
      endOrdinal: bucket[bucket.length - 1].ordinal,
      charCount,
    });

    if (idx >= segments.length) break;
    // Step back by overlapSegments while always guaranteeing forward progress
    const nextStart = Math.max(startIdx + 1, idx - safeOverlap);
    idx = nextStart;
  }

  return chunks;
}
