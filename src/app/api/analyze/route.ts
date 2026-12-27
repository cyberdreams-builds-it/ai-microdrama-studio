import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { episodes, projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      sourceText?: string;
      model?: string;
    };

    if (!body.projectId) {
      return NextResponse.json(
        { error: "projectId is required" },
        { status: 400 }
      );
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, body.projectId))
      .get();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const manuscript = (body.sourceText ?? project.sourceText ?? "").trim();
    if (!manuscript) {
      return NextResponse.json(
        { error: "Paste or upload manuscript text before running Analyze Script." },
        { status: 400 }
      );
    }

    // Persist latest manuscript text first
    db.update(projects)
      .set({ sourceText: manuscript })
      .where(eq(projects.id, project.id))
      .run();

    const words = manuscript.split(/\s+/).length;
    const targetEpisodeCount = Math.min(6, Math.max(1, Math.ceil(words / 240)));

    const aiResponse = await chatWithCoDirector({
      model: body.model || "z-ai/glm-5.3:free",
      messages: [
        {
          role: "user",
          content: `Run Engine 1 Step 2 (Literary Adaptation Audit) and Step 3 (Serialized Episode Map for ~${targetEpisodeCount} episodes of 60s each) on the following manuscript for "${project.title}":\n\n${manuscript.slice(0, 12000)}`,
        },
      ],
      context: {
        projectTitle: project.title,
        activeStage: 1,
        aspectRatio: project.defaultAspectRatio,
        videoModel: project.defaultVideoModel,
        imageModel: project.defaultImageModel,
        queueTier: "vip",
      },
    });

    const auditMd = aiResponse.liveApiUsed
      ? aiResponse.reply
      : buildStructuredLocalAudit(project.title, manuscript, targetEpisodeCount);

    db.update(projects)
      .set({ auditMd })
      .where(eq(projects.id, project.id))
      .run();

    // Generate clean Episode rows if none exist yet so Left Sidebar reveals Episodes after analysis
    const existingEpisodes = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, project.id))
      .all();

    if (existingEpisodes.length === 0) {
      const paragraphs = manuscript
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      for (let i = 1; i <= targetEpisodeCount; i++) {
        const chunk =
          paragraphs[i - 1] ||
          paragraphs[0] ||
          manuscript.slice(0, 320);
        const firstLine =
          chunk
            .replace(/^#+\s*/, "")
            .split(/[.!?\n]/)[0]
            ?.trim()
            .slice(0, 42) || `Part ${i}`;

        db.insert(episodes)
          .values({
            id: `ep_${crypto.randomUUID().slice(0, 8)}`,
            projectId: project.id,
            episodeNumber: i,
            title: firstLine,
            scriptMd: `### EPISODE ${i} — ${firstLine.toUpperCase()} (~60s)\n\n${chunk}`,
            continuityLedgerJson: JSON.stringify({
              timeOfDay: "Scene 1 — Establish Kelvin & Geography",
              characters: [],
            }),
          })
          .run();
      }
    }

    return NextResponse.json({
      ok: true,
      auditMd,
      liveApiUsed: aiResponse.liveApiUsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Script analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function buildStructuredLocalAudit(
  title: string,
  manuscript: string,
  epCount: number
): string {
  const words = manuscript.split(/\s+/).length;
  const sentences = manuscript
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);

  const hookLine = sentences[0] || manuscript.slice(0, 140);
  const quoteLines = manuscript.match(/"[^"]{12,140}"/g)?.slice(0, 4) ?? [];

  return `## Literary Adaptation Audit — ${title}

### 1. Core Dramatic Spine
- **Source Volume:** ${words} words (~${epCount} serialized 60s episode${epCount > 1 ? "s" : ""})
- **Opening Visual Hook:** ${hookLine}
- **Pacing Target:** 65–90 spoken words per 60s episode (~2.1 words/sec) with silent muscle-level cliffhanger reaction cut-offs.

### 2. Compression & Triage Plan
- **Keep:** Primary interpersonal confrontation and visible physical turning points.
- **Merge:** Cap speaking cast to 2–4 leads per episode and 1–3 asymmetric reusable locations.
- **Translate:** Convert internal prose reflections into observable eye shifts, posture changes, and hand-locked prop interactions.

### 3. Standout Verbatim Lines Detected
${quoteLines.length > 0 ? quoteLines.map((q) => `- ${q}`).join("\n") : "- Extract 3–5 high-subtext lines during Episode Script breakdown."}

---

## Serialized Episode Map (${epCount} Episode${epCount > 1 ? "s" : ""})
${Array.from({ length: epCount }, (_, idx) => `- **Episode ${idx + 1} (~60s):** Cold-open tension hook → mid-episode reversal at 0:30 → 2.5s silent extreme reaction close-up → hard cut to black.`).join("\n")}

*(Add \`OPENROUTER_API_KEY\` in \`.env.local\` for live LLM literary decomposition via OpenRouter.)*`;
}
