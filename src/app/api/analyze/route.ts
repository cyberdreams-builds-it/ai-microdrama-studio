import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, episodes, projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import {
  type AssetV2Meta,
  type PacingTarget,
  parseProjectMeta,
} from "@/types/studio";

interface ExtractedEntity {
  name: string;
  kind: "human" | "animal" | "location" | "prop";
  description: string;
  voice?: string;
  landmarkLeft?: string;
  landmarkRight?: string;
  episodes: number[];
}

interface ExtractedAnalysis {
  episodes: { number: number; title: string; summary: string; scriptMd: string }[];
  entities: ExtractedEntity[];
  auditMd: string;
}

const ANIMAL_KEYWORDS =
  /\b(dog|hound|wolf|cat|horse|stallion|mare|raven|crow|bird|owl|fox|bear|snake|dragon|creature|beast|monster|tiger|lion)\b/i;

function deterministicExtract(
  projectTitle: string,
  manuscript: string,
  pacingTarget: PacingTarget = "auto",
  exactEpisodeCount?: number
): ExtractedAnalysis {
  const words = manuscript.split(/\s+/).filter(Boolean).length;
  const wordsPerEp =
    pacingTarget === "short" ? 180 : pacingTarget === "extended" ? 480 : 240;
  const epCount =
    pacingTarget === "exact" &&
    typeof exactEpisodeCount === "number" &&
    exactEpisodeCount >= 1
      ? Math.min(20, Math.max(1, Math.round(exactEpisodeCount)))
      : Math.min(8, Math.max(1, Math.ceil(words / wordsPerEp)));

  const paragraphs = manuscript
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const perEp = Math.max(1, Math.ceil(paragraphs.length / epCount));
  const epList: ExtractedAnalysis["episodes"] = [];

  for (let i = 0; i < epCount; i++) {
    const slice = paragraphs.slice(i * perEp, (i + 1) * perEp);
    const body = slice.join("\n\n") || manuscript.slice(0, 500);
    const rawHeading =
      body
        .replace(/^#+\s*/, "")
        .split(/[.!?\n]/)[0]
        ?.trim()
        .slice(0, 44) || `Episode ${i + 1}`;
    epList.push({
      number: i + 1,
      title: rawHeading,
      summary: body.slice(0, 220),
      scriptMd: `### EPISODE ${i + 1} — ${rawHeading.toUpperCase()} (~60s)\n\n${body}`,
    });
  }

  // Extract screenplay character cues (ALL CAPS lines) or capitalized proper names
  const entityList: ExtractedEntity[] = [];
  const seenNames = new Set<string>();

  const cueMatches =
    manuscript.match(/^[A-Z][A-Z0-9 '\-]{2,26}$/gm)?.map((s) => s.trim()) ?? [];
  const bannedCues = new Set([
    "INT",
    "EXT",
    "NIGHT",
    "DAY",
    "CONTINUOUS",
    "CUT TO",
    "FADE IN",
    "FADE OUT",
    "EPISODE",
    "CHAPTER",
    "SCENE",
  ]);

  for (const cue of cueMatches) {
    if (
      bannedCues.has(cue) ||
      cue.startsWith("INT.") ||
      cue.startsWith("EXT.") ||
      cue.startsWith("EPISODE") ||
      cue.startsWith("CHAPTER")
    ) {
      continue;
    }
    const proper = cue
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    if (!seenNames.has(proper) && entityList.length < 6) {
      seenNames.add(proper);
      const isAnimal = ANIMAL_KEYWORDS.test(proper);
      entityList.push({
        name: proper,
        kind: isAnimal ? "animal" : "human",
        description: isAnimal
          ? `Recurring animal/creature presence (${proper}) extracted from manuscript action lines; distinct silhouette and natural movement.`
          : `Lead character (${proper}) extracted from script dialogue and blocking; expressive micro-acting, restrained posture, crisp catchlights.`,
        voice: isAnimal
          ? undefined
          : `"Measured natural register, clear diction, restrained 2.1 words-per-second pacing under tension."`,
        episodes: epList.map((e) => e.number),
      });
    }
  }

  // Fallback proper-noun character scan for prose novels
  if (entityList.filter((e) => e.kind === "human").length === 0) {
    const proseNames =
      manuscript.match(/\b[A-Z][a-z]{2,14}(?:\s+[A-Z][a-z]{2,14})?\b/g) ?? [];
    const ignoreWords = new Set([
      "The",
      "And",
      "But",
      "She",
      "His",
      "Her",
      "They",
      "When",
      "Then",
      "Behind",
      "Inside",
      "Chapter",
      "Episode",
      "Night",
      "Day",
      "Rain",
      "Open",
    ]);
    for (const candidate of proseNames) {
      const firstWord = candidate.split(/\s+/)[0];
      if (ignoreWords.has(firstWord) || seenNames.has(candidate)) continue;
      seenNames.add(candidate);
      const isAnimal = ANIMAL_KEYWORDS.test(candidate);
      entityList.push({
        name: candidate,
        kind: isAnimal ? "animal" : "human",
        description: `Primary character (${candidate}) identified in manuscript prose; distinct silhouette, controlled eye life, and grounded physical presence.`,
        voice: isAnimal
          ? undefined
          : `"Grounded natural timbre, controlled cadence, subtle vocal drop on high-stakes lines."`,
        episodes: [1],
      });
      if (entityList.length >= 3) break;
    }
  }

  if (entityList.length === 0) {
    entityList.push({
      name: "Protagonist",
      kind: "human",
      description:
        "Primary protagonist from manuscript; sharp silhouette contrast, measured posture, expressive eye catchlights.",
      voice: `"Clear mid-register voice, natural contractions, calm under pressure."`,
      episodes: [1],
    });
  }

  // Check if an animal/creature appears in prose
  const animalHit = manuscript.match(ANIMAL_KEYWORDS);
  if (
    animalHit &&
    !entityList.some((e) => e.kind === "animal")
  ) {
    const creatureLabel =
      animalHit[0].charAt(0).toUpperCase() + animalHit[0].slice(1).toLowerCase();
    entityList.push({
      name: `Scene ${creatureLabel}`,
      kind: "animal",
      description: `Story-significant ${creatureLabel.toLowerCase()} referenced in manuscript; clean multi-angle creature reference sheet on neutral studio grey.`,
      episodes: [1],
    });
  }

  // Extract Locations from INT./EXT. sluglines or environment nouns
  const slugMatches =
    manuscript.match(/^(?:INT\.|EXT\.|INT\/EXT\.)\s*([^\n\-–—]+)/gim) ?? [];
  if (slugMatches.length > 0) {
    for (const rawSlug of slugMatches.slice(0, 3)) {
      const cleanLoc = rawSlug
        .replace(/^(?:INT\.|EXT\.|INT\/EXT\.)\s*/i, "")
        .trim()
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      if (!seenNames.has(cleanLoc)) {
        seenNames.add(cleanLoc);
        entityList.push({
          name: cleanLoc,
          kind: "location",
          description: `Empty architectural establishing plate for ${cleanLoc}, zero people, opposing left/right physical landmarks to lock 180-degree camera axis.`,
          landmarkLeft: "Primary architectural anchor & cool directional window/ambient light",
          landmarkRight: "Opposing doorway/stairwell anchor & practical light fixture",
          episodes: epList.map((e) => e.number),
        });
      }
    }
  } else {
    entityList.push({
      name: "Primary Dramatic Set",
      kind: "location",
      description:
        "Empty establishing location plate extracted from manuscript setting, zero people, strong asymmetric left/right depth landmarks.",
      landmarkLeft: "Window / exterior threshold anchor (5600K ambient)",
      landmarkRight: "Interior doorway / structural wall fixture (4000K practical)",
      episodes: [1],
    });
  }

  // Extract Props
  const propMatch = manuscript.match(
    /\b(key|locker|manifest|envelope|letter|file|folder|phone|ring|watch|journal|notebook|photograph|badge|knife|glass|cup|briefcase)\b/i
  );
  const propNoun = propMatch
    ? propMatch[0].charAt(0).toUpperCase() + propMatch[0].slice(1).toLowerCase()
    : "Hero Story Prop";

  entityList.push({
    name: propNoun,
    kind: "prop",
    description: `Four-view prop reference sheet on neutral mid-grey backdrop: ${propNoun} from manuscript turning point, crisp macro surface detail, zero text watermarks.`,
    episodes: [1],
  });

  const charCount = entityList.filter(
    (e) => e.kind === "human" || e.kind === "animal"
  ).length;
  const locCount = entityList.filter((e) => e.kind === "location").length;
  const propCount = entityList.filter((e) => e.kind === "prop").length;

  const auditMd = `## Literary Adaptation Audit — ${projectTitle}

### 1. Core Dramatic Spine
- **Source Volume:** ${words} words mapped across **${epCount} serialized episode${epCount > 1 ? "s" : ""}**
- **Extracted Breakdown:** ${charCount} characters, ${locCount} asymmetric locations, ${propCount} hero props
- **Pacing Target:** 65–90 spoken words per 60s episode (~2.1 words/sec) ending on a silent 2.0s cliffhanger reaction close-up.

### 2. Visual Translation & Continuity Plan
- **Characters:** ${entityList
    .filter((e) => e.kind === "human" || e.kind === "animal")
    .map((e) => `${e.name} (${e.kind})`)
    .join(", ")}
- **Locations:** ${entityList
    .filter((e) => e.kind === "location")
    .map((e) => e.name)
    .join(", ")}
- **Props:** ${entityList
    .filter((e) => e.kind === "prop")
    .map((e) => e.name)
    .join(", ")}

---

## Serialized Episode Map
${epList
  .map(
    (ep) =>
      `- **Episode ${ep.number} — ${ep.title} (~60s):** ${ep.summary.replace(/\n+/g, " ")}`
  )
  .join("\n")}`;

  return { episodes: epList, entities: entityList, auditMd };
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      sourceText?: string;
      model?: string;
      elapsedSec?: number;
      pacingTarget?: PacingTarget;
      exactEpisodeCount?: number;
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
        {
          error:
            "Paste or upload manuscript text before running Analyze Script.",
        },
        { status: 400 }
      );
    }

    // Save untouched raw text first
    db.update(projects)
      .set({ sourceText: manuscript })
      .where(eq(projects.id, project.id))
      .run();

    const pacingTarget: PacingTarget = body.pacingTarget ?? "auto";
    const exactEpisodeCount =
      typeof body.exactEpisodeCount === "number" && body.exactEpisodeCount >= 1
        ? Math.min(20, Math.max(1, Math.round(body.exactEpisodeCount)))
        : undefined;

    const baseExtracted = deterministicExtract(
      project.title,
      manuscript,
      pacingTarget,
      exactEpisodeCount
    );

    const pacingInstruction =
      pacingTarget === "exact" && exactEpisodeCount
        ? `Split the script into EXACTLY ${exactEpisodeCount} episode${exactEpisodeCount === 1 ? "" : "s"}.`
        : pacingTarget === "short"
          ? "Target Short pacing: 45–60s per episode."
          : pacingTarget === "extended"
            ? "Target Extended pacing: 2–3 minutes per episode."
            : "Target Auto pacing: 60–90s per episode.";

    // Attempt OpenRouter LLM enrichment via Engine 1 v3.0
    let finalAuditMd = baseExtracted.auditMd;
    let liveApiUsed = false;

    try {
      const aiResponse = await chatWithCoDirector({
        model: body.model || "z-ai/glm-5.3:free",
        messages: [
          {
            role: "user",
            content: `Perform Engine 1 Step 2 (Literary Adaptation Audit) and Step 3 (Serialized Episode Map) on "${project.title}". Pacing target: ${pacingInstruction}

STRICT OUTPUT RULES:
1. Output pure structured Studio Markdown with NO conversational sign-offs, greetings, or "Next Step" footers.
2. Keep table cells concise and avoid raw HTML tags where standard punctuation works.
3. Distinct Episode Cliffhangers: Every episode in the Serialized Episode Map must end on a unique dramatic beat — never repeat or recycle the same cliffhanger or ending event across consecutive episodes.

Also return a JSON block fenced in \`\`\`json ... \`\`\` with shape {"episodes":[{"number":1,"title":"...","summary":"..."}],"entities":[{"name":"...","kind":"human|animal|location|prop","description":"...","landmarkLeft":"...","landmarkRight":"...","episodes":[1]}]} followed by your markdown audit:\n\n${manuscript.slice(0, 12000)}`,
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

      liveApiUsed = aiResponse.liveApiUsed;
      if (aiResponse.liveApiUsed && aiResponse.reply) {
        const jsonFence = aiResponse.reply.match(/```json\s*([\s\S]*?)```/i);
        if (jsonFence?.[1]) {
          try {
            const parsed = JSON.parse(jsonFence[1]) as Partial<{
              episodes: { number: number; title: string; summary: string }[];
              entities: ExtractedEntity[];
            }>;
            if (Array.isArray(parsed.episodes) && parsed.episodes.length > 0) {
              baseExtracted.episodes = parsed.episodes.map((ep, idx) => ({
                number: ep.number || idx + 1,
                title: ep.title || `Episode ${idx + 1}`,
                summary: ep.summary || "",
                scriptMd: `### EPISODE ${ep.number || idx + 1} — ${(ep.title || `Episode ${idx + 1}`).toUpperCase()} (~60s)\n\n${ep.summary || ""}`,
              }));
            }
            if (Array.isArray(parsed.entities) && parsed.entities.length > 0) {
              baseExtracted.entities = parsed.entities.map((ent) => ({
                name: ent.name || "Unnamed Asset",
                kind:
                  ent.kind === "animal" ||
                  ent.kind === "location" ||
                  ent.kind === "prop"
                    ? ent.kind
                    : "human",
                description: ent.description || "",
                landmarkLeft: ent.landmarkLeft,
                landmarkRight: ent.landmarkRight,
                episodes:
                  Array.isArray(ent.episodes) && ent.episodes.length > 0
                    ? ent.episodes
                    : [1],
              }));
            }
          } catch {
            // Keep deterministic structural entities if JSON block had formatting noise
          }
          finalAuditMd =
            aiResponse.reply.replace(/```json[\s\S]*?```/i, "").trim() ||
            baseExtracted.auditMd;
        } else {
          finalAuditMd = aiResponse.reply;
        }
        // Strip trailing conversational footers before persisting
        finalAuditMd = finalAuditMd
          .replace(
            /\n+(?:---|\*\*\*|___)\s*\n+\s*(?:\*\*|__)?(?:next\s+steps?|would you like|let me know|ready to|shall i|if you(?:'|’)?d like|hope this helps)\b[\s\S]*$/i,
            ""
          )
          .replace(/\n+(?:---|\*\*\*|___)\s*$/, "")
          .trim();
      }
    } catch {
      // Graceful fallback to deterministic extraction when rate-limited/offline
    }

    // Save extracted episodes if none exist yet
    const existingEpisodes = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, project.id))
      .all();

    if (existingEpisodes.length === 0) {
      for (const ep of baseExtracted.episodes) {
        const epChars = baseExtracted.entities
          .filter((e) => e.kind === "human" || e.kind === "animal")
          .map((c) => ({
            name: c.name,
            wardrobe: "Master reference sheet baseline",
            props: "None assigned yet",
            state: "Opening scene state",
          }));

        db.insert(episodes)
          .values({
            id: `ep_${crypto.randomUUID().slice(0, 8)}`,
            projectId: project.id,
            episodeNumber: ep.number,
            title: ep.title,
            scriptMd: ep.scriptMd,
            continuityLedgerJson: JSON.stringify({
              timeOfDay: "Establish lighting & Kelvin WB",
              characters: epChars,
            }),
          })
          .run();
      }
    }

    // Save extracted Characters (human vs animal), Locations, and Props with ZERO images generated
    const existingAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();

    const meta = parseProjectMeta(project.paletteJson);
    const nextAssetMeta: Record<string, AssetV2Meta> = {
      ...(meta.assetMeta ?? {}),
    };

    if (existingAssets.length === 0) {
      for (const ent of baseExtracted.entities) {
        const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
        const assetType =
          ent.kind === "location"
            ? "location_plate"
            : ent.kind === "prop"
              ? "prop_sheet"
              : ent.kind === "animal"
                ? "animal_sheet"
                : "character_sheet";

        const promptPrefix =
          ent.kind === "human"
            ? `Fixed Three-View Headless Character Reference Sheet (16:9) on neutral mid-grey studio backdrop, zero film grain: ${ent.name}. `
            : ent.kind === "animal"
              ? `Clean Three-View Creature/Animal Reference Sheet (16:9) on neutral mid-grey backdrop, zero film grain: ${ent.name}. `
              : ent.kind === "location"
                ? `Empty architectural establishing location plate, ZERO people: ${ent.name}. `
                : `Four-view Prop Reference Sheet on neutral mid-grey studio backdrop: ${ent.name}. `;

        db.insert(assets)
          .values({
            id,
            projectId: project.id,
            type: assetType,
            label: ent.name,
            actingProfile: ent.description,
            lockedVoice: ent.voice ?? null,
            landmarkLeft:
              ent.kind === "location"
                ? ent.landmarkLeft || "Camera-left architectural anchor"
                : null,
            landmarkRight:
              ent.kind === "location"
                ? ent.landmarkRight || "Opposing camera-right landmark"
                : null,
            imagePrompt: `${promptPrefix}${ent.description}`,
            localFilePath: null, // Strictly zero images generated during Stage 1 analysis
            isLocked: 0,
          })
          .run();

        nextAssetMeta[id] = {
          entityKind: ent.kind,
          episodeNumbers: ent.episodes,
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        };
      }
    }

    const refreshedEpisodes = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, project.id))
      .all();
    const refreshedAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();

    const charCount = refreshedAssets.filter(
      (a) => a.type === "character_sheet" || a.type === "animal_sheet"
    ).length;
    const locCount = refreshedAssets.filter(
      (a) => a.type === "location_plate"
    ).length;
    const propCount = refreshedAssets.filter(
      (a) => a.type === "prop_sheet"
    ).length;

    const updatedMeta = {
      ...meta,
      pacingTarget,
      exactEpisodeCount,
      analysisElapsedSec:
        body.elapsedSec !== undefined
          ? Math.max(1, Math.round(body.elapsedSec))
          : meta.analysisElapsedSec ?? 4,
      checklist: {
        readScript: true,
        episodeCount: refreshedEpisodes.length,
        characterCount: charCount,
        locationCount: locCount,
        propCount: propCount,
      },
      assetMeta: nextAssetMeta,
    };

    db.update(projects)
      .set({
        auditMd: finalAuditMd,
        paletteJson: JSON.stringify(updatedMeta),
      })
      .where(eq(projects.id, project.id))
      .run();

    return NextResponse.json({
      ok: true,
      auditMd: finalAuditMd,
      checklist: updatedMeta.checklist,
      liveApiUsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Script analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
