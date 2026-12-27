import { NextResponse } from "next/server";
import { isRealApiKey } from "@/lib/adapters/types";
import {
  DEFAULT_OPENROUTER_MODELS,
  type OpenRouterModelOption,
} from "@/lib/pricing";

let cachedLiveModels: {
  fetchedAt: number;
  models: OpenRouterModelOption[];
} | null = null;

export async function GET() {
  try {
    if (
      cachedLiveModels &&
      Date.now() - cachedLiveModels.fetchedAt < 10 * 60 * 1000
    ) {
      return NextResponse.json({
        models: cachedLiveModels.models,
        source: "openrouter_live_cache",
      });
    }

    const baseUrl =
      process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
    const headers: Record<string, string> = {};
    if (isRealApiKey(process.env.OPENROUTER_API_KEY)) {
      headers.Authorization = `Bearer ${process.env.OPENROUTER_API_KEY}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(`${baseUrl}/models`, {
      headers,
      signal: controller.signal,
      next: { revalidate: 600 },
    }).finally(() => clearTimeout(timeout));

    if (!res.ok) {
      return NextResponse.json({
        models: DEFAULT_OPENROUTER_MODELS,
        source: "fallback",
      });
    }

    const payload = (await res.json()) as {
      data?: {
        id: string;
        name?: string;
        pricing?: { prompt?: string; completion?: string };
      }[];
    };

    const raw = payload.data ?? [];
    if (raw.length === 0) {
      return NextResponse.json({
        models: DEFAULT_OPENROUTER_MODELS,
        source: "fallback",
      });
    }

    const autoOption: OpenRouterModelOption = {
      id: "openrouter/auto",
      label: "Auto (OpenRouter Best Match)",
      tier: "paid",
      provider: "OpenRouter",
    };

    const freeModels: OpenRouterModelOption[] = [];
    const flagshipModels: OpenRouterModelOption[] = [];

    const preferredFlagshipPrefixes = [
      "anthropic/claude-",
      "openai/gpt-4",
      "openai/o3",
      "google/gemini-2.5",
      "deepseek/deepseek-r1",
      "deepseek/deepseek-chat",
    ];

    for (const item of raw) {
      if (item.id.startsWith("~")) continue;
      if (item.id.includes("lyria")) continue;

      const isFree =
        item.id.endsWith(":free") ||
        item.id === "openrouter/free" ||
        (item.pricing?.prompt === "0" && item.pricing?.completion === "0");
      const cleanName = (item.name || item.id).replace(/\s*\(free\)\s*/i, "");
      const provider = item.id.split("/")[0] || "OpenRouter";

      if (isFree && freeModels.length < 25) {
        freeModels.push({
          id: item.id,
          label: `${cleanName} · Free`,
          tier: "free",
          provider,
        });
      } else if (
        !isFree &&
        flagshipModels.length < 14 &&
        preferredFlagshipPrefixes.some((p) => item.id.startsWith(p))
      ) {
        flagshipModels.push({
          id: item.id,
          label: cleanName,
          tier: "paid",
          provider,
        });
      }
    }

    const priorityFreeIds = [
      "z-ai/glm-5.3:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "google/gemma-4-31b-it:free",
      "prime-intellect/intellect-4:free",
      "openrouter/free",
    ];
    freeModels.sort((a, b) => {
      const ia = priorityFreeIds.indexOf(a.id);
      const ib = priorityFreeIds.indexOf(b.id);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.label.localeCompare(b.label);
    });

    const merged = [
      autoOption,
      ...(freeModels.length > 0
        ? freeModels
        : DEFAULT_OPENROUTER_MODELS.filter((m) => m.tier === "free")),
      ...(flagshipModels.length > 0
        ? flagshipModels
        : DEFAULT_OPENROUTER_MODELS.filter(
            (m) => m.tier === "paid" && m.id !== "openrouter/auto"
          )),
    ];

    cachedLiveModels = { fetchedAt: Date.now(), models: merged };

    return NextResponse.json({
      models: merged,
      source: "openrouter_live",
    });
  } catch {
    return NextResponse.json({
      models: DEFAULT_OPENROUTER_MODELS,
      source: "fallback",
    });
  }
}
