import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, episodes, projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import {
  inferPropViewCount,
  sanitizeVisualDescription,
} from "@/lib/prompts/stage-2-visual-prompts";
import {
  type AssetRoleTier,
  type AssetV2Meta,
  type CharacterActingProfile,
  computeAssetRiskPriority,
  type PacingTarget,
  parseProjectMeta,
  type SyncMissingCandidate,
} from "@/types/studio";

interface ExtractedEntity {
  name: string;
  kind: "human" | "animal" | "location" | "prop";
  summary?: string;
  description: string;
  visualPrompt?: string;
  viewCount?: 1 | 2;
  isHeroProp?: boolean;
  roleTier?: AssetRoleTier;
  screenTimeRank?: number;
  actingProfileData?: CharacterActingProfile;
  voice?: string;
  landmarkLeft?: string;
  landmarkRight?: string;
  episodes: number[];
}

interface ExtractedAnalysis {
  episodes: {
    number: number;
    title: string;
    summary: string;
    estimatedRuntimeSec: number;
    pacingBasis: "content_driven" | "manual_override";
    scriptMd: string;
  }[];
  entities: ExtractedEntity[];
  auditMd: string;
}

/**
 * Bottom-up runtime estimator for fallback extraction when an LLM omits runtime:
 * spokenTimeSec = estimatedSpokenWords / 2.2 + physicalActionSec + cliffhangerHoldSec (2.5s)
 */
function estimateBottomUpRuntimeSec(text: string): number {
  const clean = text.trim();
  if (!clean) return 35;
  const quotedChunks = clean.match(/["“”][^"“”]+["“”]/g) ?? [];
  const quotedWords = quotedChunks
    .join(" ")
    .replace(/["“”]/g, "")
    .split(/\s+/)
    .filter(Boolean).length;
  const totalWords = clean.split(/\s+/).filter(Boolean).length;
  const nonQuotedWords = Math.max(0, totalWords - quotedWords);
  // If dialogue quotes exist, use them directly + modest visual translation of action prose;
  // otherwise derive honest spoken + visual beats from the prose length.
  const estimatedSpokenWords =
    quotedWords > 0
      ? quotedWords + Math.round(nonQuotedWords * 0.18)
      : Math.round(totalWords * 0.42);
  const spokenTimeSec = estimatedSpokenWords / 2.2;
  const beatCount = Math.max(
    2,
    clean
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean).length
  );
  const physicalActionSec = Math.min(34, Math.max(8, beatCount * 3.5));
  const cliffhangerHoldSec = 2.5;
  return Math.max(
    20,
    Math.min(180, Math.round(spokenTimeSec + physicalActionSec + cliffhangerHoldSec))
  );
}

const ANIMAL_KEYWORDS =
  /\b(dog|hound|wolf|cat|horse|stallion|mare|raven|crow|bird|owl|fox|bear|snake|dragon|creature|beast|monster|tiger|lion)\b/i;

const GENERIC_LOCATION_NAME_RE =
  /^(primary dramatic set|default set|default location|generic location|main location|location\s*\d+|set\s*\d+|scene\s*\d+|unnamed(\s+asset|\s+location)?)$/i;

const INVALID_CHARACTER_NAME_RE =
  /^(regardless|shit|damn|fuck|hell|crap|bastard|however|meanwhile|suddenly|actually|finally|anyway|although|because|before|after|still|never|always|maybe|perhaps|really|just|only|even|here|there|where|what|why|how|when|then|well|yes|no|oh|ah|uh|wait|stop|look|come|let|please|sorry|thanks|thank|hello|hey|goodbye|bye|today|tonight|tomorrow|yesterday|morning|evening|night|day|chapter|episode|scene|part|act|protagonist|antagonist|narrator|character\s*\d+|person\s*\d+|figure\s*\d+|unnamed(\s+character)?|the|and|but|for|nor|yet|with|from|into|onto|upon|over|under|behind|inside|outside|through|during|without|within|between|among|against|towards?|about|above|below|across|around|she|her|hers|his|him|they|them|their|this|that|these|those|some|many|most|each|every|either|neither|both|much|more|other|another|such|none|nothing|something|everything|someone|anyone|everyone|nobody)$/i;

function isGenericLocationName(name: string): boolean {
  return GENERIC_LOCATION_NAME_RE.test(name.trim());
}

function isInvalidCharacterName(name: string): boolean {
  const cleaned = name.trim();
  if (!cleaned || cleaned.length < 2) return true;
  return INVALID_CHARACTER_NAME_RE.test(cleaned);
}

function asString(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function asEpisodeNumbers(val: unknown): number[] {
  if (!Array.isArray(val)) return [1];
  const nums = val
    .map((v) => (typeof v === "number" ? v : Number.parseInt(String(v), 10)))
    .filter((n) => Number.isFinite(n) && n >= 1);
  return nums.length > 0 ? nums : [1];
}

function normalizeRoleTier(
  rawVal: unknown,
  kind: ExtractedEntity["kind"],
  fallbackIndex = 0
): AssetRoleTier {
  const s = asString(rawVal).toLowerCase();
  if (kind === "location") {
    if (s === "primary" || s === "lead" || s === "hero" || s === "main") {
      return "primary";
    }
    if (s === "secondary" || s === "supporting" || s === "minor") {
      return "secondary";
    }
    return fallbackIndex === 0 ? "primary" : "secondary";
  }
  if (s === "lead" || s === "primary" || s === "protagonist" || s === "main") {
    return "lead";
  }
  if (s === "minor" || s === "background" || s === "extra") {
    return "minor";
  }
  if (s === "supporting" || s === "secondary") {
    return "supporting";
  }
  return kind === "human" && fallbackIndex < 2 ? "lead" : "supporting";
}

function buildInferredActingProfile(roleTier: AssetRoleTier): CharacterActingProfile {
  if (roleTier === "lead") {
    return {
      source: "inferred",
      baselineMask:
        "Composed, alert posture with steady direct eye contact and measured, deliberate physical tempo.",
      tacticUnderPressure:
        "Holds ground quietly, lowers vocal volume rather than raising it, and locks gaze to force the other person to blink first.",
      crackPoint:
        "A brief sharp inhale through the nose and a subtle jaw clench before looking slightly away to regain composure.",
      optionalTells: [
        "Slowly exhales and stills both hands before delivering a decisive line (optional, only when scene tension fits)",
      ],
    };
  }
  return {
    source: "inferred",
    baselineMask:
      "Grounded, natural everyday posture with attentive eye tracking and unhurried movement.",
    tacticUnderPressure:
      "Shifts weight guardedly, keeps responses brief and guarded, and watches for openings before reacting.",
    crackPoint:
      "Eyes dart briefly downward with a tight swallow when caught off guard.",
    optionalTells: [],
  };
}

function normalizeRawActingProfile(
  rawObj: unknown,
  roleTier: AssetRoleTier
): CharacterActingProfile {
  if (rawObj && typeof rawObj === "object" && !Array.isArray(rawObj)) {
    const obj = rawObj as Record<string, unknown>;
    const rawSource = asString(obj.source).toLowerCase();
    const source: CharacterActingProfile["source"] =
      rawSource === "script_extracted" || rawSource === "from_script" || rawSource === "script"
        ? "script_extracted"
        : rawSource === "user_edited"
          ? "user_edited"
          : "inferred";
    const baselineMask = asString(
      obj.baselineMask || obj.baseline_mask || obj.baseline
    );
    const tacticUnderPressure = asString(
      obj.tacticUnderPressure || obj.tactic_under_pressure || obj.tactic
    );
    const crackPoint = asString(obj.crackPoint || obj.crack_point || obj.crack);
    const rawTells = obj.optionalTells ?? obj.optional_tells;
    const optionalTells = Array.isArray(rawTells)
      ? rawTells
          .map((t) => asString(t))
          .filter(Boolean)
          .slice(0, 4)
      : [];

    if (baselineMask || tacticUnderPressure || crackPoint) {
      const fallback = buildInferredActingProfile(roleTier);
      return {
        source,
        baselineMask: baselineMask || fallback.baselineMask,
        tacticUnderPressure:
          tacticUnderPressure || fallback.tacticUnderPressure,
        crackPoint: crackPoint || fallback.crackPoint,
        optionalTells,
      };
    }
  }
  return buildInferredActingProfile(roleTier);
}

function normalizeRawLocation(
  raw: Record<string, unknown>,
  locIndex = 0
): ExtractedEntity | null {
  const name = asString(raw.name || raw.label || raw.title);
  if (!name || isGenericLocationName(name)) return null;

  const summary = asString(raw.summary || raw.description || raw.environment);
  const visualPrompt = asString(
    raw.visualPrompt || raw.visual_prompt || raw.prompt || summary
  );
  const landmarkLeft = asString(
    raw.leftLandmark || raw.left_landmark || raw.landmarkLeft || raw.landmark_left
  );
  const landmarkRight = asString(
    raw.rightLandmark || raw.right_landmark || raw.landmarkRight || raw.landmark_right
  );
  const roleTier = normalizeRoleTier(
    raw.roleTier ?? raw.role_tier ?? raw.tier,
    "location",
    locIndex
  );

  return {
    name,
    kind: "location",
    roleTier,
    summary: summary || visualPrompt || name,
    description: summary || visualPrompt || name,
    visualPrompt: visualPrompt || summary || name,
    landmarkLeft: landmarkLeft || undefined,
    landmarkRight: landmarkRight || undefined,
    episodes: asEpisodeNumbers(raw.episodes),
  };
}

const STRICT_JSON_EXTRACTOR_SYSTEM_PROMPT =
  "You are a fast, strict JSON data extractor for an AI microdrama film studio. Output ONLY one valid raw JSON object matching the requested schema. Do NOT include markdown prose, code fences, comments, or trailing commas. Keep string values concise and valid JSON.";

function tryParseJsonWithRepair(raw: string): Record<string, unknown> | null {
  const attempt = (s: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(s) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
    return null;
  };

  const direct = attempt(raw);
  if (direct) return direct;

  // Repair common LLM JSON flaws: smart quotes, single-line comments, trailing commas
  const repaired = raw
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,\s*([}\]])/g, "$1")
    .trim();

  const afterRepair = attempt(repaired);
  if (afterRepair) return afterRepair;

  // Salvage truncated JSON array responses (e.g. {"entities":[{...},{...},{"name":"cut...)
  const arrayMatch = repaired.match(
    /\{\s*"(entities|characters|locations|sets|cast)"\s*:\s*\[/i
  );
  if (arrayMatch) {
    let cursor = repaired.lastIndexOf("}");
    while (cursor > arrayMatch[0].length) {
      const candidate = `${repaired.slice(0, cursor + 1)}]}`.replace(
        /,\s*([}\]])/g,
        "$1"
      );
      const salvaged = attempt(candidate);
      if (salvaged) return salvaged;
      cursor = repaired.lastIndexOf("}", cursor - 1);
    }
  }

  return null;
}

function extractJsonObjectFromText(reply: string): Record<string, unknown> | null {
  const candidates: string[] = [];
  const fencedMatches = reply.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
  for (const m of fencedMatches) {
    if (m[1]) candidates.push(m[1].trim());
  }

  const firstBrace = reply.indexOf("{");
  const lastBrace = reply.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(reply.slice(firstBrace, lastBrace + 1).trim());
  } else if (firstBrace !== -1) {
    // Handle completely unclosed truncated JSON
    candidates.push(reply.slice(firstBrace).trim());
  }

  for (const raw of candidates) {
    const parsed = tryParseJsonWithRepair(raw);
    if (parsed) return parsed;
  }
  return null;
}

function extractNormalizedEntitiesFromParsed(
  parsed: Record<string, unknown>
): ExtractedEntity[] {
  const out: ExtractedEntity[] = [];
  const seenKey = new Set<string>();

  const pushUnique = (ent: ExtractedEntity | null) => {
    if (!ent || !ent.name.trim()) return;
    const key = `${ent.kind}:${ent.name.trim().toLowerCase()}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    out.push(ent);
  };

  let charIdx = 0;
  let locIdx = 0;

  if (Array.isArray(parsed.entities)) {
    for (const item of parsed.entities) {
      if (!item || typeof item !== "object") continue;
      const raw = item as Record<string, unknown>;
      const rawKind = asString(raw.kind || raw.type).toLowerCase();
      if (
        rawKind === "location" ||
        rawKind === "location_plate" ||
        rawKind === "set" ||
        rawKind === "setting" ||
        rawKind === "environment"
      ) {
        pushUnique(normalizeRawLocation(raw, locIdx++));
      } else {
        const name = asString(raw.name || raw.label);
        if (!name) continue;
        const kind: ExtractedEntity["kind"] =
          rawKind === "animal" || rawKind === "animal_sheet" || rawKind === "creature"
            ? "animal"
            : rawKind === "prop" || rawKind === "prop_sheet"
              ? "prop"
              : "human";
        if ((kind === "human" || kind === "animal") && isInvalidCharacterName(name)) {
          continue;
        }
        const vc = raw.viewCount ?? raw.view_count;
        const thisCharIdx = kind === "human" || kind === "animal" ? charIdx++ : 0;
        const roleTier = normalizeRoleTier(
          raw.roleTier ?? raw.role_tier ?? raw.tier,
          kind,
          thisCharIdx
        );
        const rawRank = Number(
          raw.screenTimeRank ?? raw.screen_time_rank ?? thisCharIdx + 1
        );
        const screenTimeRank =
          Number.isFinite(rawRank) && rawRank >= 1
            ? Math.round(rawRank)
            : thisCharIdx + 1;
        const isHeroProp =
          kind === "prop"
            ? Boolean(
                raw.isHeroProp ??
                  raw.is_hero_prop ??
                  (vc === 2 ? true : false)
              )
            : undefined;
        const actingProfileData =
          kind === "human"
            ? normalizeRawActingProfile(
                raw.actingProfile ?? raw.acting_profile,
                roleTier
              )
            : undefined;

        pushUnique({
          name,
          kind,
          roleTier,
          screenTimeRank:
            kind === "human" || kind === "animal" ? screenTimeRank : undefined,
          isHeroProp,
          actingProfileData,
          summary: asString(raw.summary || raw.description),
          description: asString(raw.description || raw.summary),
          visualPrompt: asString(raw.visualPrompt || raw.visual_prompt || raw.description),
          viewCount: vc === 1 || vc === 2 ? vc : undefined,
          voice: asString(raw.voice) || undefined,
          episodes: asEpisodeNumbers(raw.episodes),
        });
      }
    }
  }

  // Accept flexible top-level character array aliases: characters, cast
  for (const alias of ["characters", "cast"] as const) {
    const arr = parsed[alias];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (!item || typeof item !== "object") continue;
        const raw = item as Record<string, unknown>;
        const name = asString(raw.name || raw.label);
        if (!name || isInvalidCharacterName(name)) continue;
        const rawKind = asString(raw.kind || raw.type).toLowerCase();
        const kind: ExtractedEntity["kind"] =
          rawKind === "animal" || rawKind === "animal_sheet" || rawKind === "creature"
            ? "animal"
            : "human";
        const thisCharIdx = charIdx++;
        const roleTier = normalizeRoleTier(
          raw.roleTier ?? raw.role_tier ?? raw.tier,
          kind,
          thisCharIdx
        );
        const rawRank = Number(
          raw.screenTimeRank ?? raw.screen_time_rank ?? thisCharIdx + 1
        );
        const screenTimeRank =
          Number.isFinite(rawRank) && rawRank >= 1
            ? Math.round(rawRank)
            : thisCharIdx + 1;
        const actingProfileData =
          kind === "human"
            ? normalizeRawActingProfile(
                raw.actingProfile ?? raw.acting_profile,
                roleTier
              )
            : undefined;

        pushUnique({
          name,
          kind,
          roleTier,
          screenTimeRank,
          actingProfileData,
          summary: asString(raw.summary || raw.description),
          description: asString(raw.description || raw.summary),
          visualPrompt: asString(raw.visualPrompt || raw.visual_prompt || raw.description),
          voice: asString(raw.voice) || undefined,
          episodes: asEpisodeNumbers(raw.episodes),
        });
      }
    }
  }

  // Accept flexible top-level location array aliases: locations, sets, settings, environments
  for (const alias of ["locations", "sets", "settings", "environments"] as const) {
    const arr = parsed[alias];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (!item || typeof item !== "object") continue;
        pushUnique(normalizeRawLocation(item as Record<string, unknown>, locIdx++));
      }
    }
  }

  return out;
}

async function runStructuredCastRetry(params: {
  model: string;
  projectTitle: string;
  manuscript: string;
  auditMd: string;
  defaultAspectRatio: string;
  defaultVideoModel: string;
  defaultImageModel: string;
}): Promise<{ characters: ExtractedEntity[]; error?: string }> {
  try {
    const retryResponse = await chatWithCoDirector({
      model: params.model,
      systemPromptOverride: STRICT_JSON_EXTRACTOR_SYSTEM_PROMPT,
      temperature: 0.1,
      jsonMode: true,
      messages: [
        {
          role: "user",
          content: `Extract ONLY real story characters (human or animal/creature) who PHYSICALLY APPEAR ON SCREEN in the scenes of "${params.projectTitle}" using BOTH the manuscript and the Stage 1 Audit below.

STRICT RULES:
- Output ONLY one valid JSON object matching the schema below.
- ON-SCREEN ONLY: Include ONLY characters who physically appear on camera in a scene. NEVER include characters who are merely mentioned by name in dialogue, memories, backstory, or internal monologue without appearing on screen!
- NEVER output everyday words, adverbs, exclamations, pronouns, or placeholders like "Regardless", "Shit", "Protagonist", or "Character 1".
- "kind": "human" for people (including human-form supernatural characters) or "animal" for non-human creatures/animals.
- "roleTier": "lead" (appears in most scenes / drives the dramatic spine), "supporting", or "minor", plus integer "screenTimeRank" (1 = highest screen time).
- "summary" & "description": ONLY concrete permanent physical identity and initial wearable clothing/footwear drawn from the manuscript (age range, gender, hair, build, specific outfit). ZERO handheld props, ZERO transient actions, ZERO plot lore, ZERO extra people.
- "actingProfile" (for human characters — SCRIPT-FIRST HIERARCHY & WARDROBE-AGNOSTIC):
  1. Mine the manuscript FIRST for any explicit personality traits, temperament notes, emotional patterns, or recurring physical habits written by the author -> lock directly into actingProfile and set "source": "script_extracted".
  2. ONLY when the manuscript leaves physical temperament unspecified, infer a grounded, restrained profile fitting their dramatic role and set "source": "inferred".
  3. WARDROBE-AGNOSTIC: Write "baselineMask", "tacticUnderPressure", and "crackPoint" using pure body language, breathing, gaze, and pacing — NEVER hard-code outfit-specific or prop-specific tics into core temperament. Put any conditional micro-habit strictly inside "optionalTells".

EXACT JSON SCHEMA:
{
  "characters": [
    {
      "name": "Character Name",
      "kind": "human",
      "roleTier": "lead",
      "screenTimeRank": 1,
      "summary": "Concrete physical appearance and initial wearable wardrobe only",
      "description": "Concrete physical appearance and initial wearable wardrobe only",
      "voice": "Timbre, register, pacing, emotional baseline",
      "actingProfile": {
        "source": "script_extracted",
        "baselineMask": "Default posture, eye contact, and physical tempo (wardrobe-agnostic)",
        "tacticUnderPressure": "How they push back, deflect, or control a confrontation",
        "crackPoint": "Subtle physical shift revealing composure slipping",
        "optionalTells": ["Optional conditional micro-habit"]
      },
      "episodes": [1]
    }
  ]
}

STAGE 1 AUDIT / EPISODE MAP:
${params.auditMd.slice(0, 5000)}

MANUSCRIPT:
${params.manuscript.slice(0, 12000)}`,
        },
      ],
    });

    if (!retryResponse.liveApiUsed || !retryResponse.reply) {
      return {
        characters: [],
        error: "OpenRouter did not return a live response during cast extraction.",
      };
    }

    const parsed = extractJsonObjectFromText(retryResponse.reply);
    if (!parsed) {
      return {
        characters: [],
        error: "Model returned malformed JSON during cast extraction.",
      };
    }

    const characters = extractNormalizedEntitiesFromParsed(parsed).filter(
      (e) =>
        (e.kind === "human" || e.kind === "animal") &&
        !isInvalidCharacterName(e.name)
    );
    if (characters.length === 0) {
      return {
        characters: [],
        error: "No valid story characters were found in the structured retry response.",
      };
    }

    return { characters };
  } catch (err) {
    return {
      characters: [],
      error:
        err instanceof Error
          ? `Cast extraction failed: ${err.message}`
          : "Cast extraction failed. Click Retry Cast Extraction.",
    };
  }
}

async function runStructuredSyncAll(params: {
  model: string;
  projectTitle: string;
  manuscript: string;
  auditMd: string;
  defaultAspectRatio: string;
  defaultVideoModel: string;
  defaultImageModel: string;
}): Promise<{ entities: ExtractedEntity[]; error?: string }> {
  const promptText = `Extract ONLY the on-screen Characters (human or animal/creature), concrete physical Locations, and key physical Props that ACTUALLY APPEAR ON CAMERA in "${params.projectTitle}" using BOTH the manuscript and Stage 1 Audit below.

STRICT RULES:
- Output ONLY one valid JSON object (zero prose, zero code fences, zero comments).
- CHARACTERS ("kind": "human" or "animal"): ONLY characters who PHYSICALLY APPEAR ON SCREEN in the scenes of this script. NEVER include characters who are only mentioned by name in dialogue, memories, backstory, or thoughts without appearing on camera! NEVER output everyday words or placeholders ("Regardless", "Shit", "Protagonist", "Character 1"). Tag "roleTier": "lead" | "supporting" | "minor" and "screenTimeRank": 1..N. Describe ONLY permanent physical appearance and initial wearable wardrobe/footwear grounded in the script — zero handheld props, zero transient actions, zero plot lore. Include "actingProfile" (mine manuscript FIRST for explicit author-written traits -> "source": "script_extracted"; infer ONLY if missing -> "source": "inferred"; strictly wardrobe-agnostic body language/gaze/breathing, conditional habits only in "optionalTells").
- LOCATIONS ("kind": "location"): ONLY concrete physical sets where scenes actually take place (1-4 per episode) with a specific story-grounded name (NEVER "Primary Dramatic Set" or "Location 1"), "roleTier": "primary" (hero set with most beats) or "secondary", clean physical summary, concrete story-specific "leftLandmark" & "rightLandmark", and pure wide-angle "visualPrompt".
- PROPS ("kind": "prop"): Key physical story objects actively seen/used on screen with pure physical shape/material/color/wear description (no plot lore), "viewCount": 1 (simple object) or 2 (two distinct sides or open/closed state), and "isHeroProp": true | false.
- Keep descriptions concise (1 sentence each) so the JSON stays fast and compact.

EXACT JSON SCHEMA:
{
  "entities": [
    {
      "name": "Character Name",
      "kind": "human",
      "roleTier": "lead",
      "screenTimeRank": 1,
      "summary": "Concrete physical appearance and initial wearable wardrobe only",
      "description": "Concrete physical appearance and initial wearable wardrobe only",
      "voice": "Vocal register and pacing",
      "actingProfile": {
        "source": "script_extracted",
        "baselineMask": "Wardrobe-agnostic posture, gaze, tempo",
        "tacticUnderPressure": "How they push back or deflect",
        "crackPoint": "Subtle physical crack when composure slips",
        "optionalTells": []
      },
      "episodes": [1]
    },
    {
      "name": "Specific Story Location",
      "kind": "location",
      "roleTier": "primary",
      "summary": "Concrete physical architecture, materials, lighting mood, time of day",
      "leftLandmark": "Specific camera-left architectural anchor",
      "rightLandmark": "Specific camera-right architectural anchor",
      "visualPrompt": "Pure wide-angle architectural environment description",
      "episodes": [1]
    },
    {
      "name": "Hero Prop Name",
      "kind": "prop",
      "viewCount": 1,
      "isHeroProp": true,
      "summary": "Pure physical shape, material, color, finish, and wear",
      "description": "Pure physical shape, material, color, finish, and wear",
      "episodes": [1]
    }
  ]
}

STAGE 1 AUDIT / EPISODE MAP:
${params.auditMd.slice(0, 4500)}

MANUSCRIPT:
${params.manuscript.slice(0, 11000)}`;

  try {
    let lastError = "Model returned malformed JSON during script sync.";

    for (let attempt = 0; attempt < 2; attempt++) {
      const syncResponse = await chatWithCoDirector({
        model: params.model,
        systemPromptOverride: STRICT_JSON_EXTRACTOR_SYSTEM_PROMPT,
        temperature: 0.1,
        jsonMode: true,
        messages: [
          {
            role: "user",
            content:
              attempt === 0
                ? promptText
                : `${promptText}\n\nIMPORTANT: Your previous response was not valid JSON. Return ONLY raw valid JSON starting with { and ending with }.`,
          },
        ],
      });

      if (!syncResponse.liveApiUsed || !syncResponse.reply) {
        lastError =
          "OpenRouter did not return a live response during script sync.";
        continue;
      }

      const parsed = extractJsonObjectFromText(syncResponse.reply);
      if (!parsed) {
        lastError = "Model returned malformed JSON during script sync.";
        continue;
      }

      const entities = extractNormalizedEntitiesFromParsed(parsed).filter(
        (e) => {
          if (e.kind === "location") return !isGenericLocationName(e.name);
          if (e.kind === "human" || e.kind === "animal")
            return !isInvalidCharacterName(e.name);
          return Boolean(e.name.trim());
        }
      );

      return { entities };
    }

    return { entities: [], error: lastError };
  } catch (err) {
    return {
      entities: [],
      error:
        err instanceof Error
          ? `Script sync failed: ${err.message}`
          : "Script sync failed. Please try again.",
    };
  }
}

async function runStructuredLocationRetry(params: {
  model: string;
  projectTitle: string;
  manuscript: string;
  auditMd: string;
  defaultAspectRatio: string;
  defaultVideoModel: string;
  defaultImageModel: string;
}): Promise<{ locations: ExtractedEntity[]; error?: string }> {
  try {
    const retryResponse = await chatWithCoDirector({
      model: params.model,
      systemPromptOverride: STRICT_JSON_EXTRACTOR_SYSTEM_PROMPT,
      temperature: 0.1,
      jsonMode: true,
      messages: [
        {
          role: "user",
          content: `Extract EVERY distinct, concrete physical location where scenes take place across the mapped episodes for "${params.projectTitle}" using BOTH the manuscript and the Stage 1 Audit / Episode Map below.

STRICT RULES:
- Return ONLY one valid JSON object with shape:
  {"locations":[{"name":"...","roleTier":"primary|secondary","summary":"...","leftLandmark":"...","rightLandmark":"...","visualPrompt":"...","episodes":[1]}]}
- "name": Specific story-grounded set name (e.g., "Stone Dungeon Cell", "Hospital Recovery Room", "Coronation Grand Hall"). NEVER use generic labels like "Primary Dramatic Set" or "Location 1".
- "summary": Concise, clean description of the real physical environment (architecture, materials, lighting mood, time of day). NEVER include meta-instructions like "Empty establishing location plate...".
- "leftLandmark" and "rightLandmark": Two specific, visually distinct asymmetric architectural anchors native to that exact story location (for unambiguous spatial orientation).
- "visualPrompt": Pure wide-angle architectural and environmental description built from the story setting + leftLandmark + rightLandmark, completely empty of people or characters.

--- STAGE 1 AUDIT & EPISODE MAP ---
${params.auditMd.slice(0, 5000)}

--- MANUSCRIPT ---
${params.manuscript.slice(0, 10000)}`,
        },
      ],
    });

    if (!retryResponse.liveApiUsed || !retryResponse.reply) {
      return {
        locations: [],
        error:
          "Location extraction could not reach OpenRouter. Click Retry Location Extraction or check your OpenRouter key.",
      };
    }

    const parsed = extractJsonObjectFromText(retryResponse.reply);
    if (!parsed) {
      return {
        locations: [],
        error:
          "Location extraction returned malformed JSON. Click Retry Location Extraction to try again.",
      };
    }

    const extracted = extractNormalizedEntitiesFromParsed(parsed).filter(
      (e) => e.kind === "location"
    );

    if (extracted.length === 0) {
      return {
        locations: [],
        error:
          "No concrete story locations were returned from the script. Click Retry Location Extraction or add a location manually.",
      };
    }

    return { locations: extracted };
  } catch (err) {
    return {
      locations: [],
      error:
        err instanceof Error
          ? `Location extraction failed: ${err.message}`
          : "Location extraction failed. Click Retry Location Extraction.",
    };
  }
}

function deterministicExtract(
  projectTitle: string,
  manuscript: string,
  pacingTarget: PacingTarget = "auto",
  exactEpisodeCount?: number
): ExtractedAnalysis {
  const words = manuscript.split(/\s+/).filter(Boolean).length;
  const paragraphs = manuscript
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const pacingBasis: "content_driven" | "manual_override" =
    pacingTarget === "auto" ? "content_driven" : "manual_override";

  let chunks: string[] = [];
  if (
    pacingTarget === "exact" &&
    typeof exactEpisodeCount === "number" &&
    exactEpisodeCount >= 1
  ) {
    const count = Math.min(20, Math.max(1, Math.round(exactEpisodeCount)));
    const perEp = Math.max(1, Math.ceil(paragraphs.length / count));
    for (let i = 0; i < count; i++) {
      const slice = paragraphs.slice(i * perEp, (i + 1) * perEp).join("\n\n");
      if (slice) chunks.push(slice);
    }
  } else if (pacingTarget === "auto") {
    // Content-driven bottom-up grouping: merge <30s forward, split >120s cleanly
    let current = "";
    for (const p of paragraphs) {
      const candidate = current ? `${current}\n\n${p}` : p;
      const candidateSec = estimateBottomUpRuntimeSec(candidate);
      if (current && candidateSec > 105) {
        chunks.push(current);
        current = p;
      } else {
        current = candidate;
      }
    }
    if (current) chunks.push(current);
    // Merge trailing <30s beat back if multiple chunks exist
    if (chunks.length > 1) {
      const lastSec = estimateBottomUpRuntimeSec(chunks[chunks.length - 1]);
      if (lastSec < 30) {
        const tail = chunks.pop()!;
        chunks[chunks.length - 1] = `${chunks[chunks.length - 1]}\n\n${tail}`;
      }
    }
  } else {
    const targetSec = pacingTarget === "short" ? 50 : 120;
    const totalSec = estimateBottomUpRuntimeSec(manuscript);
    const count = Math.min(8, Math.max(1, Math.round(totalSec / targetSec)));
    const perEp = Math.max(1, Math.ceil(paragraphs.length / count));
    for (let i = 0; i < count; i++) {
      const slice = paragraphs.slice(i * perEp, (i + 1) * perEp).join("\n\n");
      if (slice) chunks.push(slice);
    }
  }

  if (chunks.length === 0) {
    chunks = [manuscript.slice(0, 500)];
  }
  const epCount = chunks.length;
  const epList: ExtractedAnalysis["episodes"] = chunks.map((body, i) => {
    const rawHeading =
      body
        .replace(/^#+\s*/, "")
        .split(/[.!?\n]/)[0]
        ?.trim()
        .slice(0, 44) || `Episode ${i + 1}`;
    const estimatedRuntimeSec = estimateBottomUpRuntimeSec(body);
    return {
      number: i + 1,
      title: rawHeading,
      summary: body.slice(0, 220),
      estimatedRuntimeSec,
      pacingBasis,
      scriptMd: `### EPISODE ${i + 1} — ${rawHeading.toUpperCase()} (~${estimatedRuntimeSec}s)\n\n${body}`,
    };
  });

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
    if (
      !isInvalidCharacterName(proper) &&
      !seenNames.has(proper) &&
      entityList.length < 6
    ) {
      seenNames.add(proper);
      const isAnimal = ANIMAL_KEYWORDS.test(proper);
      entityList.push({
        name: proper,
        kind: isAnimal ? "animal" : "human",
        description: isAnimal
          ? `Adult ${proper.toLowerCase()} with natural coat texture and grounded physical proportions.`
          : `Adult dramatic lead wearing grounded everyday layered wardrobe.`,
        voice: isAnimal
          ? undefined
          : `"Measured natural register, clear diction, restrained 2.1 words-per-second pacing under tension."`,
        episodes: epList.map((e) => e.number),
      });
    }
  }

  // NEVER run a naive capitalized-word regex scan on prose (which turns words like
  // "Regardless" or "Shit" into characters) and NEVER fabricate a dummy "Protagonist".
  // Structured LLM extraction + retry owns prose character extraction.

  // Extract ONLY real locations explicitly present in INT./EXT. sluglines — NEVER fabricate a dummy room
  const slugMatches =
    manuscript.match(/^(?:INT\.|EXT\.|INT\/EXT\.)\s*([^\n\-–—]+)/gim) ?? [];
  for (const rawSlug of slugMatches.slice(0, 6)) {
    const cleanLoc = rawSlug
      .replace(/^(?:INT\.|EXT\.|INT\/EXT\.)\s*/i, "")
      .trim()
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    if (cleanLoc && !seenNames.has(cleanLoc) && !isGenericLocationName(cleanLoc)) {
      seenNames.add(cleanLoc);
      entityList.push({
        name: cleanLoc,
        kind: "location",
        summary: `${cleanLoc} setting from the screenplay with grounded architectural materials and directional lighting.`,
        description: `${cleanLoc} setting from the screenplay with grounded architectural materials and directional lighting.`,
        visualPrompt: `${cleanLoc} architectural environment with authentic surfaces, atmospheric lighting, and clear spatial depth.`,
        episodes: epList.map((e) => e.number),
      });
    }
  }

  // Extract Props
  const propMatch = manuscript.match(
    /\b(key|locker|manifest|envelope|letter|file|folder|phone|ring|watch|journal|notebook|photograph|badge|knife|glass|cup|briefcase)\b/i
  );
  if (propMatch) {
    const propNoun =
      propMatch[0].charAt(0).toUpperCase() + propMatch[0].slice(1).toLowerCase();
    entityList.push({
      name: propNoun,
      kind: "prop",
      description: `Weathered physical ${propNoun.toLowerCase()} with authentic material finish and subtle surface wear.`,
      episodes: [1],
    });
  }

  const charCount = entityList.filter(
    (e) => e.kind === "human" || e.kind === "animal"
  ).length;
  const locCount = entityList.filter((e) => e.kind === "location").length;
  const propCount = entityList.filter((e) => e.kind === "prop").length;

  const auditMd = `## Literary Adaptation Audit — ${projectTitle}

### 1. Core Dramatic Spine
- **Source Volume:** ${words} words mapped across **${epCount} serialized episode${epCount > 1 ? "s" : ""}**
- **Extracted Breakdown:** ${charCount} characters, ${locCount} locations, ${propCount} props
- **Pacing Basis:** ${pacingBasis === "content_driven" ? "Auto (Content-Driven) — honest bottom-up runtime derived from real dialogue (~2.2 words/sec), earned physical action, and a 1.5–3.5s silent cliffhanger hold. Zero invented filler." : "Manual split/merge guidance — honest bottom-up runtime with zero invented filler."}

### 2. Visual Translation & Continuity Plan
- **Characters:** ${entityList
    .filter((e) => e.kind === "human" || e.kind === "animal")
    .map((e) => `${e.name} (${e.kind})`)
    .join(", ")}
- **Locations:** ${
    entityList
      .filter((e) => e.kind === "location")
      .map((e) => e.name)
      .join(", ") || "Pending extraction"
  }
- **Props:** ${
    entityList
      .filter((e) => e.kind === "prop")
      .map((e) => e.name)
      .join(", ") || "None extracted"
  }

---

## Serialized Episode Map
${epList
  .map(
    (ep) =>
      `- **Episode ${ep.number} — ${ep.title} (~${ep.estimatedRuntimeSec}s):** ${ep.summary.replace(/\n+/g, " ")}`
  )
  .join("\n")}`;

  return { episodes: epList, entities: entityList, auditMd };
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      action?:
        | "analyze"
        | "extract_locations"
        | "extract_cast"
        | "sync_preview"
        | "sync_commit";
      sourceText?: string;
      model?: string;
      elapsedSec?: number;
      pacingTarget?: PacingTarget;
      exactEpisodeCount?: number;
      restoreIds?: string[];
      newEntities?: SyncMissingCandidate[];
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

    // Focused Location Extraction Retry Action (called from Stage 2 "Retry Location Extraction")
    if (body.action === "extract_locations") {
      const manuscript = (body.sourceText ?? project.sourceText ?? "").trim();
      const auditText = (project.auditMd ?? "").trim();
      if (!manuscript && !auditText) {
        return NextResponse.json(
          { error: "Add manuscript text on Stage 1 before extracting locations." },
          { status: 400 }
        );
      }

      const retryRes = await runStructuredLocationRetry({
        model: body.model || "z-ai/glm-5.3:free",
        projectTitle: project.title,
        manuscript,
        auditMd: auditText,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });

      const meta = parseProjectMeta(project.paletteJson);
      const nextAssetMeta: Record<string, AssetV2Meta> = {
        ...(meta.assetMeta ?? {}),
      };

      if (retryRes.locations.length === 0) {
        const updatedMeta = {
          ...meta,
          locationExtractionError:
            retryRes.error ||
            "No concrete story locations could be extracted. Try again or add a location manually.",
        };
        db.update(projects)
          .set({ paletteJson: JSON.stringify(updatedMeta) })
          .where(eq(projects.id, project.id))
          .run();
        return NextResponse.json(
          {
            ok: false,
            extractedCount: 0,
            error: updatedMeta.locationExtractionError,
          },
          { status: 422 }
        );
      }

      // Clean out any legacy dummy location row if present
      const currentAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();

      for (const a of currentAssets) {
        if (a.type === "location_plate" && isGenericLocationName(a.label)) {
          db.delete(assets).where(eq(assets.id, a.id)).run();
          delete nextAssetMeta[a.id];
        }
      }

      const existingLocLabels = new Set(
        db
          .select()
          .from(assets)
          .where(eq(assets.projectId, project.id))
          .all()
          .filter((a) => a.type === "location_plate")
          .map((a) => a.label.trim().toLowerCase())
      );

      let addedCount = 0;
      for (const loc of retryRes.locations) {
        if (existingLocLabels.has(loc.name.trim().toLowerCase())) continue;
        const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
        const cleanSummary = sanitizeVisualDescription(
          loc.summary || loc.description,
          "location",
          loc.name
        );
        const cleanVisualPrompt = sanitizeVisualDescription(
          loc.visualPrompt || loc.summary || loc.description,
          "location",
          loc.name
        );

        const locRoleTier = loc.roleTier ?? (addedCount === 0 ? "primary" : "secondary");
        const locRiskPriority = computeAssetRiskPriority({
          entityKind: "location",
          roleTier: locRoleTier,
        });

        db.insert(assets)
          .values({
            id,
            projectId: project.id,
            type: "location_plate",
            label: loc.name,
            actingProfile: cleanSummary || loc.name,
            actingProfileJson: null,
            lockedVoice: null,
            roleTier: locRoleTier,
            riskPriority: locRiskPriority,
            landmarkLeft: loc.landmarkLeft || null,
            landmarkRight: loc.landmarkRight || null,
            imagePrompt: cleanVisualPrompt || cleanSummary || loc.name,
            localFilePath: null,
            isLocked: 0,
          })
          .run();

        nextAssetMeta[id] = {
          entityKind: "location",
          episodeNumbers: loc.episodes,
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        };
        existingLocLabels.add(loc.name.trim().toLowerCase());
        addedCount++;
      }

      const refreshedAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();
      const locCount = refreshedAssets.filter(
        (a) => a.type === "location_plate"
      ).length;

      const updatedMeta = {
        ...meta,
        locationExtractionError: null,
        checklist: meta.checklist
          ? { ...meta.checklist, locationCount: locCount }
          : meta.checklist,
        assetMeta: nextAssetMeta,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(updatedMeta) })
        .where(eq(projects.id, project.id))
        .run();

      return NextResponse.json({
        ok: true,
        extractedCount: addedCount,
        locationCount: locCount,
      });
    }

    // Dedicated Cast Retry Mode (invoked from Stage 2 "Retry Cast Extraction" / "Re-extract Cast")
    if (body.action === "extract_cast") {
      const manuscript = (body.sourceText ?? project.sourceText ?? "").trim();
      const auditText = (project.auditMd ?? "").trim();
      if (!manuscript && !auditText) {
        return NextResponse.json(
          { error: "No manuscript or Stage 1 Audit found to extract cast from." },
          { status: 400 }
        );
      }

      const retryRes = await runStructuredCastRetry({
        model: body.model || "z-ai/glm-5.3:free",
        projectTitle: project.title,
        manuscript,
        auditMd: auditText,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });

      const meta = parseProjectMeta(project.paletteJson);
      const nextAssetMeta: Record<string, AssetV2Meta> = {
        ...(meta.assetMeta ?? {}),
      };

      if (retryRes.characters.length === 0) {
        const updatedMeta = {
          ...meta,
          castExtractionError:
            retryRes.error ||
            "No concrete story characters could be extracted. Try again or add a character manually.",
        };
        db.update(projects)
          .set({ paletteJson: JSON.stringify(updatedMeta) })
          .where(eq(projects.id, project.id))
          .run();
        return NextResponse.json(
          {
            ok: false,
            extractedCount: 0,
            error: updatedMeta.castExtractionError,
          },
          { status: 422 }
        );
      }

      // Clean out any legacy invalid-word unrendered character rows (e.g., "Regardless", "Shit")
      const currentAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();

      for (const a of currentAssets) {
        if (
          (a.type === "character_sheet" || a.type === "animal_sheet") &&
          !a.localFilePath &&
          isInvalidCharacterName(a.label)
        ) {
          db.delete(assets).where(eq(assets.id, a.id)).run();
          delete nextAssetMeta[a.id];
        }
      }

      const existingCharLabels = new Set(
        db
          .select()
          .from(assets)
          .where(eq(assets.projectId, project.id))
          .all()
          .filter(
            (a) => a.type === "character_sheet" || a.type === "animal_sheet"
          )
          .map((a) => a.label.trim().toLowerCase())
      );

      let addedCount = 0;
      for (const ch of retryRes.characters) {
        if (isInvalidCharacterName(ch.name)) continue;
        if (existingCharLabels.has(ch.name.trim().toLowerCase())) continue;

        const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
        const assetType =
          ch.kind === "animal" ? "animal_sheet" : "character_sheet";
        const cleanSummary = sanitizeVisualDescription(
          ch.summary || ch.description,
          ch.kind,
          ch.name
        );
        const cleanVisualOnly = sanitizeVisualDescription(
          ch.visualPrompt || ch.description || ch.summary,
          ch.kind,
          ch.name
        );

        const chRoleTier = ch.roleTier ?? (addedCount < 2 ? "lead" : "supporting");
        const chRiskPriority = computeAssetRiskPriority({
          entityKind: ch.kind,
          roleTier: chRoleTier,
        });
        const chActingJson =
          ch.kind === "human"
            ? JSON.stringify(
                ch.actingProfileData ?? buildInferredActingProfile(chRoleTier)
              )
            : null;

        db.insert(assets)
          .values({
            id,
            projectId: project.id,
            type: assetType,
            label: ch.name,
            actingProfile: cleanSummary || cleanVisualOnly || ch.name,
            actingProfileJson: chActingJson,
            lockedVoice: ch.voice ?? null,
            roleTier: chRoleTier,
            riskPriority: chRiskPriority,
            landmarkLeft: null,
            landmarkRight: null,
            imagePrompt: cleanVisualOnly || cleanSummary || ch.name,
            localFilePath: null,
            isLocked: 0,
          })
          .run();

        nextAssetMeta[id] = {
          entityKind: ch.kind,
          screenTimeRank: ch.screenTimeRank,
          episodeNumbers: ch.episodes,
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        };
        existingCharLabels.add(ch.name.trim().toLowerCase());
        addedCount++;
      }

      const refreshedAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();
      const charCount = refreshedAssets.filter(
        (a) => a.type === "character_sheet" || a.type === "animal_sheet"
      ).length;

      const updatedMeta = {
        ...meta,
        castExtractionError: null,
        checklist: meta.checklist
          ? { ...meta.checklist, characterCount: charCount }
          : meta.checklist,
        assetMeta: nextAssetMeta,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(updatedMeta) })
        .where(eq(projects.id, project.id))
        .run();

      return NextResponse.json({
        ok: true,
        extractedCount: addedCount,
        characterCount: charCount,
      });
    }

    // Option B Stage 2 Sync Preview (non-mutating diff against script + previously deleted snapshots)
    if (body.action === "sync_preview") {
      const manuscript = (body.sourceText ?? project.sourceText ?? "").trim();
      const auditText = (project.auditMd ?? "").trim();
      const meta = parseProjectMeta(project.paletteJson);

      const liveAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();

      const liveKeys = new Set(
        liveAssets.map((a) => {
          const group =
            a.type === "location_plate"
              ? "location"
              : a.type === "prop_sheet"
                ? "prop"
                : "character";
          return `${group}:${a.label.trim().toLowerCase()}`;
        })
      );

      // Filter previouslyDeleted so anything already back in liveAssets is omitted
      const previouslyDeleted = (meta.deletedAssets ?? []).filter((d) => {
        const group =
          d.entityKind === "location"
            ? "location"
            : d.entityKind === "prop"
              ? "prop"
              : "character";
        return !liveKeys.has(`${group}:${d.label.trim().toLowerCase()}`);
      });

      const deletedKeys = new Set(
        previouslyDeleted.map((d) => {
          const group =
            d.entityKind === "location"
              ? "location"
              : d.entityKind === "prop"
                ? "prop"
                : "character";
          return `${group}:${d.label.trim().toLowerCase()}`;
        })
      );

      if (!manuscript && !auditText) {
        return NextResponse.json({
          ok: true,
          missingFromScript: [],
          previouslyDeleted,
        });
      }

      const syncRes = await runStructuredSyncAll({
        model: body.model || "z-ai/glm-5.3:free",
        projectTitle: project.title,
        manuscript,
        auditMd: auditText,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });

      const missingFromScript: SyncMissingCandidate[] = [];
      for (const ent of syncRes.entities) {
        const group =
          ent.kind === "location"
            ? "location"
            : ent.kind === "prop"
              ? "prop"
              : "character";
        const key = `${group}:${ent.name.trim().toLowerCase()}`;
        // Skip anything already live OR already available as an instant restore in previouslyDeleted
        if (liveKeys.has(key) || deletedKeys.has(key)) continue;

        const cleanSummary = sanitizeVisualDescription(
          ent.summary || ent.description,
          ent.kind,
          ent.name
        );
        const cleanVisual = sanitizeVisualDescription(
          ent.visualPrompt || ent.description || ent.summary,
          ent.kind,
          ent.name
        );

        const resolvedViewCount =
          ent.kind === "prop"
            ? inferPropViewCount(cleanVisual, ent.name, ent.viewCount)
            : undefined;
        const resolvedRoleTier: AssetRoleTier =
          ent.roleTier ??
          (ent.kind === "location" ? "secondary" : "supporting");
        const resolvedRiskPriority = computeAssetRiskPriority({
          entityKind: ent.kind,
          roleTier: resolvedRoleTier,
          propViewCount: resolvedViewCount,
          isHeroProp: ent.isHeroProp,
        });

        missingFromScript.push({
          key,
          name: ent.name,
          kind: ent.kind,
          summary: cleanSummary || cleanVisual || ent.name,
          visualPrompt: cleanVisual || cleanSummary || ent.name,
          viewCount: resolvedViewCount,
          isHeroProp: ent.isHeroProp,
          roleTier: resolvedRoleTier,
          riskPriority: resolvedRiskPriority,
          screenTimeRank: ent.screenTimeRank,
          actingProfileJson:
            ent.kind === "human"
              ? JSON.stringify(
                  ent.actingProfileData ??
                    buildInferredActingProfile(resolvedRoleTier)
                )
              : null,
          voice: ent.voice,
          landmarkLeft: ent.kind === "location" ? ent.landmarkLeft : undefined,
          landmarkRight:
            ent.kind === "location" ? ent.landmarkRight : undefined,
          episodes: ent.episodes,
        });
      }

      return NextResponse.json({
        ok: true,
        missingFromScript,
        previouslyDeleted,
        error: syncRes.error,
      });
    }

    // Option B Stage 2 Sync Commit (atomic instant restore + selected new script entities)
    if (body.action === "sync_commit") {
      const restoreIds = Array.isArray(body.restoreIds) ? body.restoreIds : [];
      const newEntities = Array.isArray(body.newEntities)
        ? body.newEntities
        : [];

      const meta = parseProjectMeta(project.paletteJson);
      const nextAssetMeta: Record<string, AssetV2Meta> = {
        ...(meta.assetMeta ?? {}),
      };
      const existingAssets = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, project.id))
        .all();

      const existingKeys = new Set(
        existingAssets.map((a) => {
          const group =
            a.type === "location_plate"
              ? "location"
              : a.type === "prop_sheet"
                ? "prop"
                : "character";
          return `${group}:${a.label.trim().toLowerCase()}`;
        })
      );

      let restoredCount = 0;
      let addedCount = 0;
      const restoredIdSet = new Set<string>();

      for (const delId of restoreIds) {
        const snap = (meta.deletedAssets ?? []).find((d) => d.id === delId);
        if (!snap) continue;
        const group =
          snap.entityKind === "location"
            ? "location"
            : snap.entityKind === "prop"
              ? "prop"
              : "character";
        const key = `${group}:${snap.label.trim().toLowerCase()}`;
        if (existingKeys.has(key)) {
          restoredIdSet.add(snap.id);
          continue;
        }

        const newId = `asset_${crypto.randomUUID().slice(0, 8)}`;
        db.insert(assets)
          .values({
            id: newId,
            projectId: project.id,
            type: snap.type,
            label: snap.label,
            actingProfile: snap.actingProfile ?? null,
            actingProfileJson: snap.actingProfileJson ?? null,
            lockedVoice: snap.lockedVoice ?? null,
            roleTier: snap.roleTier ?? "supporting",
            riskPriority:
              snap.riskPriority ??
              computeAssetRiskPriority({
                entityKind: snap.entityKind,
                roleTier: snap.roleTier,
                propViewCount: snap.meta?.propViewCount,
              }),
            landmarkLeft: snap.landmarkLeft ?? null,
            landmarkRight: snap.landmarkRight ?? null,
            imagePrompt: snap.imagePrompt ?? snap.label,
            localFilePath: snap.localFilePath ?? null,
            isLocked: snap.isLocked ?? 0,
          })
          .run();

        nextAssetMeta[newId] = snap.meta ?? {
          entityKind: snap.entityKind,
          episodeNumbers: [1],
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        };
        existingKeys.add(key);
        restoredIdSet.add(snap.id);
        restoredCount++;
      }

      for (const ent of newEntities) {
        if (!ent?.name?.trim()) continue;
        if (ent.kind === "location" && isGenericLocationName(ent.name)) continue;
        if (
          (ent.kind === "human" || ent.kind === "animal") &&
          isInvalidCharacterName(ent.name)
        ) {
          continue;
        }

        const group =
          ent.kind === "location"
            ? "location"
            : ent.kind === "prop"
              ? "prop"
              : "character";
        const key = `${group}:${ent.name.trim().toLowerCase()}`;
        if (existingKeys.has(key)) continue;

        const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
        const assetType =
          ent.kind === "location"
            ? "location_plate"
            : ent.kind === "prop"
              ? "prop_sheet"
              : ent.kind === "animal"
                ? "animal_sheet"
                : "character_sheet";

        const cleanSummary = sanitizeVisualDescription(
          ent.summary || ent.visualPrompt,
          ent.kind,
          ent.name
        );
        const cleanVisual = sanitizeVisualDescription(
          ent.visualPrompt || ent.summary,
          ent.kind,
          ent.name
        );

        const commitViewCount =
          ent.kind === "prop"
            ? inferPropViewCount(cleanVisual, ent.name, ent.viewCount)
            : undefined;
        const commitRoleTier: AssetRoleTier =
          ent.roleTier ??
          (ent.kind === "location" ? "secondary" : "supporting");
        const commitRiskPriority =
          typeof ent.riskPriority === "number"
            ? ent.riskPriority
            : computeAssetRiskPriority({
                entityKind: ent.kind,
                roleTier: commitRoleTier,
                propViewCount: commitViewCount,
                isHeroProp: ent.isHeroProp,
              });

        db.insert(assets)
          .values({
            id,
            projectId: project.id,
            type: assetType,
            label: ent.name.trim(),
            actingProfile: cleanSummary || cleanVisual || ent.name.trim(),
            actingProfileJson:
              ent.actingProfileJson ??
              (ent.kind === "human"
                ? JSON.stringify(buildInferredActingProfile(commitRoleTier))
                : null),
            lockedVoice: ent.voice ?? null,
            roleTier: commitRoleTier,
            riskPriority: commitRiskPriority,
            landmarkLeft:
              ent.kind === "location" ? ent.landmarkLeft || null : null,
            landmarkRight:
              ent.kind === "location" ? ent.landmarkRight || null : null,
            imagePrompt: cleanVisual || cleanSummary || ent.name.trim(),
            localFilePath: null,
            isLocked: 0,
          })
          .run();

        nextAssetMeta[id] = {
          entityKind: ent.kind,
          propViewCount: commitViewCount,
          isHeroProp: ent.isHeroProp,
          screenTimeRank: ent.screenTimeRank,
          episodeNumbers:
            Array.isArray(ent.episodes) && ent.episodes.length > 0
              ? ent.episodes
              : [1],
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        };
        existingKeys.add(key);
        addedCount++;
      }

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

      const remainingDeleted = (meta.deletedAssets ?? []).filter(
        (d) => !restoredIdSet.has(d.id)
      );

      const updatedMeta = {
        ...meta,
        deletedAssets: remainingDeleted,
        castExtractionError: charCount > 0 ? null : meta.castExtractionError,
        locationExtractionError:
          locCount > 0 ? null : meta.locationExtractionError,
        checklist: meta.checklist
          ? {
              ...meta.checklist,
              characterCount: charCount,
              locationCount: locCount,
              propCount,
            }
          : meta.checklist,
        assetMeta: nextAssetMeta,
      };

      db.update(projects)
        .set({ paletteJson: JSON.stringify(updatedMeta) })
        .where(eq(projects.id, project.id))
        .run();

      return NextResponse.json({
        ok: true,
        restoredCount,
        addedCount,
        checklist: updatedMeta.checklist,
      });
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

    const pacingBasis: "content_driven" | "manual_override" =
      pacingTarget === "auto" ? "content_driven" : "manual_override";

    const pacingInstruction =
      pacingTarget === "exact" && exactEpisodeCount
        ? `MANUAL OVERRIDE (Split/Merge Guidance Only — ZERO Invented Filler): Split the real manuscript material into EXACTLY ${exactEpisodeCount} episode${exactEpisodeCount === 1 ? "" : "s"}, and calculate each episode's honest bottom-up "estimatedRuntimeSec" from its actual spoken dialogue (~2.2 words/sec) + physical action + 1.5–3.5s cliffhanger hold. NEVER invent filler to pad any episode.`
        : pacingTarget === "short"
          ? `MANUAL OVERRIDE — Short (Split/Merge Guidance Only — ZERO Invented Filler): Favor brisker dramatic turns (~40–60s where natural cliffhangers occur), deriving each episode's honest "estimatedRuntimeSec" bottom-up from the real script without padding.`
          : pacingTarget === "extended"
            ? `MANUAL OVERRIDE — Extended (Split/Merge Guidance Only — ZERO Invented Filler): Group connected dramatic beats into longer arcs (~90–150s where natural), deriving each episode's honest "estimatedRuntimeSec" bottom-up from the real script without padding.`
            : `AUTO (CONTENT-DRIVEN — BOTTOM-UP PACING):
  a) ZERO INVENTED FILLER (HARD RULE): NEVER invent extra walking shots, padded small talk, repetitive arguments, or off-script subplots to reach 60 seconds. Only include dialogue, reveals, and visual translations of internal monologue genuinely grounded in the uploaded script/chapter.
  b) BOTTOM-UP RUNTIME DERIVATION: First find the natural dramatic boundaries (a sharp Hook through an earned Cliffhanger). Then calculate each episode's honest "estimatedRuntimeSec" bottom-up:
     - spokenTimeSec = estimatedSpokenWords / 2.2 (honest 2.0–2.5 words/sec conversational delivery)
     - physicalActionSec = earned silent beats, prop reveals, entrances, and reactions
     - cliffhangerHoldSec = mandatory 1.5–3.5s silent ECU reaction hold + hard cut to black
     - estimatedRuntimeSec = Math.round(spokenTimeSec + physicalActionSec + cliffhangerHoldSec)
     Example: If a complete, punchy dramatic arc genuinely resolves in 44 seconds, output estimatedRuntimeSec: 44 — do NOT stretch it to 60s. If a climax genuinely requires 82 seconds, output estimatedRuntimeSec: 82.
  c) SOFT STRUCTURAL GUARDRAILS (MERGE OR SPLIT — NEVER PAD):
     - Too Short (< 30s): If a scene beat naturally totals under ~30 seconds and more manuscript text follows, MERGE IT FORWARD with the adjacent beat into one stronger episode rather than padding with filler. (Only allow a < 30s episode if the entire uploaded source excerpt itself is a standalone micro-scene.)
     - Too Long (> 120s): If a single episode naturally exceeds ~2 minutes, find an earlier dramatic turn or reversal inside the material and SPLIT CLEANLY into two episodes so each lands a distinct cliffhanger.`;

    // Attempt OpenRouter LLM enrichment via Engine 1 v3.0
    let finalAuditMd = baseExtracted.auditMd;
    let liveApiUsed = false;
    let locationExtractionError: string | null = null;
    const chosenModel = body.model || "z-ai/glm-5.3:free";

    try {
      const aiResponse = await chatWithCoDirector({
        model: chosenModel,
        messages: [
          {
            role: "user",
            content: `Perform Engine 1 Step 2 (Literary Adaptation Audit) and Step 3 (Serialized Episode Map) on "${project.title}". Pacing target: ${pacingInstruction}

STRICT OUTPUT RULES:
1. Output pure structured Studio Markdown with NO conversational sign-offs, greetings, or "Next Step" footers.
2. Keep table cells concise and avoid raw HTML tags where standard punctuation works.
3. Distinct Episode Cliffhangers: Every episode in the Serialized Episode Map must end on a unique dramatic beat — never repeat or recycle the same cliffhanger or ending event across consecutive episodes.
4. Entity visual descriptions in the JSON block MUST contain ONLY what a camera lens can physically see:
   - ON-SCREEN ONLY & STRICT CHARACTER-ONLY SEPARATION: Include ONLY characters who PHYSICALLY APPEAR ON SCREEN in the mapped episodes (never characters merely mentioned in dialogue, memories, or thoughts). For human characters, describe ONLY permanent physical identity (age range, gender, ethnicity/skin tone, facial features, eyes, hair color/length/style, body build) and initial wearable clothing/footwear. NEVER include handheld props (keys, notes, letters, weapons, vials, wine glasses, phones, bags), NEVER include transient actions/expressions (clutching chest, tears, smirking, raised hands, unlocking doors), NEVER include camera angles ("in profile", "looking over shoulder") or other people.
   - REAL STORY LOCATIONS (1–4 reusable physical sets per episode): Extract EVERY distinct concrete physical location required by the manuscript and episode map. Give each location a specific story-grounded "name" (e.g., "Stone Dungeon Cell", "Hospital Recovery Room", "Moonlit Forest Perimeter" — NEVER generic labels like "Primary Dramatic Set" or "Location 1"), a clean physical "summary" (architecture, materials, lighting mood, time of day — NEVER meta-instructions like "Empty establishing location plate..."), concrete story-specific "leftLandmark" and "rightLandmark" architectural anchors native to that exact setting, and a pure wide-angle "visualPrompt" describing the physical space.
   - NO plot lore, NO dialogue, NO unseen effects/abilities, NO character names inside descriptions, NO "werewolf" labels for human-form characters, NO hex codes or scale strings, NO "reference sheet" / "turnaround" / "4-view" / "schematic" buzzwords, and replace institutional insignia or graphic threat language with neutral unbranded physical wardrobe/materials.
   - For props, include "viewCount": 1 (default for simple uniform objects like a single key, vial, glass, ring, bullet, knife) OR "viewCount": 2 (ONLY when two distinct sides or open/closed states matter, e.g., folded note, locket, dossier, keyring set), plus "isHeroProp": true | false.
   - RISK-FIRST TAGGING & LAYER 1 ACTING PROFILES:
     * Tag every character with "roleTier": "lead" | "supporting" | "minor" and "screenTimeRank": 1..N.
     * Tag every location with "roleTier": "primary" (hero set with most episode beats) or "secondary".
     * For every human character, populate "actingProfile" using a STRICT SCRIPT-FIRST HIERARCHY: (a) Mine the manuscript FIRST for explicit author-written personality traits, temperament notes, emotional patterns, or physical habits -> set "source": "script_extracted"; (b) Infer ONLY what is unspecified -> set "source": "inferred"; (c) Strictly WARDROBE-AGNOSTIC body language, breathing, gaze, and tempo in "baselineMask", "tacticUnderPressure", and "crackPoint" (zero outfit/prop tics; conditional habits go only in "optionalTells").

Also return a JSON block fenced in \`\`\`json ... \`\`\` with shape {"episodes":[{"number":1,"title":"...","estimatedRuntimeSec":44,"summary":"..."}],"entities":[{"name":"...","kind":"human|animal|location|prop","roleTier":"lead|supporting|minor|primary|secondary","screenTimeRank":1,"summary":"...","description":"...","visualPrompt":"...","viewCount":1,"isHeroProp":true,"voice":"...","actingProfile":{"source":"script_extracted|inferred","baselineMask":"...","tacticUnderPressure":"...","crackPoint":"...","optionalTells":[]},"leftLandmark":"...","rightLandmark":"...","episodes":[1]}]} followed by your markdown audit (showing each episode's honest derived ~XXs runtime in the Serialized Episode Map table — never hardcode ~60s):\n\n${manuscript.slice(0, 12000)}`,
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
        const parsed = extractJsonObjectFromText(aiResponse.reply);
        if (parsed) {
          if (Array.isArray(parsed.episodes) && parsed.episodes.length > 0) {
            baseExtracted.episodes = parsed.episodes.map((rawEp, idx) => {
              const ep = rawEp as {
                number?: number;
                title?: string;
                summary?: string;
                estimatedRuntimeSec?: number;
                estimated_runtime_sec?: number;
              };
              const num = ep.number || idx + 1;
              const title = ep.title || `Episode ${num}`;
              const summary = ep.summary || "";
              const rawEst = Number(
                ep.estimatedRuntimeSec ?? ep.estimated_runtime_sec
              );
              const estimatedRuntimeSec =
                Number.isFinite(rawEst) && rawEst >= 15 && rawEst <= 240
                  ? Math.round(rawEst)
                  : estimateBottomUpRuntimeSec(summary);
              return {
                number: num,
                title,
                summary,
                estimatedRuntimeSec,
                pacingBasis,
                scriptMd: `### EPISODE ${num} — ${title.toUpperCase()} (~${estimatedRuntimeSec}s)\n\n${summary}`,
              };
            });
          }

          const normalizedEntities = extractNormalizedEntitiesFromParsed(parsed);
          if (normalizedEntities.length > 0) {
            baseExtracted.entities = normalizedEntities;
          }
        }

        finalAuditMd =
          aiResponse.reply.replace(/```(?:json)?[\s\S]*?```/i, "").trim() ||
          baseExtracted.auditMd;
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

    // If the main Stage 1 Audit call omitted or truncated its JSON entities block,
    // immediately run the fast lean JSON extractor so Stage 1 always populates real cast, sets, and props!
    if (baseExtracted.entities.length === 0) {
      const fullSync = await runStructuredSyncAll({
        model: chosenModel,
        projectTitle: project.title,
        manuscript,
        auditMd: finalAuditMd,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });
      if (fullSync.entities.length > 0) {
        baseExtracted.entities = fullSync.entities;
      }
    }

    // If 0 valid characters were extracted, run ONE automatic structured retry grounded in BOTH manuscript and audit
    let castExtractionError: string | null = null;
    const extractedCharacters = baseExtracted.entities.filter(
      (e) =>
        (e.kind === "human" || e.kind === "animal") &&
        !isInvalidCharacterName(e.name)
    );
    if (extractedCharacters.length === 0) {
      const castRetry = await runStructuredCastRetry({
        model: chosenModel,
        projectTitle: project.title,
        manuscript,
        auditMd: finalAuditMd,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });

      if (castRetry.characters.length > 0) {
        baseExtracted.entities = [
          ...castRetry.characters,
          ...baseExtracted.entities.filter(
            (e) => e.kind !== "human" && e.kind !== "animal"
          ),
        ];
        castExtractionError = null;
      } else {
        castExtractionError =
          castRetry.error ||
          "Could not extract story characters automatically. Click Retry Cast Extraction on Stage 2.";
      }
    }

    // If 0 valid locations were extracted, run ONE automatic structured retry grounded in BOTH manuscript and audit
    const extractedLocations = baseExtracted.entities.filter(
      (e) => e.kind === "location" && !isGenericLocationName(e.name)
    );
    if (extractedLocations.length === 0) {
      const retry = await runStructuredLocationRetry({
        model: chosenModel,
        projectTitle: project.title,
        manuscript,
        auditMd: finalAuditMd,
        defaultAspectRatio: project.defaultAspectRatio,
        defaultVideoModel: project.defaultVideoModel,
        defaultImageModel: project.defaultImageModel,
      });

      if (retry.locations.length > 0) {
        baseExtracted.entities = [
          ...baseExtracted.entities.filter((e) => e.kind !== "location"),
          ...retry.locations,
        ];
        locationExtractionError = null;
      } else {
        locationExtractionError =
          retry.error ||
          "Could not extract concrete story locations automatically. Click Retry Location Extraction on Stage 2.";
      }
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
            synopsis: ep.summary || null,
            estimatedRuntimeSec: ep.estimatedRuntimeSec,
            pacingBasis: ep.pacingBasis,
            clipSizingMode: "beat_sized",
            scriptMd: ep.scriptMd,
            continuityLedgerJson: JSON.stringify({
              timeOfDay: "Establish lighting & Kelvin WB",
              characters: epChars,
            }),
          })
          .run();
      }
    } else {
      // Non-destructively backfill derived estimatedRuntimeSec & pacingBasis on existing episodes
      for (const ep of baseExtracted.episodes) {
        const match = existingEpisodes.find(
          (ex) => ex.episodeNumber === ep.number
        );
        if (match) {
          db.update(episodes)
            .set({
              estimatedRuntimeSec: ep.estimatedRuntimeSec,
              pacingBasis: ep.pacingBasis,
            })
            .where(eq(episodes.id, match.id))
            .run();
        }
      }
    }

    // Merge extracted Characters (human vs animal), Locations, and Props with ZERO images generated.
    // Preserves all existing user assets (locked faces/sheets) while pulling in any missing cast, sets, or props.
    const existingAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();

    const meta = parseProjectMeta(project.paletteJson);
    const nextAssetMeta: Record<string, AssetV2Meta> = {
      ...(meta.assetMeta ?? {}),
    };

    const existingKeys = new Set(
      existingAssets.map((a) => {
        const group =
          a.type === "location_plate"
            ? "location"
            : a.type === "prop_sheet"
              ? "prop"
              : "character";
        return `${group}:${a.label.trim().toLowerCase()}`;
      })
    );

    for (const ent of baseExtracted.entities) {
      if (ent.kind === "location" && isGenericLocationName(ent.name)) {
        continue;
      }
      if (
        (ent.kind === "human" || ent.kind === "animal") &&
        isInvalidCharacterName(ent.name)
      ) {
        continue;
      }

      const group =
        ent.kind === "location"
          ? "location"
          : ent.kind === "prop"
            ? "prop"
            : "character";
      const dedupeKey = `${group}:${ent.name.trim().toLowerCase()}`;
      const propViewCount =
        ent.kind === "prop"
          ? inferPropViewCount(
              ent.visualPrompt || ent.description || ent.summary || "",
              ent.name,
              ent.viewCount
            )
          : undefined;
      const entRoleTier: AssetRoleTier =
        ent.roleTier ??
        (ent.kind === "location" ? "secondary" : "supporting");
      const entRiskPriority = computeAssetRiskPriority({
        entityKind: ent.kind,
        roleTier: entRoleTier,
        propViewCount,
        isHeroProp: ent.isHeroProp,
      });
      const entActingJson =
        ent.kind === "human"
          ? JSON.stringify(
              ent.actingProfileData ?? buildInferredActingProfile(entRoleTier)
            )
          : null;

      if (existingKeys.has(dedupeKey)) {
        // Non-destructively backfill risk_priority, role_tier, and acting_profile_json on pre-upgrade rows if missing
        const matchExisting = existingAssets.find((a) => {
          const g =
            a.type === "location_plate"
              ? "location"
              : a.type === "prop_sheet"
                ? "prop"
                : "character";
          return `${g}:${a.label.trim().toLowerCase()}` === dedupeKey;
        });
        if (matchExisting) {
          const backfillPatch: Record<string, unknown> = {
            roleTier: entRoleTier,
            riskPriority: entRiskPriority,
          };
          if (!matchExisting.actingProfileJson && entActingJson) {
            backfillPatch.actingProfileJson = entActingJson;
          }
          if (!matchExisting.lockedVoice && ent.voice) {
            backfillPatch.lockedVoice = ent.voice;
          }
          db.update(assets)
            .set(backfillPatch)
            .where(eq(assets.id, matchExisting.id))
            .run();
          nextAssetMeta[matchExisting.id] = {
            ...(nextAssetMeta[matchExisting.id] ?? {
              entityKind: ent.kind,
              episodeNumbers: ent.episodes,
            }),
            propViewCount:
              propViewCount ?? nextAssetMeta[matchExisting.id]?.propViewCount,
            isHeroProp:
              ent.isHeroProp ?? nextAssetMeta[matchExisting.id]?.isHeroProp,
            screenTimeRank:
              ent.screenTimeRank ??
              nextAssetMeta[matchExisting.id]?.screenTimeRank,
          };
        }
        continue;
      }

      const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
      const assetType =
        ent.kind === "location"
          ? "location_plate"
          : ent.kind === "prop"
            ? "prop_sheet"
            : ent.kind === "animal"
              ? "animal_sheet"
              : "character_sheet";

      const cleanSummary = sanitizeVisualDescription(
        ent.summary || ent.description,
        ent.kind,
        ent.name
      );
      const cleanVisualOnly = sanitizeVisualDescription(
        ent.visualPrompt || ent.description || ent.summary,
        ent.kind,
        ent.name
      );

      db.insert(assets)
        .values({
          id,
          projectId: project.id,
          type: assetType,
          label: ent.name,
          // Clean physical summary (zero meta-instructions or prop/blocking leaks)
          actingProfile: cleanSummary || cleanVisualOnly || ent.name,
          actingProfileJson: entActingJson,
          lockedVoice: ent.voice ?? null,
          roleTier: entRoleTier,
          riskPriority: entRiskPriority,
          landmarkLeft:
            ent.kind === "location" ? ent.landmarkLeft || null : null,
          landmarkRight:
            ent.kind === "location" ? ent.landmarkRight || null : null,
          // Store pure camera-visible description only
          imagePrompt: cleanVisualOnly || cleanSummary || ent.name,
          localFilePath: null, // Strictly zero images generated during Stage 1 analysis
          isLocked: 0,
        })
        .run();

      nextAssetMeta[id] = {
        entityKind: ent.kind,
        propViewCount,
        isHeroProp: ent.isHeroProp,
        screenTimeRank: ent.screenTimeRank,
        episodeNumbers: ent.episodes,
        faceCandidates: [],
        selectedFaceCandidate: null,
        lockedFacePath: null,
        historyPaths: [],
      };
      existingKeys.add(dedupeKey);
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
      castExtractionError: charCount > 0 ? null : castExtractionError,
      locationExtractionError: locCount > 0 ? null : locationExtractionError,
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
      castExtractionError: updatedMeta.castExtractionError,
      locationExtractionError: updatedMeta.locationExtractionError,
      liveApiUsed,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Script analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
