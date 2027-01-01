import { describe, expect, it } from "vitest";
import {
  ensureMandatoryAudioDirective,
  getTeinModelRefLimit,
  MANDATORY_AUDIO_DIRECTIVE,
  tryParseStage3Json,
} from "@/lib/prompts/stage-3-planning";

describe("Stage 3 planning helpers", () => {
  it("prepends mandatory no-music audio directive without duplicating it", () => {
    const wrapped = ensureMandatoryAudioDirective("9:16 35mm close-up of Rashel.");
    expect(wrapped.startsWith(MANDATORY_AUDIO_DIRECTIVE)).toBe(true);

    const wrappedAgain = ensureMandatoryAudioDirective(wrapped);
    expect(wrappedAgain).toBe(wrapped);
  });

  it("parses fenced, trailing-comma, and truncated JSON arrays cleanly", () => {
    const fenced = '```json\n{"clips":[{"title":"Hook","durationSec":8,}]}\n```';
    const parsed = tryParseStage3Json(fenced);
    expect(parsed).not.toBeNull();
    expect(Array.isArray(parsed?.clips)).toBe(true);

    const truncated = '{"clips":[{"title":"A","durationSec":8},{"title":"B","durationSec":9},{"title":"C"';
    const salvaged = tryParseStage3Json(truncated);
    expect(salvaged).not.toBeNull();
    expect((salvaged?.clips as unknown[]).length).toBe(2);
  });

  it("returns accurate reference limits for OpenRouter and Tein video models", () => {
    expect(getTeinModelRefLimit("meta/muse-video-2")).toBe(20);
    expect(getTeinModelRefLimit("alibaba/happywan")).toBe(50);
    expect(getTeinModelRefLimit("alibaba/wan-3.0")).toBe(4);
    expect(getTeinModelRefLimit("seedance_2_5")).toBe(4);
  });
});
