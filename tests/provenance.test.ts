import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveQuoteProvenance } from "@/lib/narrative/provenance";

const CHAPTER6_PATH = path.resolve(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "fixtures",
  "chapter6_source.txt"
);

describe("Tolerant provenance lookup & exact raw UTF-16 offset recovery", () => {
  it("maps straight quotes, ASCII hyphens, and collapsed spaces back to curly quotes, em-dashes, CRLF, and NBSP", () => {
    const raw =
      "Rashel paused\u00A0—\r\n\u201CI didn\u2019t expect you here,\u201D she said.";
    const modelQuote = '- "I didn\'t expect you here,"';
    const res = resolveQuoteProvenance(raw, modelQuote);

    expect(res.status).toBe("normalized_match");
    expect(res.ambiguous).toBe(false);
    expect(res.matchCount).toBe(1);
    expect(res.rawStartOffset).not.toBeNull();
    expect(res.rawEndOffset).not.toBeNull();
    expect(raw.slice(res.rawStartOffset!, res.rawEndOffset!)).toBe(
      res.matchedRawText
    );
    expect(res.matchedRawText).toBe(
      "—\r\n\u201CI didn\u2019t expect you here,\u201D"
    );
  });

  it("handles Unicode combining characters and emojis/surrogate pairs with exact raw offsets", () => {
    const raw = "🐺 Alert at the cafe\u0301 — 🔥 escape route locked.";
    const modelQuote = "café - 🔥 escape route";
    const res = resolveQuoteProvenance(raw, modelQuote);

    expect(res.status).toBe("normalized_match");
    expect(res.ambiguous).toBe(false);
    expect(raw.slice(res.rawStartOffset!, res.rawEndOffset!)).toBe(
      "cafe\u0301 — 🔥 escape route"
    );
  });

  it("reports repeated phrases as ambiguous without fabricating an offset, and disambiguates when context is provided", () => {
    const raw =
      'Scene 1: "Don\'t move," Seth warned sharply. Later in the hall, "Don\'t move," Viola whispered coldly.';

    const ambig = resolveQuoteProvenance(raw, '"Don\'t move,"');
    expect(ambig.status).toBe("ambiguous");
    expect(ambig.ambiguous).toBe(true);
    expect(ambig.matchCount).toBe(2);
    expect(ambig.rawStartOffset).toBeNull();
    expect(ambig.rawEndOffset).toBeNull();
    expect(ambig.candidateSpans).toHaveLength(2);

    const disambig = resolveQuoteProvenance(raw, '"Don\'t move,"', {
      contextAfter: "Viola whispered",
    });
    expect(disambig.status).toBe("exact");
    expect(disambig.ambiguous).toBe(false);
    expect(disambig.rawStartOffset).toBe(raw.lastIndexOf('"Don\'t move,"'));
    expect(raw.slice(disambig.rawStartOffset!, disambig.rawEndOffset!)).toBe(
      '"Don\'t move,"'
    );
  });

  it("returns unresolved with null offsets when quote does not exist in raw text", () => {
    const raw = "Viola stood by the arched window.";
    const res = resolveQuoteProvenance(raw, "completely fabricated line");
    expect(res.status).toBe("unresolved");
    expect(res.rawStartOffset).toBeNull();
    expect(res.rawEndOffset).toBeNull();
    expect(res.matchCount).toBe(0);
  });

  it("resolves real quotes from Chapter 6 fixture back to exact raw text offsets", () => {
    const ch6 = fs.readFileSync(CHAPTER6_PATH, "utf-8");
    const testQuotes = [
      "I was the one who made sure there were no guards outside when you escaped",
      "want her dead",
    ];

    for (const q of testQuotes) {
      const res = resolveQuoteProvenance(ch6, q);
      expect(res.status === "exact" || res.status === "normalized_match").toBe(
        true
      );
      expect(res.rawStartOffset).not.toBeNull();
      expect(res.rawEndOffset).not.toBeNull();
      expect(ch6.slice(res.rawStartOffset!, res.rawEndOffset!)).toBe(
        res.matchedRawText
      );
    }
  });
});
