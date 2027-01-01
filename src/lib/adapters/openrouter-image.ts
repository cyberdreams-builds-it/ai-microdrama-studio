import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  downloadMediaToVault,
  generateLocalReferencePng,
  getProjectVaultDir,
  resolveVaultPath,
  toRelativeVaultPath,
} from "@/lib/media/ffmpeg";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateImageCostUsd,
} from "@/lib/spend-guard";
import {
  type AspectRatio,
  GPT_IMAGE_PIXEL_MATRIX,
  isRealApiKey,
  type OpenRouterImageModelId,
  type ProviderDispatchResult,
} from "./types";

export interface OpenRouterImageRequest {
  model: OpenRouterImageModelId;
  prompt: string;
  aspectRatio: AspectRatio;
  resolution?: string;
  inputReferences?: string[];
  seed?: number;
}

function resolveInputReferences(refs: string[] | undefined): string[] {
  if (!refs || refs.length === 0) return [];
  const resolved: string[] = [];

  for (const ref of refs) {
    if (!ref) continue;
    if (
      ref.startsWith("http://") ||
      ref.startsWith("https://") ||
      ref.startsWith("data:")
    ) {
      resolved.push(ref);
      continue;
    }

    try {
      const absPath = resolveVaultPath(ref);
      if (fs.existsSync(absPath)) {
        const ext = path.extname(absPath).toLowerCase();
        const mime =
          ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : "image/png";
        const b64 = fs.readFileSync(absPath).toString("base64");
        resolved.push(`data:${mime};base64,${b64}`);
      }
    } catch {
      // Skip unreadable local reference file rather than aborting generation
    }
  }

  return resolved;
}

function extractImagePayload(data: Record<string, unknown>): {
  b64?: string;
  url?: string;
} {
  const dataArr = Array.isArray(data.data)
    ? (data.data as Record<string, unknown>[])
    : [];
  if (dataArr[0]) {
    if (typeof dataArr[0].b64_json === "string" && dataArr[0].b64_json) {
      return { b64: dataArr[0].b64_json };
    }
    if (typeof dataArr[0].url === "string" && dataArr[0].url) {
      return { url: dataArr[0].url };
    }
  }

  const imagesArr = Array.isArray(data.images)
    ? (data.images as Record<string, unknown>[])
    : [];
  if (imagesArr[0]) {
    if (typeof imagesArr[0].b64_json === "string" && imagesArr[0].b64_json) {
      return { b64: imagesArr[0].b64_json };
    }
    if (typeof imagesArr[0].url === "string" && imagesArr[0].url) {
      return { url: imagesArr[0].url };
    }
    const imgObj = imagesArr[0].image_url as
      | { url?: string }
      | string
      | undefined;
    if (typeof imgObj === "string" && imgObj) {
      return { url: imgObj };
    }
    if (
      typeof imgObj === "object" &&
      imgObj !== null &&
      typeof imgObj.url === "string" &&
      imgObj.url
    ) {
      return { url: imgObj.url };
    }
  }

  if (typeof data.url === "string" && data.url) {
    return { url: data.url };
  }
  if (typeof data.output_url === "string" && data.output_url) {
    return { url: data.output_url };
  }

  return {};
}

export async function dispatchOpenRouterImage(
  req: OpenRouterImageRequest,
  meta: { projectId: string; assetId: string }
): Promise<ProviderDispatchResult & { costUsd: number }> {
  const estimatedCost = estimateImageCostUsd(req.model);
  // Mandatory Spend Guard check BEFORE any API dispatch
  enforceSpendGuard(estimatedCost);

  const apiKey = process.env.OPENROUTER_API_KEY;
  const normalizedAspect =
    req.aspectRatio === "Auto" ? "9:16" : req.aspectRatio;
  const dims =
    GPT_IMAGE_PIXEL_MATRIX[req.aspectRatio] ?? GPT_IMAGE_PIXEL_MATRIX["9:16"];

  if (!isRealApiKey(apiKey)) {
    const localFilePath = await generateLocalReferencePng({
      projectId: meta.projectId,
      assetId: meta.assetId,
      width: Math.min(1024, dims.width),
      height: Math.min(1024, dims.height),
      tintHex: "0x152238",
    });
    commitSessionSpend(estimatedCost);
    return {
      provider: "openrouter",
      providerJobId: `or_sim_img_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath,
      simulated: true,
      costUsd: estimatedCost,
      normalizationNote: `Simulated ${req.model} (${normalizedAspect})`,
    };
  }

  const inputReferences = resolveInputReferences(req.inputReferences);

  const body: Record<string, unknown> = {
    model: req.model,
    prompt: req.prompt,
    aspect_ratio: normalizedAspect,
    resolution: req.resolution || "1K",
  };
  if (inputReferences.length > 0) {
    body.input_references = inputReferences.map((url) => ({
      type: "image_url",
      image_url: { url },
    }));
  }
  if (req.seed !== undefined) {
    body.seed = req.seed;
  }

  const response = await fetch("https://openrouter.ai/api/v1/images", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "AI Microdrama Studio",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `OpenRouter Image API failed (${response.status}): ${errText.slice(0, 300) || response.statusText}`
    );
  }

  const data = (await response.json()) as Record<string, unknown>;
  const usage = data.usage as { cost?: unknown } | undefined;
  const actualCost =
    typeof usage?.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0
      ? Number(usage.cost.toFixed(6))
      : estimatedCost;

  commitSessionSpend(actualCost);

  const payload = extractImagePayload(data);
  const assetsDir = getProjectVaultDir(meta.projectId, "assets");
  let localFilePath: string | undefined;

  if (payload.b64) {
    const cleanB64 = payload.b64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    const destAbs = path.join(assetsDir, `${meta.assetId}.png`);
    fs.writeFileSync(destAbs, Buffer.from(cleanB64, "base64"));
    localFilePath = toRelativeVaultPath(destAbs);
  } else if (payload.url) {
    if (payload.url.startsWith("data:image/")) {
      const cleanB64 = payload.url.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      const destAbs = path.join(assetsDir, `${meta.assetId}.png`);
      fs.writeFileSync(destAbs, Buffer.from(cleanB64, "base64"));
      localFilePath = toRelativeVaultPath(destAbs);
    } else {
      localFilePath = await downloadMediaToVault({
        url: payload.url,
        projectId: meta.projectId,
        category: "assets",
        filename: `${meta.assetId}.png`,
      });
    }
  } else {
    throw new Error(
      `OpenRouter Image API returned no image payload for model ${req.model}.`
    );
  }

  const providerJobId =
    typeof data.id === "string" && data.id
      ? data.id
      : `or_img_${crypto.randomUUID().slice(0, 8)}`;

  return {
    provider: "openrouter",
    providerJobId,
    status: "completed",
    remoteMediaUrl:
      payload.url && !payload.url.startsWith("data:") ? payload.url : undefined,
    localFilePath,
    costUsd: actualCost,
    normalizationNote: `OpenRouter · ${req.model} (${normalizedAspect})`,
  };
}
