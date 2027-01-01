import { describe, expect, it } from "vitest";
import {
  clampOpenRouterDuration,
  isOpenRouterVideoModelId,
  sanitizeOpenRouterAspectRatio,
  sanitizeOpenRouterResolution,
  STATIC_OPENROUTER_VIDEO_FALLBACKS,
  supportsOpenRouterFirstFrame,
} from "@/lib/openrouter-video-models";

describe("OpenRouter video capability & payload guards", () => {
  it("recognizes only the 3 supported OpenRouter video slugs", () => {
    expect(isOpenRouterVideoModelId("meta/muse-video-2")).toBe(true);
    expect(isOpenRouterVideoModelId("alibaba/happywan")).toBe(true);
    expect(isOpenRouterVideoModelId("alibaba/wan-3.0")).toBe(true);
    expect(isOpenRouterVideoModelId("seedance_2_5")).toBe(false);
    expect(isOpenRouterVideoModelId(null)).toBe(false);
  });

  it("forces meta/muse-video-2 resolution to 720p while allowing 480p/720p/1080p on HappyWan & Wan 3.0", () => {
    expect(sanitizeOpenRouterResolution("meta/muse-video-2", "480p")).toBe("720p");
    expect(sanitizeOpenRouterResolution("meta/muse-video-2", "1080p")).toBe("720p");
    expect(sanitizeOpenRouterResolution("alibaba/happywan", "480p")).toBe("480p");
    expect(sanitizeOpenRouterResolution("alibaba/happywan", "1080p")).toBe("1080p");
    expect(sanitizeOpenRouterResolution("alibaba/wan-3.0", "480p")).toBe("480p");
    expect(sanitizeOpenRouterResolution("alibaba/wan-3.0", undefined)).toBe("720p");
  });

  it("treats empty supported_frame_images [] on Muse Video 2 as unsupported (forcing input_references fallback)", () => {
    const muse = STATIC_OPENROUTER_VIDEO_FALLBACKS["meta/muse-video-2"];
    const happywan = STATIC_OPENROUTER_VIDEO_FALLBACKS["alibaba/happywan"];
    const wan = STATIC_OPENROUTER_VIDEO_FALLBACKS["alibaba/wan-3.0"];

    expect(supportsOpenRouterFirstFrame(muse)).toBe(false);
    expect(muse.supportsToggleableGenerateAudio).toBe(false);
    expect(supportsOpenRouterFirstFrame(happywan)).toBe(true);
    expect(supportsOpenRouterFirstFrame(wan)).toBe(true);
  });

  it("clamps requested durations strictly to model supported_durations", () => {
    const muse = STATIC_OPENROUTER_VIDEO_FALLBACKS["meta/muse-video-2"];
    const happywan = STATIC_OPENROUTER_VIDEO_FALLBACKS["alibaba/happywan"];

    expect(clampOpenRouterDuration(muse, 2)).toBe(4);
    expect(clampOpenRouterDuration(muse, 10)).toBe(10);
    expect(clampOpenRouterDuration(muse, 60)).toBe(30);
    expect(clampOpenRouterDuration(happywan, 1)).toBe(2);
    expect(clampOpenRouterDuration(happywan, 45)).toBe(45);
  });

  it("normalizes editorial aspect ratios to nearest supported OpenRouter video aspect ratio", () => {
    const muse = STATIC_OPENROUTER_VIDEO_FALLBACKS["meta/muse-video-2"];
    expect(sanitizeOpenRouterAspectRatio(muse, "9:16")).toBe("9:16");
    expect(sanitizeOpenRouterAspectRatio(muse, "Auto")).toBe("9:16");
    expect(sanitizeOpenRouterAspectRatio(muse, "4:5")).toBe("3:4");
    expect(sanitizeOpenRouterAspectRatio(muse, "3:2")).toBe("16:9");
  });
});
