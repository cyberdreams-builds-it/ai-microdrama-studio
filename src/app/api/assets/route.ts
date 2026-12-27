import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, jobs, projects } from "@/db/schema";
import { dispatchTeinImage } from "@/lib/adapters/tein";
import type { AspectRatio, ImageModelId } from "@/lib/adapters/types";
import {
  enforceSpendGuard,
  estimateImageCostUsd,
  SpendGuardError,
} from "@/lib/spend-guard";
import { parseProjectMeta } from "@/types/studio";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      type: string;
      label: string;
      actingProfile?: string;
      lockedVoice?: string;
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

    const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
    db.insert(assets)
      .values({
        id,
        projectId: body.projectId,
        type: body.type || "character_sheet",
        label: body.label.trim(),
        actingProfile: body.actingProfile || null,
        lockedVoice: body.lockedVoice || null,
        landmarkLeft: body.landmarkLeft || null,
        landmarkRight: body.landmarkRight || null,
        imagePrompt: body.imagePrompt || "",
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
      const inferredKind =
        body.entityKind ??
        (body.type === "animal_sheet"
          ? "animal"
          : body.type === "location_plate"
            ? "location"
            : body.type === "prop_sheet"
              ? "prop"
              : "human");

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
        | "select_face"
        | "lock_face"
        | "unlock_face"
        | "assign_media";
      facePath?: string;
      mediaPath?: string;
      targetSlot?: "face" | "sheet";
      label?: string;
      type?: string;
      actingProfile?: string;
      lockedVoice?: string;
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
      "lockedVoice",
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

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, existing.projectId))
      .get()!;
    const meta = parseProjectMeta(project.paletteJson);
    const currentAssetMeta = meta.assetMeta?.[existing.id] ?? {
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

    const saveAssetMeta = (nextEntry: typeof currentAssetMeta) => {
      meta.assetMeta = {
        ...(meta.assetMeta ?? {}),
        [existing.id]: nextEntry,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, project.id))
        .run();
    };

    // Action 1: Generate 4 Face Portrait Candidates for Human Character Picker
    if (body.action === "generate_faces") {
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;
      const imageModel: ImageModelId =
        (project.defaultImageModel as ImageModelId) ?? "nano_banana_3";

      const totalBatchCost = estimateImageCostUsd(imageModel) * 4;
      enforceSpendGuard(totalBatchCost);

      const angleFramings = [
        "Option 1: Direct eye-level neutral portrait, soft 5200K key light, sharp catchlights",
        "Option 2: Subtle three-quarter left turn, sculpted cheekbone shadow, natural skin detail",
        "Option 3: Subtle three-quarter right turn, poised micro-expression, clean studio grey",
        "Option 4: Tight close-up portrait, intense composed gaze, cinematic portrait lens",
      ];

      const facePaths: string[] = [];
      for (let i = 0; i < 4; i++) {
        const faceAssetKey = `${refreshed.id}_face_${i + 1}_${Date.now().toString().slice(-4)}`;
        const facePrompt = `Close-up casting face portrait ONLY (head and shoulders, neutral studio grey backdrop, zero text, zero split panels) for ${refreshed.label}. ${refreshed.actingProfile || refreshed.imagePrompt || ""}. ${angleFramings[i]}.`;

        const dispatch = await dispatchTeinImage(
          {
            provider: "tein",
            model: imageModel,
            prompt: facePrompt,
            aspectRatio: "3:4",
          },
          {
            projectId: refreshed.projectId,
            assetId: faceAssetKey,
          }
        );

        db.insert(jobs)
          .values({
            id: `job_${crypto.randomUUID().slice(0, 8)}`,
            provider: "tein",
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
          facePaths.push(dispatch.localFilePath);
        }
      }

      saveAssetMeta({
        ...currentAssetMeta,
        faceCandidates: facePaths,
        selectedFaceCandidate: facePaths[0] ?? null,
        lockedFacePath: null,
        historyPaths: [
          ...facePaths,
          ...(currentAssetMeta.historyPaths ?? []),
        ].slice(0, 24),
      });

      return NextResponse.json({
        ok: true,
        faceCandidates: facePaths,
      });
    }

    if (body.action === "select_face" && body.facePath) {
      saveAssetMeta({
        ...currentAssetMeta,
        selectedFaceCandidate: body.facePath,
      });
      return NextResponse.json({ ok: true });
    }

    if (body.action === "lock_face" && body.facePath) {
      saveAssetMeta({
        ...currentAssetMeta,
        selectedFaceCandidate: body.facePath,
        lockedFacePath: body.facePath,
      });
      return NextResponse.json({ ok: true });
    }

    if (body.action === "unlock_face") {
      saveAssetMeta({
        ...currentAssetMeta,
        lockedFacePath: null,
      });
      return NextResponse.json({ ok: true });
    }

    if (body.action === "assign_media" && body.mediaPath) {
      if (body.targetSlot === "face") {
        saveAssetMeta({
          ...currentAssetMeta,
          selectedFaceCandidate: body.mediaPath,
          lockedFacePath: body.mediaPath,
          historyPaths: [
            body.mediaPath,
            ...(currentAssetMeta.historyPaths ?? []),
          ].slice(0, 24),
        });
      } else {
        db.update(assets)
          .set({ localFilePath: body.mediaPath, isLocked: 1 })
          .where(eq(assets.id, existing.id))
          .run();
        saveAssetMeta({
          ...currentAssetMeta,
          historyPaths: [
            body.mediaPath,
            ...(currentAssetMeta.historyPaths ?? []),
          ].slice(0, 24),
        });
      }
      const updated = db
        .select()
        .from(assets)
        .where(eq(assets.id, existing.id))
        .get();
      return NextResponse.json({ ok: true, asset: updated });
    }

    // Action 2: Generate Main Sheet / Location Plate / Prop Sheet
    if (body.action === "generate") {
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;

      // If human character had a selected face candidate not yet locked, lock it automatically on Main Sheet generation
      const chosenFace =
        body.facePath ||
        currentAssetMeta.lockedFacePath ||
        currentAssetMeta.selectedFaceCandidate ||
        null;

      const aspectRatio: AspectRatio =
        refreshed.type === "character_sheet" ||
        refreshed.type === "animal_sheet" ||
        refreshed.type === "group_extras"
          ? "16:9"
          : ((project.defaultAspectRatio as AspectRatio) ?? "9:16");

      const imageModel: ImageModelId =
        (project.defaultImageModel as ImageModelId) ?? "nano_banana_3";

      const compiledPrompt =
        refreshed.type === "location_plate" &&
        (refreshed.landmarkLeft || refreshed.landmarkRight)
          ? `${refreshed.imagePrompt || refreshed.label}\nASYMMETRIC ANTI-FLIP LANDMARKS — LEFT SIDE: ${refreshed.landmarkLeft || "Distinct left anchor"}. RIGHT SIDE: ${refreshed.landmarkRight || "Distinct right anchor"}.`
          : refreshed.imagePrompt || refreshed.label;

      const dispatch = await dispatchTeinImage(
        {
          provider: "tein",
          model: imageModel,
          prompt: compiledPrompt,
          aspectRatio,
          referenceImages: chosenFace ? [chosenFace] : [],
        },
        {
          projectId: refreshed.projectId,
          assetId: `${refreshed.id}_sheet_${Date.now().toString().slice(-4)}`,
        }
      );

      db.insert(jobs)
        .values({
          id: `job_${crypto.randomUUID().slice(0, 8)}`,
          provider: "tein",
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
        db.update(assets)
          .set({ localFilePath: dispatch.localFilePath, isLocked: 1 })
          .where(eq(assets.id, refreshed.id))
          .run();

        saveAssetMeta({
          ...currentAssetMeta,
          lockedFacePath: chosenFace,
          historyPaths: [
            dispatch.localFilePath,
            ...(currentAssetMeta.historyPaths ?? []),
          ].slice(0, 24),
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

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing asset id" }, { status: 400 });
  }
  db.delete(assets).where(eq(assets.id, id)).run();
  return NextResponse.json({ ok: true });
}
