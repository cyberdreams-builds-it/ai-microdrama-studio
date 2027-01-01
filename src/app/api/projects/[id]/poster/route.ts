import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import { isRealApiKey } from "@/lib/adapters/types";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateImageCostUsd,
  SpendGuardError,
} from "@/lib/spend-guard";
import { parseProjectMeta } from "@/types/studio";

/**
 * STRICTLY FOR LAUNCH HUB PROJECT COVERS ONLY.
 * This key-art poster pipeline includes the exact series title in theatrical
 * typography for 1:1 Launch Hub thumbnails and MUST NEVER alter Stage 2's
 * strictly text-free studio photography templates.
 */

const POSTER_CONCEPT_SYSTEM_PROMPT =
  "You are a prestige streaming series key-art creative director. Given a story title and manuscript/premise excerpt, reply with ONLY 2 concise sentences describing: (1) one iconic, moody cinematic 1:1 drama poster visual frame inspired by the story (symbolic object, atmospheric location, silhouettes or over-the-shoulder tension, lighting palette) with zero text in the scene, and (2) a fitting editorial typography mood for the title (e.g., elegant serif gold, gothic silver script, bold theatrical white display). Output plain prose only — no bullet points, no markdown, no labels.";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: projectId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      force?: boolean;
      model?: string;
    };

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .get();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const force = Boolean(body.force);
    if (
      !force &&
      project.posterStatus === "ready" &&
      project.posterPath
    ) {
      return NextResponse.json({ ok: true, skipped: true, project });
    }

    if (!force && project.posterStatus === "generating") {
      return NextResponse.json({ ok: true, inProgress: true, project });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!isRealApiKey(apiKey)) {
      return NextResponse.json({
        ok: false,
        skipped: true,
        reason: "OpenRouter API key not configured",
        project,
      });
    }

    const meta = parseProjectMeta(project.paletteJson);
    const imageModel = meta.openrouterImageModel ?? "meta/muse-image-2";
    const estimatedCost = estimateImageCostUsd(imageModel);

    // Bypass Ask-Before-Generating modal for automatic covers,
    // but STRICTLY enforce the hard Session Spend Cap!
    try {
      enforceSpendGuard(estimatedCost);
    } catch (err) {
      if (err instanceof SpendGuardError) {
        db.update(projects)
          .set({ posterStatus: "pending" })
          .where(eq(projects.id, project.id))
          .run();
        return NextResponse.json({
          ok: false,
          spendCapReached: true,
          error: err.message,
          project: db
            .select()
            .from(projects)
            .where(eq(projects.id, project.id))
            .get(),
        });
      }
      throw err;
    }

    db.update(projects)
      .set({ posterStatus: "generating" })
      .where(eq(projects.id, project.id))
      .run();

    try {
      const exactTitle = (project.title || "Untitled Series").trim();
      const premiseExcerpt = [
        project.auditMd?.slice(0, 1500),
        project.sourceText?.slice(0, 2500),
      ]
        .filter(Boolean)
        .join("\n\n");

      // Step A: Extract concise story-inspired poster concept via OpenRouter LLM
      let visualConcept =
        "Moody prestige streaming drama key-art frame with dramatic backlit silhouettes standing against misty midnight-blue and warm amber practical lighting, rich cinematic depth of field, and atmospheric color grading. Polished theatrical serif typography in luminous silver-white.";

      if (premiseExcerpt.trim()) {
        try {
          const llmRes = await chatWithCoDirector({
            model: body.model || "z-ai/glm-5.3:free",
            systemPromptOverride: POSTER_CONCEPT_SYSTEM_PROMPT,
            temperature: 0.4,
            messages: [
              {
                role: "user",
                content: `Series Title: "${exactTitle}"\n\nStory Premise / Manuscript Opening:\n${premiseExcerpt}`,
              },
            ],
          });
          if (llmRes.liveApiUsed && llmRes.reply?.trim().length > 20) {
            visualConcept = llmRes.reply.trim().slice(0, 600);
          }
        } catch {
          // Use fallback dramatic concept if free LLM is temporarily busy
        }
      }

      // Step B: Render 1:1 Series Key-Art Poster via OpenRouter POST /api/v1/images
      const posterPrompt = `Prestige streaming microdrama series key-art poster in 1:1 square format. Scene: ${visualConcept}. Typography: Prominently display ONLY the exact series title '${exactTitle}' integrated cleanly into the composition in polished theatrical poster typography that matches the genre mood, with high legibility and balanced framing. Render ONLY the exact title text '${exactTitle}' — no subtitles, no taglines, no actor names, no dates, no studio logos, no ratings, and no watermarks.`;

      const baseUrl =
        process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
      const imgRes = await fetch(`${baseUrl}/images`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer":
            process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
          "X-Title": "AI Microdrama Studio",
        },
        body: JSON.stringify({
          model: imageModel,
          prompt: posterPrompt,
          aspect_ratio: "1:1",
          resolution: "1K",
        }),
      });

      if (!imgRes.ok) {
        const errText = await imgRes.text();
        throw new Error(
          `OpenRouter Poster API failed (${imgRes.status}): ${errText.slice(0, 260)}`
        );
      }

      const data = (await imgRes.json()) as {
        data?: { b64_json?: string; url?: string }[];
        images?: { b64_json?: string; url?: string }[];
        usage?: { cost?: number };
      };

      const entry = data.data?.[0] || data.images?.[0];
      let imageBuffer: Buffer | null = null;
      if (entry?.b64_json) {
        imageBuffer = Buffer.from(entry.b64_json, "base64");
      } else if (entry?.url) {
        const dl = await fetch(entry.url);
        if (!dl.ok) {
          throw new Error(`Failed to download poster image (${dl.status})`);
        }
        imageBuffer = Buffer.from(await dl.arrayBuffer());
      }

      if (!imageBuffer || imageBuffer.length < 512) {
        throw new Error("OpenRouter returned an empty poster image.");
      }

      const postersDir = path.join(process.cwd(), "public", "assets", "posters");
      fs.mkdirSync(postersDir, { recursive: true });
      const filename = `${project.id}.jpg`;
      fs.writeFileSync(path.join(postersDir, filename), imageBuffer);

      const publicPosterUrl = `/assets/posters/${filename}?v=${Date.now()}`;
      const actualCost =
        typeof data.usage?.cost === "number" && data.usage.cost >= 0
          ? data.usage.cost
          : estimatedCost;
      commitSessionSpend(actualCost);

      db.update(projects)
        .set({
          posterPath: publicPosterUrl,
          posterStatus: "ready",
          posterPrompt,
        })
        .where(eq(projects.id, project.id))
        .run();

      const updated = db
        .select()
        .from(projects)
        .where(eq(projects.id, project.id))
        .get();

      return NextResponse.json({
        ok: true,
        costUsd: actualCost,
        project: updated,
      });
    } catch (genErr) {
      db.update(projects)
        .set({ posterStatus: "failed" })
        .where(eq(projects.id, project.id))
        .run();
      const message =
        genErr instanceof Error ? genErr.message : "Poster generation failed";
      return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate project poster";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
