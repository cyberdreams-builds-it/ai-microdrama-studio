import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getProjectVaultDir, toRelativeVaultPath } from "@/lib/media/ffmpeg";
import { parseProjectMeta, type UploadedMediaItem } from "@/types/studio";

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const projectId = formData.get("projectId");
    const toggleLikePath = formData.get("toggleLikePath");

    if (typeof projectId !== "string" || !projectId) {
      return NextResponse.json(
        { error: "Missing projectId" },
        { status: 400 }
      );
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .get();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const meta = parseProjectMeta(project.paletteJson);

    if (typeof toggleLikePath === "string" && toggleLikePath) {
      const currentLiked = meta.likedPaths ?? [];
      meta.likedPaths = currentLiked.includes(toggleLikePath)
        ? currentLiked.filter((p) => p !== toggleLikePath)
        : [toggleLikePath, ...currentLiked];

      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, project.id))
        .run();

      return NextResponse.json({ ok: true, likedPaths: meta.likedPaths });
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No media file provided" }, { status: 400 });
    }

    const ext = path.extname(file.name).toLowerCase() || ".png";
    const id = `upl_${crypto.randomUUID().slice(0, 8)}`;
    const vaultDir = getProjectVaultDir(project.id, "assets");
    const destAbs = path.join(vaultDir, `${id}${ext}`);

    const buffer = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(destAbs, buffer);

    const relPath = toRelativeVaultPath(destAbs);
    const item: UploadedMediaItem = {
      id,
      label: file.name.replace(/\.[^.]+$/, "") || "Uploaded Media",
      path: relPath,
      kind: /\.(mp4|webm|mov)$/i.test(ext) ? "video" : "image",
      createdAt: Date.now(),
    };

    meta.uploads = [item, ...(meta.uploads ?? [])];
    db.update(projects)
      .set({ paletteJson: JSON.stringify(meta) })
      .where(eq(projects.id, project.id))
      .run();

    return NextResponse.json({ ok: true, item });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to upload media";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
