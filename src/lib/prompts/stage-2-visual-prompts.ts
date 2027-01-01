import type { AspectRatio } from "@/lib/adapters/types";
import type { AssetV2Meta } from "@/types/studio";

export function getStyleModifier(stylePreset?: string): string {
  switch (stylePreset) {
    case "raw_documentary":
      return "Raw handheld documentary photorealism";
    case "k_drama":
      return "K-Drama soft telephoto live-action photorealism";
    case "romantic_comedy":
      return "Bright modern romantic comedy live-action photorealism";
    case "dark_academia":
      return "Moody Dark Academia 35mm live-action photorealism";
    case "coming_of_age":
      return "Intimate Coming of Age indie 35mm live-action photorealism";
    case "anime":
      return "High-detail theatrical Japanese anime";
    case "noir_3d":
      return "Stylized high-end 3D animated neo-noir";
    case "cinematic_film":
    default:
      return "35mm cinematic live-action photorealism";
  }
}

export function getNonPhotorealGuard(stylePreset?: string): string {
  if (stylePreset === "anime" || stylePreset === "noir_3d") {
    return "";
  }
  return "Real live-action photography only, never anime, cartoon, 2D illustration, concept art, or CGI.";
}

/**
 * Subtle casting variation cues for the 4-Face Picker — strictly straight-on
 * front portraits (NEVER profile, NEVER raised hands, NEVER white background).
 */
const FACE_CASTING_VARIATIONS = [
  "casting option 1 with natural soft 5200K front key lighting and crisp eye catchlights",
  "casting option 2 with slightly warmer subtle skin tone modeling and soft symmetrical fill",
  "casting option 3 with subtly sculpted cheekbone lighting and fine natural skin detail",
  "casting option 4 with crisp cinema portrait lens clarity and gentle diffused studio wrap",
];

/**
 * Strips raw metadata, hex codes, scale strings, concept-art buzzwords,
 * moderation triggers, AND (for human characters) every handheld prop,
 * transient scene action/expression, camera blocking note, or extra person.
 */
export function sanitizeVisualDescription(
  raw: string | null | undefined,
  entityKind: NonNullable<AssetV2Meta["entityKind"]>,
  assetLabel?: string
): string {
  let text = (raw || "").trim();
  if (!text) return "";

  // Strip fenced metadata blocks, quotes, hex codes, and scale strings
  text = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/#[0-9a-fA-F]{3,8}\b/g, "")
    .replace(/\bscale\s*[:=]?\s*1\s*:\s*\d+\b/gi, "")
    .replace(/\b\d{2,3}\s*cm\b/gi, "")
    .replace(/\bepisode\s*\d+\b|\bep\.?\s*\d+\b/gi, "")
    .replace(/\(\s*16\s*:\s*9\s*\)|\(\s*9\s*:\s*16\s*\)/gi, "")
    .replace(/["“”][^"“”]{12,}["“”]/g, " ");

  // Strip concept-art / infographic / sheet header buzzwords
  text = text
    .replace(
      /\b(fixed\s+)?(three|four|3|4)[-\s]?view\s+(headless\s+)?(character|creature|animal|prop)?\s*(reference\s+)?sheet\b/gi,
      ""
    )
    .replace(
      /\b(character|creature|animal|prop)\s+reference\s+sheet\b/gi,
      ""
    )
    .replace(
      /\b(headless\s+turnaround|turnaround|schematic|exploded\s+view|exploded\s+diagram|stat\s+block|stat\s+table|breakdown|callout\s+arrows?|color\s+swatches?|zero\s+film\s+grain)\b/gi,
      ""
    )
    .replace(
      /\bon\s+(a\s+)?(plain\s+)?(solid\s+)?(neutral\s+)?(off[-\s]?white|white|mid[-\s]?grey|mid[-\s]?gray|studio\s+grey|studio\s+gray)\s*(studio\s*)?(backdrop|background)?\s*:?/gi,
      ""
    )
    .replace(
      /\bempty\s+architectural\s+establishing\s+location\s+plate,?\s*(zero\s+people)?\s*:?/gi,
      ""
    )
    .replace(/\bstyle\s*lock[^.]*\./gi, "")
    .replace(/\breal\s+photographic\s+wardrobe\s+turnaround[^.]*\./gi, "");

  // Moderation-safe institutional / graphic phrase translation
  text = text
    .replace(
      /\b(prison\s+guard|corrections\s+officer|corrections\s+uniform|riot\s+guard)\b/gi,
      "unbranded dark matte tactical utility vest with blank fabric patches and weathered charcoal cargo trousers"
    )
    .replace(
      /\b(bullet\s+through\s+(her|his|their)\s+skull|shot\s+in\s+the\s+head|bleeding\s+out|gore|bloody\s+corpse)\b/gi,
      "weathered dark metal finish with minor surface scuffs"
    );

  // Strict Character-Only Separation for human characters:
  // Remove supernatural species labels, handheld props, transient actions/expressions,
  // camera blocking angles, and references to other people.
  if (entityKind === "human") {
    text = text
      .replace(
        /\b(werewolf|lycan|alpha\s+wolf|luna|fated\s+mate|pack\s+leader|omega|beta)\b/gi,
        "human"
      )
      // Hard Strip 1: handheld / story prop clauses
      .replace(
        /\b(later\s+)?(holding|gripping|clutching|carrying|brandishing|wielding|raising|showing|pulling|handing|sliding|tucking|pocketing|using|examining|reading|pouring|sipping|drinking\s+from)\b[^.,;]*/gi,
        ""
      )
      .replace(
        /\b(with\s+(a|an|the|his|her|their)\s+)?(brass\s+|iron\s+|cell\s+|folded\s+|sealed\s+|crumpled\s+|glass\s+|crystal\s+)?(keys?|keyring|paper\s+note|note|letter|envelope|weapon|knife|dagger|sword|pistol|gun|firearm|vial|poison|wine\s+glass|chalice|cup|phone|smartphone|files?|folder|dossier|ledger|notebook|bag|briefcase|manicured\s+nails)\b/gi,
        ""
      )
      // Hard Strip 2: transient scene actions & expressions
      .replace(
        /\b(hand\s+clutching\s+chest|raised\s+hands?|showing\s+manicured\s+nails|tears\s+on\s+cheeks?|tear[-\s]?streaked|urgent\s+expression|tense\s+expression|smirking|sneering|glaring|glares\s+at[^.,;]*|screaming|crying|sobbing|choking|chokes|overpowered[^.,;]*|locked\s+inside[^.,;]*|unlocks\s+the\s+cell[^.,;]*|brings\s+meager\s+rations[^.,;]*|reveals\s+himself[^.,;]*|desperate\s+to\s+protect[^.,;]*|turning\s+sharply)\b/gi,
        ""
      )
      // Hard Strip 3: camera angles & extra people
      .replace(
        /\b(seen\s+in\s+profile|in\s+profile|side\s+profile|three[-\s]?quarter\s+profile|looking\s+over\s+(his|her|their)\s+shoulder|over[-\s]?the[-\s]?shoulder|standing\s+close\s+to\s+another\s+figure|facing\s+another\s+person|in\s+a\s+crowd|with\s+another\s+(person|figure|man|woman)|two[-\s]?shot)\b/gi,
        ""
      );
  }

  // Strip the literal asset name prefix for characters/animals/locations so names never render as text headers.
  // Never strip on props — for props, the label IS the physical object name (e.g. "Project files", "Cell keys").
  if (entityKind !== "prop" && assetLabel && assetLabel.trim().length > 1) {
    const escaped = assetLabel.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`^\\s*${escaped}\\s*[:.\\-–—]*\\s*`, "i"), "");
  }

  // Clean up punctuation artifacts left by clause removal
  text = text
    .replace(/,\s*,+/g, ",")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:.,;\-–—]+|[\s:.,;\-–—]+$/g, "")
    .trim();

  return text;
}

/**
 * Strips footwear and lower-body garments from Face portrait prompts so the
 * image model stays strictly in tight head-and-shoulders framing and never zooms out.
 */
function stripLowerBodyForFace(text: string): string {
  return text
    .replace(
      /\b(bare\s*feet|barefoot|scuffed\s+boots?|leather\s+boots?|combat\s+boots?|worn\s+boots?|boots?|shoes?|sneakers?|heels?|sandals?|trousers?|cargo\s+pants?|pants?|jeans?|leggings?|skirt|shorts|footwear|ankles?|belt\s+and\s+holster|holster)\b/gi,
      ""
    )
    .replace(/,\s*,+/g, ",")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:.,;\-–—]+|[\s:.,;\-–—]+$/g, "")
    .trim();
}

export function buildHumanFacePrompt(params: {
  stylePreset?: string;
  description: string;
  variationIndex?: number;
  assetLabel?: string;
}): string {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const cleanFull = sanitizeVisualDescription(
    params.description,
    "human",
    params.assetLabel
  );
  const upperBodyOnly =
    stripLowerBodyForFace(cleanFull) ||
    "adult lead with realistic natural features wearing the upper collar of a simple dark tailored top";
  const variation =
    FACE_CASTING_VARIATIONS[
      Math.min(
        FACE_CASTING_VARIATIONS.length - 1,
        Math.max(0, params.variationIndex ?? 0)
      )
    ];

  return `${style} high-resolution studio head-and-shoulders front portrait of a single solo person (${upperBodyOnly}), facing straight forward directly toward the camera with eyes level and a calm neutral expression, showing only the head, neck, and upper collar and shoulders of their initial wearable clothing, ${variation}. Tight head-and-shoulders framing centered in frame. Flat solid neutral mid-gray studio backdrop, soft even diffused studio lighting, razor-sharp focus on eyes, natural skin texture. ${guard} Pure solo portrait photography only: no white background, no off-white background, no hands or arms in frame, no held objects, no props, no other people, no side profile, no text, no borders, no watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function buildHumanMainSheetPrompt(params: {
  stylePreset?: string;
  description: string;
  assetLabel?: string;
}): string {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const cleanDesc =
    sanitizeVisualDescription(params.description, "human", params.assetLabel) ||
    "adult figure wearing grounded understated everyday dark layered clothing and worn leather boots";

  return `${style} seamless three-panel studio photograph arranged in three equal-height vertical panels side by side on a flat solid neutral mid-gray studio backdrop with even diffused studio lighting and minimal shadows. Left panel: full-length standing front view of a single solo person with physical build and initial wearable outfit described as (${cleanDesc}), framed from the exact base of the neck and collarbone with both complete shoulders fully visible all the way down to the bottom of the shoes (matching the exact same vertical scale, shoulder height, waist height, and ground line as the center back view), keeping the entire shirt collar/neckline, complete shoulders, full sleeves, full torso, legs, and footwear completely inside the frame with only the head cleanly cropped above the top edge at the base of the neck (never cropped at the chest, armpits, or mid-torso), arms relaxed naturally at the sides with completely empty hands and no held objects, no keys, no notes, no weapons, and no props. Center panel: full-length standing back view of the exact same solo figure wearing the exact same outfit from behind, arms relaxed and empty at sides, aligned to the exact same height, shoulder line, and ground line as the left panel, with the full back of the head intact showing exact hair color, length, and texture matching the referenced face image. Right panel: crisp high-resolution head-and-shoulders front portrait of the exact same solo person matching the facial features, eyes, skin texture, and hair of the reference face image on the exact same flat solid neutral mid-gray studio backdrop, facing straight forward with calm neutral expression, wearing the same upper collar, no hands in frame, no props. ${guard} Completely empty hands, zero props or held items, zero extra people, zero text, zero titles, zero labels, zero dividing lines, zero borders, zero rulers, zero color swatches, zero inset boxes, zero callout arrows, zero watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function buildHumanAlternateLookPrompt(params: {
  stylePreset?: string;
  description: string;
  wardrobeDelta?: string;
  assetLabel?: string;
}): string {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const cleanWardrobe = sanitizeVisualDescription(
    params.wardrobeDelta || params.description,
    "human",
    params.assetLabel
  );

  return `${style} seamless three-panel studio photograph arranged in three equal-height vertical panels side by side on a flat solid neutral mid-gray studio backdrop with even diffused studio lighting and minimal shadows, keeping the exact same body proportions, hair, and facial likeness from the reference images while changing only the wearable outfit to (${cleanWardrobe || "alternate grounded contemporary outfit"}). Left panel: full-length standing front view of the solo figure framed from the exact base of the neck and collarbone with both complete shoulders fully visible all the way down to the bottom of the shoes (matching the exact same vertical scale, shoulder height, waist height, and ground line as the center back view), keeping the entire collar/neckline, complete shoulders, full sleeves, full torso, legs, and footwear completely inside the frame with only the head cleanly cropped above the top edge at the base of the neck (never cropped at the chest, armpits, or mid-torso), arms relaxed naturally at sides with completely empty hands. Center panel: full-length standing back view with arms relaxed and empty at sides, aligned to the exact same height, shoulder line, and ground line, with the full back of the head intact matching the reference hair. Right panel: crisp high-resolution head-and-shoulders front portrait matching the exact reference face and hair on the same flat solid neutral mid-gray studio backdrop, facing straight forward with calm neutral expression, wearing the updated upper collar, no hands, no props. ${guard} Completely empty hands, zero props or held items, zero extra people, zero text, zero titles, zero labels, zero dividing lines, zero borders, zero rulers, zero color swatches, zero inset boxes, zero callout arrows, zero watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function buildAnimalSheetPrompt(params: {
  stylePreset?: string;
  description: string;
  assetLabel?: string;
}): string {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const cleanDesc =
    sanitizeVisualDescription(params.description, "animal", params.assetLabel) ||
    "realistic adult animal with natural coat texture and grounded proportions";

  return `${style} seamless three-view studio photograph of ${cleanDesc} standing naturally in three views side by side on a flat solid neutral mid-gray studio backdrop with even diffused studio lighting: left view full-body side profile standing, center view full-body front view standing, right view full-body rear view standing, all aligned to the same ground line and scale. ${guard} Pure clean photography only: zero text, zero titles, zero labels, zero stat tables, zero inset close-up boxes, zero plants or props, zero borders, zero rulers, zero color swatches, zero watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();
}

const TWO_VIEW_PROP_PATTERN =
  /\b(folded|open|closed|double[-\s]?sided|front\s+and\s+back|locket|dossier|folder|book|journal|ledger|diary|letter|paper\s+note|note|envelope|keyring|key\s+ring|bunch\s+of\s+keys|keys|emblem|medallion|coin|document|map|scroll|compact|wallet|case|box|chest)\b/i;

export function inferPropViewCount(
  description: string,
  assetLabel?: string,
  explicitViewCount?: 1 | 2
): 1 | 2 {
  if (explicitViewCount === 1 || explicitViewCount === 2) {
    return explicitViewCount;
  }
  const combined = `${assetLabel || ""} ${description || ""}`;
  return TWO_VIEW_PROP_PATTERN.test(combined) ? 2 : 1;
}

export function buildPropSheetPrompt(params: {
  stylePreset?: string;
  description: string;
  assetLabel?: string;
  viewCount?: 1 | 2;
}): { prompt: string; aspectRatio: AspectRatio; viewCount: 1 | 2 } {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const rawSanitized = sanitizeVisualDescription(
    params.description,
    "prop",
    params.assetLabel
  );
  const labelClean = (params.assetLabel || "").trim();
  const hasLabelNoun =
    labelClean.length > 1 &&
    rawSanitized.toLowerCase().includes(labelClean.toLowerCase());
  const cleanDesc =
    (rawSanitized
      ? hasLabelNoun || !labelClean
        ? rawSanitized
        : `${labelClean} (${rawSanitized})`
      : labelClean) ||
    "weathered tactile physical hero object with realistic metal, wood, or glass materials";
  const viewCount = inferPropViewCount(
    cleanDesc,
    params.assetLabel,
    params.viewCount
  );

  if (viewCount === 2) {
    const isOpenable =
      /\b(folded|locket|book|journal|ledger|diary|letter|note|envelope|dossier|folder|case|box|chest|wallet|compact)\b/i.test(
        `${params.assetLabel || ""} ${cleanDesc}`
      );
    const secondViewLabel = isOpenable ? "open state" : "reverse side";

    const prompt = `${style} clean studio product photograph showing only ${cleanDesc} in exactly two uncluttered views placed side by side with generous spacing on one continuous flat solid neutral mid-gray studio surface under soft even diffused studio lighting: left side showing the primary front three-quarter angle, right side showing the ${secondViewLabel}. ${guard} Pure clean photography only: strictly two views only, no third view, no 3-panel layout, no dividing lines, no hands or people, no text, no labels, no rulers, no inset boxes, no watermarks.`
      .replace(/\s{2,}/g, " ")
      .trim();

    return { prompt, aspectRatio: "16:9", viewCount: 2 };
  }

  const prompt = `${style} clean studio product photograph of a single ${cleanDesc} centered on a flat solid neutral mid-gray studio surface, photographed from one crisp three-quarter hero angle under soft even diffused studio lighting with subtle natural contact shadow. ${guard} Pure clean photography only: single view only, no split panels, no multi-view grid, no hands or people, no text, no labels, no rulers, no borders, no watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();

  return { prompt, aspectRatio: "4:3", viewCount: 1 };
}

export function buildLocationPlatePrompt(params: {
  stylePreset?: string;
  description: string;
  landmarkLeft?: string | null;
  landmarkRight?: string | null;
  isStateVariant?: boolean;
  stateChange?: string;
  assetLabel?: string;
}): string {
  const style = getStyleModifier(params.stylePreset);
  const guard = getNonPhotorealGuard(params.stylePreset);
  const cleanDesc =
    sanitizeVisualDescription(params.description, "location", params.assetLabel) ||
    "grounded architectural interior with natural directional light and clear spatial depth";
  const left = params.landmarkLeft?.trim();
  const right = params.landmarkRight?.trim();
  const landmarks =
    left || right
      ? ` Spatial layout with ${left ? `on the left side: ${left}` : "an anchored left wall"}${left && right ? "; and " : ""}${right ? `on the right side: ${right}` : ""}.`
      : "";

  if (params.isStateVariant) {
    const change = sanitizeVisualDescription(
      params.stateChange || params.description,
      "location",
      params.assetLabel
    );
    return `${style} wide establishing 16:9 film still preserving the exact camera angle and architectural landmarks from the reference location image while changing only the lighting, weather, or state to (${change}).${landmarks} Completely empty of people or characters, wide establishing 16:9 cinematic composition. ${guard} Pure film frame only: zero text, zero borders, zero split panels, zero labels, zero watermarks.`
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  return `${style} wide establishing 16:9 film still of ${cleanDesc},${landmarks} completely empty of people or characters, wide establishing 16:9 cinematic composition with clear spatial depth. ${guard} Pure film frame only: zero text, zero borders, zero split panels, zero labels, zero watermarks.`
    .replace(/\s{2,}/g, " ")
    .trim();
}
