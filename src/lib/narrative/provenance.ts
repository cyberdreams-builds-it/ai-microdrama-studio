export interface RawOffsetSpan {
  rawStartOffset: number;
  rawEndOffset: number;
  matchedRawText: string;
}

export interface ProvenanceResolutionResult {
  status: "exact" | "normalized_match" | "ambiguous" | "unresolved";
  rawStartOffset: number | null;
  rawEndOffset: number | null;
  matchedRawText: string | null;
  ambiguous: boolean;
  matchCount: number;
  candidateSpans: RawOffsetSpan[];
}

interface IndexedNormalizedText {
  normalized: string;
  /** For each UTF-16 index i in `normalized`, rawStart[i] is the inclusive UTF-16 start offset in rawText */
  rawStart: number[];
  /** For each UTF-16 index i in `normalized`, rawEnd[i] is the exclusive UTF-16 end offset in rawText */
  rawEnd: number[];
}

const SINGLE_QUOTE_CHARS = new Set(["\u2018", "\u2019", "\u201A", "\u201B"]);
const DOUBLE_QUOTE_CHARS = new Set(["\u201C", "\u201D", "\u201E", "\u201F"]);
const DASH_CHARS = new Set(["\u2012", "\u2013", "\u2014", "\u2015"]);

function isWhitespaceCodeUnit(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\u00A0" || ch === "\u2009" || ch === "\u202F";
}

function isCombiningMark(cp: number): boolean {
  // Combining Diacritical Marks & common combining ranges
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

/**
 * Builds a normalized lookup string WITH an exact per-character index map back to
 * original raw UTF-16 code unit offsets.
 *
 * Rules:
 * - Preserves diacritics and distinct words (NFC per base+combining cluster).
 * - Standardizes curly/smart quotes and en/em dashes for lookup only.
 * - Collapses runs of whitespace (including CRLF, LF, tabs, NBSP) to a single space.
 * - Lowercases for tolerant lookup without mutating the raw source text.
 */
export function buildIndexedNormalizedText(rawText: string): IndexedNormalizedText {
  let normalized = "";
  const rawStart: number[] = [];
  const rawEnd: number[] = [];

  let i = 0;
  let lastWasSpace = false;

  while (i < rawText.length) {
    const ch = rawText[i];

    // Collapse any contiguous whitespace run (CRLF, LF, tabs, NBSP, spaces) into one space
    if (isWhitespaceCodeUnit(ch)) {
      const wsStart = i;
      while (i < rawText.length && isWhitespaceCodeUnit(rawText[i])) {
        i++;
      }
      const wsEnd = i;
      if (normalized.length > 0 && !lastWasSpace) {
        normalized += " ";
        rawStart.push(wsStart);
        rawEnd.push(wsEnd);
        lastWasSpace = true;
      }
      continue;
    }

    lastWasSpace = false;

    // Consume one full Unicode code point (handles surrogate pairs / emojis cleanly)
    const clusterStart = i;
    const cp = rawText.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;

    // Consume any immediately following combining marks into the same cluster for NFC
    while (i < rawText.length) {
      const nextCp = rawText.codePointAt(i)!;
      if (!isCombiningMark(nextCp)) break;
      i += nextCp > 0xffff ? 2 : 1;
    }
    const clusterEnd = i;
    const rawCluster = rawText.slice(clusterStart, clusterEnd);

    let mapped: string;
    if (SINGLE_QUOTE_CHARS.has(rawCluster)) {
      mapped = "'";
    } else if (DOUBLE_QUOTE_CHARS.has(rawCluster)) {
      mapped = '"';
    } else if (DASH_CHARS.has(rawCluster)) {
      mapped = "-";
    } else {
      mapped = rawCluster.normalize("NFC").toLowerCase();
    }

    for (let k = 0; k < mapped.length; k++) {
      normalized += mapped[k];
      rawStart.push(clusterStart);
      rawEnd.push(clusterEnd);
    }
  }

  // Trim trailing space if any
  if (normalized.endsWith(" ")) {
    normalized = normalized.slice(0, -1);
    rawStart.pop();
    rawEnd.pop();
  }

  return { normalized, rawStart, rawEnd };
}

function normalizeQueryString(q: string): string {
  return buildIndexedNormalizedText(q).normalized;
}

/**
 * Resolves a model-quoted string against a raw source string (full document or raw segment)
 * using tolerant normalized lookup mapped back to exact raw UTF-16 code unit offsets.
 *
 * - Never fabricates offsets.
 * - If a quote matches multiple positions (repeated phrase), attempts disambiguation via
 *   `contextBefore` / `contextAfter` when supplied; if still ambiguous, returns `status: "ambiguous"`
 *   with `rawStartOffset: null` and `candidateSpans`.
 * - Optional `baseOffset` adds a segment's starting offset to produce document-global offsets.
 */
export function resolveQuoteProvenance(
  rawSource: string,
  quote: string,
  options?: {
    baseOffset?: number;
    contextBefore?: string;
    contextAfter?: string;
  }
): ProvenanceResolutionResult {
  const baseOffset = options?.baseOffset ?? 0;
  const trimmedQuote = (quote || "").trim();
  if (!rawSource || !trimmedQuote) {
    return {
      status: "unresolved",
      rawStartOffset: null,
      rawEndOffset: null,
      matchedRawText: null,
      ambiguous: false,
      matchCount: 0,
      candidateSpans: [],
    };
  }

  const indexed = buildIndexedNormalizedText(rawSource);
  const normQuote = normalizeQueryString(trimmedQuote);
  if (!normQuote) {
    return {
      status: "unresolved",
      rawStartOffset: null,
      rawEndOffset: null,
      matchedRawText: null,
      ambiguous: false,
      matchCount: 0,
      candidateSpans: [],
    };
  }

  const matchPositions: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= indexed.normalized.length - normQuote.length) {
    const found = indexed.normalized.indexOf(normQuote, searchFrom);
    if (found === -1) break;
    matchPositions.push(found);
    searchFrom = found + 1;
  }

  if (matchPositions.length === 0) {
    return {
      status: "unresolved",
      rawStartOffset: null,
      rawEndOffset: null,
      matchedRawText: null,
      ambiguous: false,
      matchCount: 0,
      candidateSpans: [],
    };
  }

  const toSpan = (normPos: number): RawOffsetSpan => {
    const localStart = indexed.rawStart[normPos];
    const localEnd = indexed.rawEnd[normPos + normQuote.length - 1];
    return {
      rawStartOffset: baseOffset + localStart,
      rawEndOffset: baseOffset + localEnd,
      matchedRawText: rawSource.slice(localStart, localEnd),
    };
  };

  let filteredPositions = matchPositions;

  // Attempt context-based disambiguation if multiple occurrences exist
  if (
    filteredPositions.length > 1 &&
    (options?.contextBefore?.trim() || options?.contextAfter?.trim())
  ) {
    const normBefore = options.contextBefore
      ? normalizeQueryString(options.contextBefore)
      : "";
    const normAfter = options.contextAfter
      ? normalizeQueryString(options.contextAfter)
      : "";

    const disambiguated = filteredPositions.filter((pos) => {
      let ok = true;
      if (normBefore) {
        const windowBefore = indexed.normalized.slice(
          Math.max(0, pos - normBefore.length - 32),
          pos
        );
        if (!windowBefore.includes(normBefore)) ok = false;
      }
      if (ok && normAfter) {
        const endPos = pos + normQuote.length;
        const windowAfter = indexed.normalized.slice(
          endPos,
          Math.min(indexed.normalized.length, endPos + normAfter.length + 32)
        );
        if (!windowAfter.includes(normAfter)) ok = false;
      }
      return ok;
    });

    if (disambiguated.length === 1) {
      filteredPositions = disambiguated;
    }
  }

  const candidateSpans = filteredPositions.map(toSpan);

  if (candidateSpans.length > 1) {
    return {
      status: "ambiguous",
      rawStartOffset: null,
      rawEndOffset: null,
      matchedRawText: null,
      ambiguous: true,
      matchCount: candidateSpans.length,
      candidateSpans,
    };
  }

  const winner = candidateSpans[0];
  const isExact = winner.matchedRawText === trimmedQuote;

  return {
    status: isExact ? "exact" : "normalized_match",
    rawStartOffset: winner.rawStartOffset,
    rawEndOffset: winner.rawEndOffset,
    matchedRawText: winner.matchedRawText,
    ambiguous: false,
    matchCount: 1,
    candidateSpans,
  };
}
