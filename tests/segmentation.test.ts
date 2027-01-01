import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  chunkSegmentsForContext,
  segmentSourceText,
} from "@/lib/narrative/segmentation";

const CHAPTER6_PATH = path.resolve(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "fixtures",
  "chapter6_source.txt"
);

describe("Deterministic source segmentation & UTF-16 offset indexing", () => {
  it("preserves exact UTF-16 raw offsets across CRLF, LF, Unicode diacritics, and emojis", () => {
    const raw =
      "Chapter 6 — Escape 🐺\r\n\r\nINT. COURTYARD - NIGHT\r\n\r\nRashel froze near the café wall — “Wait…” she whispered 🔥.\r\n\r\nAnother beat with combining e\u0301 and naïve.";
    const res = segmentSourceText(raw, 1);

    expect(res.offsetUnit).toBe("utf16_code_units");
    expect(res.segments.length).toBe(4);
    expect(res.segments[0].segmentType).toBe("chapter");
    expect(res.segments[1].segmentType).toBe("scene");
    expect(res.segments[2].segmentType).toBe("paragraph");
    expect(res.segments[2].parentSegmentKey).toBe(res.segments[1].segmentKey);

    for (const seg of res.segments) {
      expect(raw.slice(seg.rawStartOffset, seg.rawEndOffset)).toBe(seg.rawText);
    }
  });

  it("produces identical segment keys and hashes across repeated runs", () => {
    const raw = "Paragraph one.\n\nParagraph two with “smart quotes”.";
    const run1 = segmentSourceText(raw, 1);
    const run2 = segmentSourceText(raw, 1);

    expect(run1.rawTextHash).toBe(run2.rawTextHash);
    expect(run1.segments.map((s) => s.segmentKey)).toEqual(
      run2.segments.map((s) => s.segmentKey)
    );
  });

  it("chunks segments cleanly on segment boundaries with overlap without splitting paragraphs", () => {
    const paras = Array.from(
      { length: 12 },
      (_, i) => `Paragraph ${i + 1}: ` + "word ".repeat(40)
    ).join("\n\n");
    const segs = segmentSourceText(paras, 1).segments;
    const chunks = chunkSegmentsForContext(segs, 600, 1);

    expect(chunks.length).toBeGreaterThan(2);
    // Overlap check: chunk[1] starts at chunk[0]'s last ordinal
    expect(chunks[1].startOrdinal).toBe(chunks[0].endOrdinal);
    // Complete coverage check
    expect(chunks[0].startOrdinal).toBe(1);
    expect(chunks[chunks.length - 1].endOrdinal).toBe(segs.length);
  });

  it("round-trips 100% of segments in Chapter 6 fixture back to exact raw UTF-16 slices", () => {
    const ch6 = fs.readFileSync(CHAPTER6_PATH, "utf-8");
    const res = segmentSourceText(ch6, 1);

    expect(res.segments.length).toBeGreaterThan(20);
    for (const seg of res.segments) {
      expect(ch6.slice(seg.rawStartOffset, seg.rawEndOffset)).toBe(seg.rawText);
      expect(seg.rawEndOffset).toBeGreaterThan(seg.rawStartOffset);
    }
  });
});
