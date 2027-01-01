import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  backfillExistingProjectSources,
  SCHEMA_DDL,
  seedInitialData,
} from "@/db/seed";

function createTestDb(): Database.Database {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(SCHEMA_DDL);
  seedInitialData(sqlite);
  return sqlite;
}

describe("SQLite v8 additive 4-table migration & idempotent source backfill", () => {
  it("creates all 4 approved Stage 1 tables plus additive clip columns cleanly", () => {
    const sqlite = createTestDb();
    try {
      const tables = (
        sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
          )
          .all() as { name: string }[]
      ).map((r) => r.name);

      expect(tables).toContain("source_documents");
      expect(tables).toContain("source_segments");
      expect(tables).toContain("stage1_artifacts");
      expect(tables).toContain("adaptation_issues");

      const clipCols = (
        sqlite.prepare("PRAGMA table_info(clips)").all() as { name: string }[]
      ).map((c) => c.name);
      expect(clipCols).toContain("screenplay_artifact_id");
      expect(clipCols).toContain("screenplay_scene_id");
      expect(clipCols).toContain("screenplay_block_ids_json");
      expect(clipCols).toContain("dialogue_fragments_json");
    } finally {
      sqlite.close();
    }
  });

  it("backfills non-empty projects.source_text without modifying it and is strictly idempotent on rerun", () => {
    const sqlite = createTestDb();
    try {
      const exactSource =
        "Chapter 6 — Escape\r\n\r\nRashel froze. “Who’s there?” she whispered.\r\n\r\nViola stepped from the shadows.";
      sqlite
        .prepare(
          `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, source_text, created_at)
           VALUES ('proj_1', 'Test Series', 'engine_1_literary', '9:16', 'nano_banana_3', 'meta/muse-video-2', 'cinematic_film', ?, 1700000000000)`
        )
        .run(exactSource);
      sqlite
        .prepare(
          `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, source_text, created_at)
           VALUES ('proj_empty', 'Empty Draft', 'engine_1_literary', '9:16', 'nano_banana_3', 'meta/muse-video-2', 'cinematic_film', '   ', 1700000000001)`
        )
        .run();

      const firstRun = backfillExistingProjectSources(sqlite);
      expect(firstRun.projectsScanned).toBe(1);
      expect(firstRun.documentsCreated).toBe(1);
      expect(firstRun.documentsSkipped).toBe(0);
      expect(firstRun.segmentsCreated).toBe(3);

      // Verify projects.source_text was NOT altered
      const projRow = sqlite
        .prepare("SELECT source_text FROM projects WHERE id = 'proj_1'")
        .get() as { source_text: string };
      expect(projRow.source_text).toBe(exactSource);

      // Verify source_documents preserved exact raw_text and segments round-trip
      const docRow = sqlite
        .prepare(
          "SELECT id, source_version, raw_text FROM source_documents WHERE project_id = 'proj_1'"
        )
        .get() as { id: string; source_version: number; raw_text: string };
      expect(docRow.source_version).toBe(1);
      expect(docRow.raw_text).toBe(exactSource);

      const segs = sqlite
        .prepare(
          "SELECT raw_start_offset, raw_end_offset, raw_text FROM source_segments WHERE source_document_id = ? ORDER BY ordinal"
        )
        .all(docRow.id) as {
        raw_start_offset: number;
        raw_end_offset: number;
        raw_text: string;
      }[];
      expect(segs).toHaveLength(3);
      for (const s of segs) {
        expect(docRow.raw_text.slice(s.raw_start_offset, s.raw_end_offset)).toBe(
          s.raw_text
        );
      }

      // Second run MUST be 100% idempotent (zero duplicate versions)
      const secondRun = backfillExistingProjectSources(sqlite);
      expect(secondRun.projectsScanned).toBe(1);
      expect(secondRun.documentsCreated).toBe(0);
      expect(secondRun.documentsSkipped).toBe(1);
      expect(secondRun.segmentsCreated).toBe(0);

      const totalDocs = (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM source_documents")
          .get() as { c: number }
      ).c;
      expect(totalDocs).toBe(1);
    } finally {
      sqlite.close();
    }
  });

  it("enforces foreign-key integrity and cascades deletes cleanly", () => {
    const sqlite = createTestDb();
    try {
      // Orphan insert must fail FK constraint
      expect(() =>
        sqlite
          .prepare(
            `INSERT INTO source_documents (id, project_id, source_version, source_kind, raw_text, raw_text_hash, created_at)
             VALUES ('src_orphan', 'nonexistent_proj', 1, 'paste', 'text', 'hash', 1)`
          )
          .run()
      ).toThrow();

      // Valid project + source + artifact + issue -> delete project cascades all 4 tables
      sqlite
        .prepare(
          `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, source_text, created_at)
           VALUES ('proj_fk', 'FK Test', 'engine_1_literary', '9:16', 'nano_banana_3', 'meta/muse-video-2', 'cinematic_film', 'Hello world.', 1)`
        )
        .run();
      backfillExistingProjectSources(sqlite);

      const doc = sqlite
        .prepare("SELECT id FROM source_documents WHERE project_id = 'proj_fk'")
        .get() as { id: string };

      sqlite
        .prepare(
          `INSERT INTO stage1_artifacts (id, project_id, source_document_id, artifact_type, artifact_version, status, payload_json, input_hash, prompt_version, schema_version, created_at, updated_at)
           VALUES ('art_1', 'proj_fk', ?, 'pass1_extraction', 1, 'completed', '{}', 'h1', '1.0.0', '1.0.0', 1, 1)`
        )
        .run(doc.id);

      sqlite
        .prepare(
          `INSERT INTO adaptation_issues (id, project_id, source_document_id, artifact_id, issue_key, severity, category, description)
           VALUES ('iss_1', 'proj_fk', ?, 'art_1', 'spk_1', 'blocking', 'speaker', 'Speaker mismatch')`
        )
        .run(doc.id);

      sqlite.prepare("DELETE FROM projects WHERE id = 'proj_fk'").run();

      for (const tbl of [
        "source_documents",
        "source_segments",
        "stage1_artifacts",
        "adaptation_issues",
      ]) {
        const count = (
          sqlite.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as {
            c: number;
          }
        ).c;
        expect(count).toBe(0);
      }
    } finally {
      sqlite.close();
    }
  });

  it("rolls back cleanly if a transactional write fails mid-flight", () => {
    const sqlite = createTestDb();
    try {
      sqlite
        .prepare(
          `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, source_text, created_at)
           VALUES ('proj_rb', 'Rollback Test', 'engine_1_literary', '9:16', 'nano_banana_3', 'meta/muse-video-2', 'cinematic_film', 'Beat one.', 1)`
        )
        .run();

      const failingTx = sqlite.transaction(() => {
        sqlite
          .prepare(
            `INSERT INTO source_documents (id, project_id, source_version, source_kind, raw_text, raw_text_hash, created_at)
             VALUES ('src_rb', 'proj_rb', 1, 'paste', 'Beat one.', 'h_rb', 1)`
          )
          .run();
        // Trigger UNIQUE constraint failure to force rollback
        sqlite
          .prepare(
            `INSERT INTO source_documents (id, project_id, source_version, source_kind, raw_text, raw_text_hash, created_at)
             VALUES ('src_rb_dup', 'proj_rb', 1, 'paste', 'Beat one.', 'h_rb', 1)`
          )
          .run();
      });

      expect(() => failingTx()).toThrow();

      const remaining = (
        sqlite
          .prepare(
            "SELECT COUNT(*) AS c FROM source_documents WHERE project_id = 'proj_rb'"
          )
          .get() as { c: number }
      ).c;
      expect(remaining).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});
