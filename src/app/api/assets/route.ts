import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, jobs, projects } from "@/db/schema";
import { dispatchOpenRouterImage } from "@/lib/adapters/openrouter-image";
import { dispatchTeinImage } from "@/lib/adapters/tein";
import type {
  AspectRatio,
  ImageModelId,
  ImageProviderId,
  OpenRouterImageModelId,
  ProviderDispatchResult,
} from "@/lib/adapters/types";
import {
  buildAnimalSheetPrompt,
  buildHumanAlternateLookPrompt,
  buildHumanFacePrompt,
  buildHumanMainSheetPrompt,
  buildLocationPlatePrompt,
  buildPropSheetPrompt,
  sanitizeVisualDescription,
} from "@/lib/prompts/stage-2-visual-prompts";
import {
  enforceSpendGuard,
  estimateImageCostUsd,
  SpendGuardError,
} from "@/lib/spend-guard";
import {
  type AssetRoleTier,
  computeAssetRiskPriority,
  parseProjectMeta,
} from "@/types/studio";

/**
 * HARD VISUAL ISOLATION GUARDRAIL (STAGE 2):
 * NEVER pass `actingProfileJson` (Layer 1 behavioral DNA) or `lockedVoice` into
 * Stage 2 image prompts (4-Face Picker 3:4 portraits or 16:9 3-panel Character Sheets).
 * Stage 2 renders MUST remain 100% pure physical identity + initial wearable wardrobe,
 * calm neutral expression, empty hands, zero props, and zero acting poses.
 */
function getPureVisualDescription(asset: {
  imagePrompt?: string | null;
  actingProfile?: string | null;
}): string {
  return (asset.imagePrompt || asset.actingProfile || "").trim();
}

async function dispatchStage2Image(params: {
  imageProvider: ImageProviderId;
  openrouterModel: OpenRouterImageModelId;
  teinModel: ImageModelId;
  prompt: string;
  aspectRatio: AspectRatio;
  referenceImages?: string[];
  projectId: string;
  assetId: string;
  seed?: number;
}): Promise<ProviderDispatchResult & { costUsd: number }> {
  if (params.imageProvider === "tein") {
    return dispatchTeinImage(
      {
        provider: "tein",
        model: params.teinModel,
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        referenceImages: params.referenceImages ?? [],
      },
      {
        projectId: params.projectId,
        assetId: params.assetId,
      }
    );
  }

  return dispatchOpenRouterImage(
    {
      model: params.openrouterModel,
      prompt: params.prompt,
      aspectRatio: params.aspectRatio,
      resolution: "1K",
      inputReferences: params.referenceImages ?? [],
      seed: params.seed,
    },
    {
      projectId: params.projectId,
      assetId: params.assetId,
    }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      type: string;
      label: string;
      actingProfile?: string;
      actingProfileJson?: string | null;
      lockedVoice?: string;
      roleTier?: AssetRoleTier;
      riskPriority?: number;
      landmarkLeft?: string;
      landmarkRight?: string;
      imagePrompt?: string;
      entityKind?: "human" | "animal" | "location" | "prop";
      parentAssetId?: string;
      episodeNumbers?: number[];
    };

    if (!body.projectId || !body.label) {
      return NextResponse.json(
        { error: "projectId and label are required" },
        { status: 400 }
      );
    }

    const inferredKind =
      body.entityKind ??
      (body.type === "animal_sheet"
        ? "animal"
        : body.type === "location_plate"
          ? "location"
          : body.type === "prop_sheet"
            ? "prop"
            : "human");

    const cleanVisualPrompt = sanitizeVisualDescription(
      body.imagePrompt || body.actingProfile || "",
      inferredKind,
      body.label
    );

    const isVariant =
      Boolean(body.parentAssetId) || body.type === "character_variant";
    const resolvedRoleTier: AssetRoleTier =
      body.roleTier ??
      (inferredKind === "location" ? "secondary" : "supporting");
    const resolvedRiskPriority =
      typeof body.riskPriority === "number"
        ? body.riskPriority
        : computeAssetRiskPriority({
            entityKind: inferredKind,
            isVariant,
            roleTier: resolvedRoleTier,
          });

    const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
    db.insert(assets)
      .values({
        id,
        projectId: body.projectId,
        type: body.type || "character_sheet",
        label: body.label.trim(),
        actingProfile: body.actingProfile || null,
        actingProfileJson: body.actingProfileJson ?? null,
        lockedVoice: body.lockedVoice || null,
        roleTier: resolvedRoleTier,
        riskPriority: resolvedRiskPriority,
        landmarkLeft: body.landmarkLeft || null,
        landmarkRight: body.landmarkRight || null,
        imagePrompt: cleanVisualPrompt,
        localFilePath: null,
        isLocked: 0,
      })
      .run();

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, body.projectId))
      .get();

    if (project) {
      const meta = parseProjectMeta(project.paletteJson);
      meta.assetMeta = {
        ...(meta.assetMeta ?? {}),
        [id]: {
          entityKind: inferredKind,
          parentAssetId: body.parentAssetId ?? null,
          episodeNumbers: body.episodeNumbers ?? [1],
          faceCandidates: [],
          selectedFaceCandidate: null,
          lockedFacePath: null,
          historyPaths: [],
        },
      };

      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, project.id))
        .run();
    }

    const created = db.select().from(assets).where(eq(assets.id, id)).get();
    return NextResponse.json({ ok: true, asset: created });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create asset";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      action?:
        | "generate"
        | "generate_faces"
        | "generate_face_slot"
        | "select_face"
        | "lock_face"
        | "unlock_face"
        | "assign_media";
      slotIndex?: number;
      facePath?: string;
      autoFaceIfMissing?: boolean;
      mediaPath?: string;
      targetSlot?: "face" | "sheet";
      label?: string;
      type?: string;
      actingProfile?: string;
      actingProfileJson?: string | null;
      lockedVoice?: string;
      roleTier?: AssetRoleTier;
      riskPriority?: number;
      landmarkLeft?: string;
      landmarkRight?: string;
      imagePrompt?: string;
      isLocked?: number;
    };

    if (!body.id) {
      return NextResponse.json({ error: "Missing asset id" }, { status: 400 });
    }

    const existing = db
      .select()
      .from(assets)
      .where(eq(assets.id, body.id))
      .get();

    if (!existing) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const updateFields: Record<string, unknown> = {};
    for (const key of [
      "label",
      "type",
      "actingProfile",
      "actingProfileJson",
      "lockedVoice",
      "roleTier",
      "riskPriority",
      "landmarkLeft",
      "landmarkRight",
      "imagePrompt",
      "isLocked",
    ] as const) {
      if (body[key] !== undefined) {
        updateFields[key] = body[key];
      }
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(assets)
        .set(updateFields)
        .where(eq(assets.id, body.id))
        .run();
    }

    const getLatestMeta = () => {
      const proj = db
        .select()
        .from(projects)
        .where(eq(projects.id, existing.projectId))
        .get()!;
      const parsed = parseProjectMeta(proj.paletteJson);
      const entry = parsed.assetMeta?.[existing.id] ?? {
        entityKind:
          existing.type === "animal_sheet"
            ? "animal"
            : existing.type === "location_plate"
              ? "location"
              : existing.type === "prop_sheet"
                ? "prop"
                : "human",
        episodeNumbers: [1],
        faceCandidates: [],
        selectedFaceCandidate: null,
        lockedFacePath: null,
        historyPaths: [],
      };
      return { proj, parsed, entry };
    };

    const saveAssetMeta = (
      updater: (
        prev: ReturnType<typeof getLatestMeta>["entry"]
      ) => ReturnType<typeof getLatestMeta>["entry"]
    ) => {
      const { proj, parsed, entry } = getLatestMeta();
      const nextEntry = updater(entry);
      parsed.assetMeta = {
        ...(parsed.assetMeta ?? {}),
        [existing.id]: nextEntry,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(parsed) })
        .where(eq(projects.id, proj.id))
        .run();
      return nextEntry;
    };

    const { proj: project, parsed: meta, entry: currentAssetMeta } =
      getLatestMeta();
    const imageProvider: ImageProviderId = meta.imageProvider ?? "openrouter";
    const openrouterModel: OpenRouterImageModelId =
      meta.openrouterImageModel ?? "meta/muse-image-2";
    const teinModel: ImageModelId =
      (project.defaultImageModel as ImageModelId) ?? "nano_banana_3";
    const activeModelId =
      imageProvider === "openrouter" ? openrouterModel : teinModel;

    // Action 1a: Generate a single streaming face portrait slot (0..3) at 3:4
    if (body.action === "generate_face_slot") {
      const slotIndex = Math.min(3, Math.max(0, Number(body.slotIndex ?? 0)));
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;

      const faceAssetKey = `${refreshed.id}_face_${slotIndex + 1}_${Date.now().toString().slice(-5)}`;
      const facePrompt = buildHumanFacePrompt({
        stylePreset: meta.stylePreset,
        description: getPureVisualDescription(refreshed),
        variationIndex: slotIndex,
        assetLabel: refreshed.label,
      });

      const dispatch = await dispatchStage2Image({
        imageProvider,
        openrouterModel,
        teinModel,
        prompt: facePrompt,
        aspectRatio: "3:4",
        projectId: refreshed.projectId,
        assetId: faceAssetKey,
        seed: Math.floor(Math.random() * 1_000_000) + slotIndex * 97,
      });

      db.insert(jobs)
        .values({
          id: `job_${crypto.randomUUID().slice(0, 8)}`,
          provider: dispatch.provider,
          providerJobId: dispatch.providerJobId,
          queueTier: "standard",
          targetType: "asset",
          targetId: refreshed.id,
          status: dispatch.status,
          errorMessage: null,
          createdAt: Date.now(),
        })
        .run();

      if (dispatch.localFilePath) {
        const savedPath = dispatch.localFilePath;
        saveAssetMeta((prev) => {
          const nextCandidates = [...(prev.faceCandidates ?? [])];
          while (nextCandidates.length < 4) nextCandidates.push("");
          nextCandidates[slotIndex] = savedPath;
          return {
            ...prev,
            faceCandidates: nextCandidates,
            selectedFaceCandidate: prev.selectedFaceCandidate || savedPath,
            lockedFacePath: null,
            historyPaths: [savedPath, ...(prev.historyPaths ?? [])].slice(
              0,
              24
            ),
          };
        });
      }

      return NextResponse.json({
        ok: true,
        slotIndex,
        facePath: dispatch.localFilePath,
        costUsd: dispatch.costUsd,
        provider: dispatch.provider,
        simulated: dispatch.simulated ?? false,
      });
    }

    // Action 1b: Generate 4 Face Portrait Candidates in Parallel at 3:4
    if (body.action === "generate_faces") {
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;

      const totalBatchCost = estimateImageCostUsd(activeModelId) * 4;
      enforceSpendGuard(totalBatchCost);

      const results = await Promise.all(
        [0, 1, 2, 3].map(async (i) => {
          const faceAssetKey = `${refreshed.id}_face_${i + 1}_${Date.now().toString().slice(-5)}`;
          const facePrompt = buildHumanFacePrompt({
            stylePreset: meta.stylePreset,
            description: getPureVisualDescription(refreshed),
            variationIndex: i,
            assetLabel: refreshed.label,
          });

          const dispatch = await dispatchStage2Image({
            imageProvider,
            openrouterModel,
            teinModel,
            prompt: facePrompt,
            aspectRatio: "3:4",
            projectId: refreshed.projectId,
            assetId: faceAssetKey,
            seed: Math.floor(Math.random() * 1_000_000) + i * 97,
          });

          db.insert(jobs)
            .values({
              id: `job_${crypto.randomUUID().slice(0, 8)}`,
              provider: dispatch.provider,
              providerJobId: dispatch.providerJobId,
              queueTier: "standard",
              targetType: "asset",
              targetId: refreshed.id,
              status: dispatch.status,
              errorMessage: null,
              createdAt: Date.now(),
            })
            .run();

          return dispatch.localFilePath ?? "";
        })
      );

      const facePaths = results.filter(Boolean);

      saveAssetMeta((prev) => ({
        ...prev,
        faceCandidates: facePaths,
        selectedFaceCandidate: facePaths[0] ?? null,
        lockedFacePath: null,
        historyPaths: [...facePaths, ...(prev.historyPaths ?? [])].slice(
          0,
          24
        ),
      }));

      return NextResponse.json({
        ok: true,
        faceCandidates: facePaths,
      });
    }

    if (body.action === "select_face" && body.facePath) {
      saveAssetMeta((prev) => ({
        ...prev,
        selectedFaceCandidate: body.facePath,
      }));
      return NextResponse.json({ ok: true });
    }

    if (body.action === "lock_face" && body.facePath) {
      saveAssetMeta((prev) => ({
        ...prev,
        selectedFaceCandidate: body.facePath,
        lockedFacePath: body.facePath,
      }));
      return NextResponse.json({ ok: true });
    }

    if (body.action === "unlock_face") {
      saveAssetMeta((prev) => ({
        ...prev,
        lockedFacePath: null,
      }));
      return NextResponse.json({ ok: true });
    }

    if (body.action === "assign_media" && body.mediaPath) {
      const assignedPath = body.mediaPath;
      if (body.targetSlot === "face") {
        saveAssetMeta((prev) => ({
          ...prev,
          selectedFaceCandidate: assignedPath,
          lockedFacePath: assignedPath,
          historyPaths: [assignedPath, ...(prev.historyPaths ?? [])].slice(
            0,
            24
          ),
        }));
      } else {
        db.update(assets)
          .set({ localFilePath: assignedPath, isLocked: 1 })
          .where(eq(assets.id, existing.id))
          .run();
        saveAssetMeta((prev) => ({
          ...prev,
          historyPaths: [assignedPath, ...(prev.historyPaths ?? [])].slice(
            0,
            24
          ),
        }));
      }
      const updated = db
        .select()
        .from(assets)
        .where(eq(assets.id, existing.id))
        .get();
      return NextResponse.json({ ok: true, asset: updated });
    }

    // Action 2: Generate Main Sheet / Alternate Look / Animal Sheet / Prop Sheet / Location Plate
    if (body.action === "generate") {
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;

      const isVariant =
        refreshed.type === "character_variant" &&
        Boolean(currentAssetMeta.parentAssetId);
      const parentAsset = isVariant
        ? db
            .select()
            .from(assets)
            .where(eq(assets.id, currentAssetMeta.parentAssetId!))
            .get()
        : undefined;
      const parentMeta = parentAsset
        ? meta.assetMeta?.[parentAsset.id]
        : undefined;

      const entityKind =
        currentAssetMeta.entityKind ??
        (refreshed.type === "animal_sheet"
          ? "animal"
          : refreshed.type === "location_plate"
            ? "location"
            : refreshed.type === "prop_sheet"
              ? "prop"
              : "human");

      const isHumanChar =
        (refreshed.type === "character_sheet" || (isVariant && entityKind === "human")) &&
        entityKind !== "animal";

      let chosenFace =
        body.facePath ||
        currentAssetMeta.lockedFacePath ||
        currentAssetMeta.selectedFaceCandidate ||
        parentMeta?.lockedFacePath ||
        parentMeta?.selectedFaceCandidate ||
        null;

      // In parallel batch generation ("Generate remaining"), auto-cast a 3:4 face first for human characters without one
      if (body.autoFaceIfMissing && isHumanChar && !isVariant && !chosenFace) {
        const autoFaceKey = `${refreshed.id}_face_auto_${Date.now().toString().slice(-5)}`;
        const autoFacePrompt = buildHumanFacePrompt({
          stylePreset: meta.stylePreset,
          description: getPureVisualDescription(refreshed),
          variationIndex: 0,
          assetLabel: refreshed.label,
        });

        const faceDispatch = await dispatchStage2Image({
          imageProvider,
          openrouterModel,
          teinModel,
          prompt: autoFacePrompt,
          aspectRatio: "3:4",
          projectId: refreshed.projectId,
          assetId: autoFaceKey,
          seed: Math.floor(Math.random() * 1_000_000),
        });

        db.insert(jobs)
          .values({
            id: `job_${crypto.randomUUID().slice(0, 8)}`,
            provider: faceDispatch.provider,
            providerJobId: faceDispatch.providerJobId,
            queueTier: "standard",
            targetType: "asset",
            targetId: refreshed.id,
            status: faceDispatch.status,
            errorMessage: null,
            createdAt: Date.now(),
          })
          .run();

        if (faceDispatch.localFilePath) {
          chosenFace = faceDispatch.localFilePath;
          const lockedPath = faceDispatch.localFilePath;
          saveAssetMeta((prev) => ({
            ...prev,
            selectedFaceCandidate: lockedPath,
            lockedFacePath: lockedPath,
            historyPaths: [lockedPath, ...(prev.historyPaths ?? [])].slice(
              0,
              24
            ),
          }));
        }
      }

      // Build reference images array:
      // - Human Main Sheet: [lockedFace]
      // - Human Alternate Look: [lockedFace, parentMainSheet]
      // - Location State Variant: [parentLocationPlate]
      const referenceImages: string[] = [];
      if (isHumanChar && chosenFace) {
        referenceImages.push(chosenFace);
      }
      if (isVariant && parentAsset?.localFilePath) {
        if (entityKind === "human" || entityKind === "location") {
          referenceImages.push(parentAsset.localFilePath);
        }
      }

      const rawVisual = getPureVisualDescription(refreshed);
      let aspectRatio: AspectRatio = "16:9";
      let compiledPrompt = "";

      if (entityKind === "location" || refreshed.type === "location_plate") {
        // Stage 2 Location Plates & variants are permanently locked to 16:9 wide virtual-set
        // references for R2V consistency. Whenever Stage 3 needs a vertical (e.g., 9:16) Start Frame
        // for direct I2V, Stage 3 generates that shot's keyframe in the project's video aspect ratio
        // using this 16:9 Location Plate in input_references.
        aspectRatio = "16:9";
        compiledPrompt = buildLocationPlatePrompt({
          stylePreset: meta.stylePreset,
          description: isVariant
            ? getPureVisualDescription(parentAsset ?? refreshed) || rawVisual
            : rawVisual,
          landmarkLeft: refreshed.landmarkLeft || parentAsset?.landmarkLeft,
          landmarkRight: refreshed.landmarkRight || parentAsset?.landmarkRight,
          isStateVariant: isVariant,
          stateChange: isVariant ? rawVisual : undefined,
          assetLabel: refreshed.label,
        });
      } else if (entityKind === "prop" || refreshed.type === "prop_sheet") {
        const propSpec = buildPropSheetPrompt({
          stylePreset: meta.stylePreset,
          description: rawVisual,
          assetLabel: refreshed.label,
          viewCount: currentAssetMeta.propViewCount,
        });
        aspectRatio = propSpec.aspectRatio;
        compiledPrompt = propSpec.prompt;
      } else if (entityKind === "animal" || refreshed.type === "animal_sheet") {
        aspectRatio = "16:9";
        compiledPrompt = buildAnimalSheetPrompt({
          stylePreset: meta.stylePreset,
          description: rawVisual,
          assetLabel: refreshed.label,
        });
      } else if (isVariant) {
        aspectRatio = "16:9";
        compiledPrompt = buildHumanAlternateLookPrompt({
          stylePreset: meta.stylePreset,
          description: parentAsset?.imagePrompt || rawVisual,
          wardrobeDelta: rawVisual,
          assetLabel: refreshed.label,
        });
      } else {
        aspectRatio = "16:9";
        compiledPrompt = buildHumanMainSheetPrompt({
          stylePreset: meta.stylePreset,
          description: rawVisual,
          assetLabel: refreshed.label,
        });
      }

      const dispatch = await dispatchStage2Image({
        imageProvider,
        openrouterModel,
        teinModel,
        prompt: compiledPrompt,
        aspectRatio,
        referenceImages,
        projectId: refreshed.projectId,
        assetId: `${refreshed.id}_sheet_${Date.now().toString().slice(-5)}`,
      });

      db.insert(jobs)
        .values({
          id: `job_${crypto.randomUUID().slice(0, 8)}`,
          provider: dispatch.provider,
          providerJobId: dispatch.providerJobId,
          queueTier: "standard",
          targetType: "asset",
          targetId: refreshed.id,
          status: dispatch.status,
          errorMessage: null,
          createdAt: Date.now(),
        })
        .run();

      if (dispatch.localFilePath) {
        const sheetPath = dispatch.localFilePath;
        db.update(assets)
          .set({ localFilePath: sheetPath, isLocked: 1 })
          .where(eq(assets.id, refreshed.id))
          .run();

        saveAssetMeta((prev) => {
          const prevHistory = prev.historyPaths ?? [];
          const archivePrev =
            refreshed.localFilePath &&
            !prevHistory.includes(refreshed.localFilePath)
              ? [refreshed.localFilePath]
              : [];
          return {
            ...prev,
            lockedFacePath: isHumanChar ? chosenFace : prev.lockedFacePath,
            historyPaths: [sheetPath, ...archivePrev, ...prevHistory].slice(
              0,
              24
            ),
          };
        });
      }

      const updated = db
        .select()
        .from(assets)
        .where(eq(assets.id, refreshed.id))
        .get();

      return NextResponse.json({
        ok: true,
        asset: updated,
        compiledPrompt,
        dispatch,
      });
    }

    const updated = db
      .select()
      .from(assets)
      .where(eq(assets.id, body.id))
      .get();
    return NextResponse.json({ ok: true, asset: updated });
  } catch (err) {
    if (err instanceof SpendGuardError) {
      return NextResponse.json(
        { error: err.message, spendGuard: err.check },
        { status: 402 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to update/generate asset";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const SKIP_SNAPSHOT_LABEL_RE =
  /^(primary dramatic set|default set|default location|location\s*\d+|regardless|shit|damn|fuck|hell|protagonist|character\s*\d+|unnamed)$/i;

export async function DELETE(request: NextRequest) {
  const dismissDeletedId =
    request.nextUrl.searchParams.get("dismissDeletedId");
  const projectIdParam = request.nextUrl.searchParams.get("projectId");

  if (dismissDeletedId && projectIdParam) {
    const proj = db
      .select()
      .from(projects)
      .where(eq(projects.id, projectIdParam))
      .get();
    if (proj) {
      const meta = parseProjectMeta(proj.paletteJson);
      meta.deletedAssets = (meta.deletedAssets ?? []).filter(
        (d) => d.id !== dismissDeletedId
      );
      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, proj.id))
        .run();
    }
    return NextResponse.json({ ok: true });
  }

  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing asset id" }, { status: 400 });
  }

  const existing = db.select().from(assets).where(eq(assets.id, id)).get();
  if (existing) {
    const proj = db
      .select()
      .from(projects)
      .where(eq(projects.id, existing.projectId))
      .get();

    if (proj) {
      const meta = parseProjectMeta(proj.paletteJson);
      const entry = meta.assetMeta?.[existing.id];
      const isPrimary =
        !entry?.parentAssetId && existing.type !== "character_variant";

      if (isPrimary && !SKIP_SNAPSHOT_LABEL_RE.test(existing.label.trim())) {
        const entityKind: "human" | "animal" | "location" | "prop" =
          entry?.entityKind ??
          (existing.type === "animal_sheet"
            ? "animal"
            : existing.type === "location_plate"
              ? "location"
              : existing.type === "prop_sheet"
                ? "prop"
                : "human");

        const dedupeKey = `${entityKind}:${existing.label.trim().toLowerCase()}`;
        const prevDeleted = (meta.deletedAssets ?? []).filter(
          (d) => `${d.entityKind}:${d.label.trim().toLowerCase()}` !== dedupeKey
        );

        meta.deletedAssets = [
          {
            id: existing.id,
            type: existing.type,
            label: existing.label,
            entityKind,
            actingProfile: existing.actingProfile,
            actingProfileJson: existing.actingProfileJson,
            lockedVoice: existing.lockedVoice,
            roleTier: existing.roleTier,
            riskPriority: existing.riskPriority,
            landmarkLeft: existing.landmarkLeft,
            landmarkRight: existing.landmarkRight,
            imagePrompt: existing.imagePrompt,
            localFilePath: existing.localFilePath,
            isLocked: existing.isLocked ?? 0,
            meta: entry,
            deletedAt: Date.now(),
          },
          ...prevDeleted,
        ].slice(0, 25);
      }

      if (meta.assetMeta?.[existing.id]) {
        const nextAssetMeta = { ...meta.assetMeta };
        delete nextAssetMeta[existing.id];
        meta.assetMeta = nextAssetMeta;
      }

      db.delete(assets).where(eq(assets.id, id)).run();

      const remaining = db
        .select()
        .from(assets)
        .where(eq(assets.projectId, proj.id))
        .all();
      if (meta.checklist) {
        meta.checklist = {
          ...meta.checklist,
          characterCount: remaining.filter(
            (a) => a.type === "character_sheet" || a.type === "animal_sheet"
          ).length,
          locationCount: remaining.filter((a) => a.type === "location_plate")
            .length,
          propCount: remaining.filter((a) => a.type === "prop_sheet").length,
        };
      }

      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, proj.id))
        .run();

      return NextResponse.json({ ok: true });
    }
  }

  db.delete(assets).where(eq(assets.id, id)).run();
  return NextResponse.json({ ok: true });
}
