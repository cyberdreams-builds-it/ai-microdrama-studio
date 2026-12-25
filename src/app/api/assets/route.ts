import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, jobs, projects } from "@/db/schema";
import { dispatchTeinImage } from "@/lib/adapters/tein";
import type { AspectRatio, ImageModelId } from "@/lib/adapters/types";
import { SpendGuardError } from "@/lib/spend-guard";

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
      action?: "generate";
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

    if (body.action === "generate") {
      const refreshed = db
        .select()
        .from(assets)
        .where(eq(assets.id, body.id))
        .get()!;
      const project = db
        .select()
        .from(projects)
        .where(eq(projects.id, refreshed.projectId))
        .get();

      const aspectRatio: AspectRatio =
        refreshed.type === "character_sheet" ||
        refreshed.type === "group_extras"
          ? "16:9"
          : ((project?.defaultAspectRatio as AspectRatio) ?? "9:16");

      const imageModel: ImageModelId =
        (project?.defaultImageModel as ImageModelId) ?? "nano_banana_3";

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
        },
        {
          projectId: refreshed.projectId,
          assetId: refreshed.id,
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
          .set({ localFilePath: dispatch.localFilePath })
          .where(eq(assets.id, refreshed.id))
          .run();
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
