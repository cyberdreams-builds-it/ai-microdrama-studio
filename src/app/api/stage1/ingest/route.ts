import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSqliteClient } from "@/db";
import { segmentSourceText } from "@/lib/narrative/segmentation";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId?: string;
      rawText?: string;
      filename?: string | null;
      mimeType?: string | null;
      sourceKind?: string;
      extractionWarnings?: string[];
    };

    const projectId = body.projectId?.trim();
    const rawText = typeof body.rawText === "string" ? body.rawText : "";

    if (!projectId) {
      return NextResponse.json(
        { error: "projectId is required" },
        { status: 400 }
      );
    }
    if (!rawText.trim()) {
      return NextResponse.json(
        { error: "rawText must not be empty" },
        { status: 400 }
      );
    }

    const sqlite = getSqliteClient();
    const project = sqlite
      .prepare("SELECT id FROM projects WHERE id = ?")
      .get(projectId) as { id: string } | undefined;

    if (!project) {
      return NextResponse.json(
        { error: `Project not found: ${projectId}` },
        { status: 404 }
      );
    }

    const rawTextHash = crypto
      .createHash("sha256")
      .update(rawText, "utf8")
      .digest("hex");

    const existing = sqlite
      .prepare(
        `SELECT id, source_version, filename, mime_type, source_kind, raw_text_hash, created_at
         FROM source_documents
         WHERE project_id = ? AND raw_text_hash = ?
         ORDER BY source_version DESC LIMIT 1`
      )
      .get(projectId, rawTextHash) as
      | {
          id: string;
          source_version: number;
          filename: string | null;
          mime_type: string | null;
          source_kind: string;
          raw_text_hash: string;
          created_at: number;
        }
      | undefined;

    if (existing) {
      const segCount = (
        sqlite
          .prepare(
            "SELECT COUNT(*) as c FROM source_segments WHERE source_document_id = ?"
          )
          .get(existing.id) as { c: number }
      ).c;

      return NextResponse.json({
        ok: true,
        reused: true,
        sourceDocument: {
          id: existing.id,
          sourceVersion: existing.source_version,
          filename: existing.filename,
          mimeType: existing.mime_type,
          sourceKind: existing.source_kind,
          rawTextHash: existing.raw_text_hash,
          createdAt: existing.created_at,
        },
        segmentCount: segCount,
      });
    }

    const sourceKind = body.sourceKind?.trim() || "paste";

    const tx = sqlite.transaction(() => {
      const maxVerRow = sqlite
        .prepare(
          "SELECT COALESCE(MAX(source_version), 0) AS max_ver FROM source_documents WHERE project_id = ?"
        )
        .get(projectId) as { max_ver: number };
      const nextVersion = maxVerRow.max_ver + 1;
      const segmented = segmentSourceText(rawText, nextVersion);
      const docId = crypto.randomUUID();
      const now = Date.now();

      const ingestionMetadataJson = JSON.stringify({
        charCount: rawText.length,
        wordCount: rawText.trim().split(/\s+/).filter(Boolean).length,
        offsetUnit: segmented.offsetUnit,
        warnings: body.extractionWarnings ?? [],
      });

      sqlite
        .prepare(
          `INSERT INTO source_documents (
            id, project_id, source_version, filename, mime_type, source_kind,
            raw_text, raw_text_hash, ingestion_metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          docId,
          projectId,
          nextVersion,
          body.filename ?? null,
          body.mimeType ?? "text/plain",
          sourceKind,
          rawText,
          segmented.rawTextHash,
          ingestionMetadataJson,
          now
        );

      const insertSeg = sqlite.prepare(
        `INSERT INTO source_segments (
          id, source_document_id, segment_key, segment_type, ordinal,
          raw_start_offset, raw_end_offset, raw_text, normalized_text_hash,
          parent_segment_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const seg of segmented.segments) {
        insertSeg.run(
          crypto.randomUUID(),
          docId,
          seg.segmentKey,
          seg.segmentType,
          seg.ordinal,
          seg.rawStartOffset,
          seg.rawEndOffset,
          seg.rawText,
          seg.normalizedTextHash,
          seg.parentSegmentKey,
          now
        );
      }

      return {
        id: docId,
        sourceVersion: nextVersion,
        filename: body.filename ?? null,
        mimeType: body.mimeType ?? "text/plain",
        sourceKind,
        rawTextHash: segmented.rawTextHash,
        createdAt: now,
        segmentCount: segmented.segments.length,
      };
    });

    const created = tx();
    return NextResponse.json({
      ok: true,
      reused: false,
      sourceDocument: {
        id: created.id,
        sourceVersion: created.sourceVersion,
        filename: created.filename,
        mimeType: created.mimeType,
        sourceKind: created.sourceKind,
        rawTextHash: created.rawTextHash,
        createdAt: created.createdAt,
      },
      segmentCount: created.segmentCount,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to ingest source document";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
