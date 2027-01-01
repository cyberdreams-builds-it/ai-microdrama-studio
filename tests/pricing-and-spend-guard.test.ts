import { describe, expect, it } from "vitest";
import { normalizeVideoAspectRatio } from "@/lib/adapters/types";
import { estimateImageCostUsd, estimateVideoCostUsd } from "@/lib/pricing";
import { computeAssetRiskPriority } from "@/types/studio";

describe("Pricing, aspect-ratio routing, and Risk-First priority", () => {
  it("calculates proportional variable-duration USD costs for OpenRouter video models", () => {
    const wan6s = estimateVideoCostUsd({
      model: "alibaba/wan-3.0",
      queueTier: "standard",
      durationSec: 6,
      resolution: "480p",
    });
    const wan12s = estimateVideoCostUsd({
      model: "alibaba/wan-3.0",
      queueTier: "standard",
      durationSec: 12,
      resolution: "480p",
    });
    expect(wan6s.costUsd).toBe(0.18);
    expect(wan12s.costUsd).toBe(0.36);

    // Muse Video 2 always prices at 720p ($0.08/sec) even if 480p requested
    const muse10s = estimateVideoCostUsd({
      model: "meta/muse-video-2",
      queueTier: "standard",
      durationSec: 10,
      resolution: "480p",
    });
    expect(muse10s.costUsd).toBe(0.8);
  });

  it("prefers live OpenRouter pricing_skus when passed in", () => {
    const liveEst = estimateVideoCostUsd({
      model: "alibaba/wan-3.0",
      queueTier: "standard",
      durationSec: 10,
      resolution: "480p",
      liveOpenRouterRates: {
        "alibaba/wan-3.0": { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
      },
    });
    expect(liveEst.costUsd).toBe(0.5);
  });

  it("returns expected image rates", () => {
    expect(estimateImageCostUsd("meta/muse-image-2")).toBe(0.01);
    expect(estimateImageCostUsd("bytedance-seed/seedream-5-5")).toBe(0.035);
  });

  it("routes 3-tier aspect ratios accurately for R2V vs I2V", () => {
    const native916 = normalizeVideoAspectRatio("9:16", "R2V", false);
    expect(native916.tier).toBe(1);
    expect(native916.requiresFfmpegCenterCrop).toBe(false);

    const editorial45R2v = normalizeVideoAspectRatio("4:5", "R2V", false);
    expect(editorial45R2v.tier).toBe(2);
    expect(editorial45R2v.providerRatio).toBe("3:4");
    expect(editorial45R2v.requiresFfmpegCenterCrop).toBe(true);

    const editorial45I2v = normalizeVideoAspectRatio("4:5", "I2V", true);
    expect(editorial45I2v.strategy).toBe("exact_i2v_start_frame");
    expect(editorial45I2v.requiresFfmpegCenterCrop).toBe(false);
  });

  it("computes deterministic Risk-First priorities (10..60)", () => {
    expect(computeAssetRiskPriority({ entityKind: "human", roleTier: "lead" })).toBe(10);
    expect(computeAssetRiskPriority({ entityKind: "animal" })).toBe(20);
    expect(computeAssetRiskPriority({ entityKind: "prop", propViewCount: 2 })).toBe(20);
    expect(computeAssetRiskPriority({ entityKind: "location", roleTier: "primary" })).toBe(30);
    expect(computeAssetRiskPriority({ entityKind: "human", roleTier: "supporting" })).toBe(40);
    expect(computeAssetRiskPriority({ entityKind: "prop", propViewCount: 1 })).toBe(50);
    expect(computeAssetRiskPriority({ entityKind: "location", roleTier: "secondary" })).toBe(50);
    expect(computeAssetRiskPriority({ entityKind: "human", roleTier: "lead", isVariant: true })).toBe(60);
  });
});
