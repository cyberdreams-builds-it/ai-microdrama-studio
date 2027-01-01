import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  getLatestArtifact,
  resolveAdaptationIssue,
  type Stage1ArtifactEnvelope,
  type StoredStage1Artifact,
} from "@/lib/narrative/artifacts";
import type { AdaptationIssueRecord } from "@/lib/narrative/gate-a";
import type {
  GateBDecisionData,
  Pass1ExtractionData,
  Pass4Block,
  Pass4ScreenplayPackageData,
  Pass5ProductionQAData,
} from "@/lib/narrative/schemas";
import { renderEpisodeScreenplayMarkdown } from "@/lib/narrative/screenplay-handoff";
import { mergeScreenplayRefIntoLedger } from "@/lib/narrative/screenplay-ref";

export interface ProposedAdditionItem {
  episodeOrder: number;
  sceneOrder: number;
  sceneHeading: string;
  block: Pass4Block;
}

export class GateBBlockedError extends Error {
  public readonly unresolvedBlockingIssues: AdaptationIssueRecord[];
  public readonly unacceptedAdditionBlockKeys: string[];
  public readonly statusCode = 409;

  constructor(
    unresolvedBlockingIssues: AdaptationIssueRecord[],
    unacceptedAdditionBlockKeys: string[]
  ) {
    const parts: string[] = [];
    if (unresolvedBlockingIssues.length > 0) {
      parts.push(
        `${unresolvedBlockingIssues.length} blocking QA issue${unresolvedBlockingIssues.length === 1 ? "" : "s"} unresolved`
      );
    }
    if (unacceptedAdditionBlockKeys.length > 0) {
      parts.push(
        `${unacceptedAdditionBlockKeys.length} proposed original addition${unacceptedAdditionBlockKeys.length === 1 ? "" : "s"} not explicitly accepted`
      );
    }
    super(`Gate B cannot be approved: ${parts.join("; ")}.`);
    this.name = "GateBBlockedError";
    this.unresolvedBlockingIssues = unresolvedBlockingIssues;
    this.unacceptedAdditionBlockKeys = unacceptedAdditionBlockKeys;
  }
}

export interface GateBStateSnapshot {
  sourceDocumentId: string | null;
  artifacts: {
    gateA: StoredStage1Artifact | null;
    pass4: StoredStage1Artifact | null;
    pass5: StoredStage1Artifact | null;
    gateB: StoredStage1Artifact | null;
  };
  parsed: {
    pass4: Pass4ScreenplayPackageData | null;
    pass5: Pass5ProductionQAData | null;
    gateB: GateBDecisionData | null;
  };
  qaIssues: AdaptationIssueRecord[];
  blockingQaIssues: AdaptationIssueRecord[];
  nonBlockingQaIssues: AdaptationIssueRecord[];
  proposedAdditions: ProposedAdditionItem[];
  unresolvedBlockingQaCount: number;
  canApproveGateB: boolean;
}

function safeParseEnvelopeData<T>(
  artifact: StoredStage1Artifact | null
): T | null {
  if (!artifact || !artifact.payloadJson) return null;
  try {
    const env = JSON.parse(artifact.payloadJson) as Stage1ArtifactEnvelope<T>;
    return env?.data ?? null;
  } catch {
    return null;
  }
}

function extractProposedAdditions(
  pass4: Pass4ScreenplayPackageData | null
): ProposedAdditionItem[] {
  if (!pass4) return [];
  const items: ProposedAdditionItem[] = [];
  for (const ep of pass4.episodes) {
    for (const sc of ep.scenes) {
      for (const blk of sc.blocks) {
        if (
          blk.provenance_class === "proposed_original_addition" ||
          blk.requires_user_approval === true
        ) {
          items.push({
            episodeOrder: ep.episode_order,
            sceneOrder: sc.scene_order,
            sceneHeading: sc.scene_heading,
            block: blk,
          });
        }
      }
    }
  }
  return items;
}

export function getGateBState(
  sqlite: Database.Database,
  params: { projectId: string; sourceDocumentId?: string }
): GateBStateSnapshot {
  const docRow = params.sourceDocumentId
    ? (sqlite
        .prepare(
          "SELECT id FROM source_documents WHERE id = ? AND project_id = ?"
        )
        .get(params.sourceDocumentId, params.projectId) as
        | { id: string }
        | undefined)
    : (sqlite
        .prepare(
          "SELECT id FROM source_documents WHERE project_id = ? ORDER BY source_version DESC LIMIT 1"
        )
        .get(params.projectId) as { id: string } | undefined);

  if (!docRow) {
    return {
      sourceDocumentId: null,
      artifacts: { gateA: null, pass4: null, pass5: null, gateB: null },
      parsed: { pass4: null, pass5: null, gateB: null },
      qaIssues: [],
      blockingQaIssues: [],
      nonBlockingQaIssues: [],
      proposedAdditions: [],
      unresolvedBlockingQaCount: 0,
      canApproveGateB: false,
    };
  }

  const gateA = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "gate_a_decision",
  });
  const pass4 = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "pass4_screenplay",
  });
  const pass5 = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "pass5_production_qa",
  });
  const gateB = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "gate_b_decision",
  });

  const issueRows = pass5
    ? (sqlite
        .prepare(
          `SELECT * FROM adaptation_issues
           WHERE project_id = ? AND source_document_id = ? AND artifact_id = ?
           ORDER BY CASE severity WHEN 'blocking' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, issue_key ASC`
        )
        .all(params.projectId, docRow.id, pass5.id) as Record<
        string,
        unknown
      >[])
    : [];

  const qaIssues: AdaptationIssueRecord[] = issueRows.map((r) => ({
    id: String(r.id),
    issueKey: String(r.issue_key),
    severity: String(r.severity) as AdaptationIssueRecord["severity"],
    category: String(r.category),
    description: String(r.description),
    evidenceSegmentKeys: r.evidence_segment_keys_json
      ? (JSON.parse(String(r.evidence_segment_keys_json)) as string[])
      : [],
    confidence: typeof r.confidence === "number" ? r.confidence : null,
    suggestedQuestion: r.suggested_question
      ? String(r.suggested_question)
      : null,
    resolutionStatus: String(
      r.resolution_status
    ) as AdaptationIssueRecord["resolutionStatus"],
    resolutionText: r.resolution_text ? String(r.resolution_text) : null,
    resolvedAt: typeof r.resolved_at === "number" ? r.resolved_at : null,
  }));

  const blockingQaIssues = qaIssues.filter((i) => i.severity === "blocking");
  const nonBlockingQaIssues = qaIssues.filter((i) => i.severity !== "blocking");
  const unresolvedBlockingQaCount = blockingQaIssues.filter(
    (i) => i.resolutionStatus === "open"
  ).length;

  const parsedPass4 = safeParseEnvelopeData<Pass4ScreenplayPackageData>(pass4);
  const parsedPass5 = safeParseEnvelopeData<Pass5ProductionQAData>(pass5);
  const parsedGateB = safeParseEnvelopeData<GateBDecisionData>(gateB);

  const proposedAdditions = extractProposedAdditions(parsedPass4);

  const passesReady =
    Boolean(gateA && gateA.status === "approved") &&
    Boolean(
      pass4 && (pass4.status === "completed" || pass4.status === "approved")
    ) &&
    Boolean(
      pass5 && (pass5.status === "completed" || pass5.status === "approved")
    );

  return {
    sourceDocumentId: docRow.id,
    artifacts: { gateA, pass4, pass5, gateB },
    parsed: {
      pass4: parsedPass4,
      pass5: parsedPass5,
      gateB: parsedGateB,
    },
    qaIssues,
    blockingQaIssues,
    nonBlockingQaIssues,
    proposedAdditions,
    unresolvedBlockingQaCount,
    canApproveGateB: passesReady && unresolvedBlockingQaCount === 0,
  };
}

function normalizeLabelKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Approves Gate B (Screenplay & Production Handoff):
 * 1. Applies inline QA issue resolutions.
 * 2. Blocks approval (409 `GateBBlockedError`) if any blocking QA issue remains open
 *    OR if any Pass 4 `proposed_original_addition` block was not explicitly accepted.
 * 3. Non-destructively projects approved on-screen characters, filmed locations,
 *    and props/vehicles into Stage 2 `assets` — strictly preserving all existing
 *    locked faces, character sheets, wardrobes, locations, and props, and excluding
 *    mention-only characters & referenced/offscreen-only locations (e.g. Rashel's house).
 * 4. Projects approved episodes + authoritative screenplay references into Stage 3
 *    `episodes` without destroying existing clips.
 * 5. Persists immutable `gate_b_decision` artifact (`status: 'approved'`) while
 *    preserving the original Pass 4 screenplay artifact & version history.
 */
export function approveGateB(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    acceptedAdditionBlockKeys?: string[];
    qaIssueResolutions?: {
      issueId: string;
      resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed";
      resolutionText?: string | null;
    }[];
    producerNotes?: string | null;
  }
): {
  gateBArtifact: StoredStage1Artifact;
  decision: GateBDecisionData;
} {
  if (params.qaIssueResolutions && params.qaIssueResolutions.length > 0) {
    for (const r of params.qaIssueResolutions) {
      resolveAdaptationIssue(sqlite, {
        issueId: r.issueId,
        resolutionStatus: r.resolutionStatus,
        resolutionText: r.resolutionText ?? null,
      });
    }
  }

  const state = getGateBState(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: params.sourceDocumentId,
  });

  if (
    !state.artifacts.gateA ||
    !state.artifacts.pass4 ||
    !state.artifacts.pass5 ||
    !state.parsed.pass4 ||
    !state.parsed.pass5
  ) {
    throw new Error(
      "Gate B requires approved Gate A plus completed Pass 4 and Pass 5 artifacts."
    );
  }

  const unresolvedBlocking = state.blockingQaIssues.filter(
    (i) => i.resolutionStatus === "open"
  );

  const acceptedSet = new Set(params.acceptedAdditionBlockKeys ?? []);
  const unacceptedAdditions = state.proposedAdditions
    .map((a) => a.block.block_key)
    .filter((bk) => !acceptedSet.has(bk));

  if (unresolvedBlocking.length > 0 || unacceptedAdditions.length > 0) {
    throw new GateBBlockedError(unresolvedBlocking, unacceptedAdditions);
  }

  const pass1Artifact = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: params.sourceDocumentId,
    artifactType: "pass1_extraction",
  });
  const pass1Data = safeParseEnvelopeData<Pass1ExtractionData>(pass1Artifact);

  const pass4Data = state.parsed.pass4;
  const pass5Data = state.parsed.pass5;
  const pass4ArtifactId = state.artifacts.pass4.id;

  // Collect on-screen filming entities strictly from Pass 5 scenes
  const onscreenCharCounts = new Map<string, number>();
  const mentionOnlyChars = new Set<string>();
  const groupExtras = new Set<string>();
  const filmedLocations = new Map<string, Set<string>>();
  const propsAndVehicles = new Map<string, "prop" | "vehicle">();

  for (const sc of pass5Data.scenes) {
    const locName = sc.location.trim();
    if (locName) {
      const subs = filmedLocations.get(locName) ?? new Set<string>();
      if (sc.sublocation?.trim()) subs.add(sc.sublocation.trim());
      filmedLocations.set(locName, subs);
    }

    for (const c of sc.cast) {
      const name = c.name.trim();
      if (!name) continue;
      if (
        c.appearance_type === "onscreen" ||
        c.appearance_type === "offscreen_speaking" ||
        c.appearance_type === "voice_only"
      ) {
        onscreenCharCounts.set(name, (onscreenCharCounts.get(name) ?? 0) + 1);
      } else if (c.appearance_type === "group_extra") {
        groupExtras.add(name);
      } else if (c.appearance_type === "mentioned") {
        mentionOnlyChars.add(name);
      }
    }

    for (const g of sc.extras_groups ?? []) {
      if (g.trim()) groupExtras.add(g.trim());
    }
    for (const p of sc.props) {
      if (p.trim()) propsAndVehicles.set(p.trim(), "prop");
    }
    for (const v of sc.vehicles ?? []) {
      if (v.trim()) propsAndVehicles.set(v.trim(), "vehicle");
    }
  }

  // Characters who appear onscreen in ANY scene are NOT mention-only
  for (const name of onscreenCharCounts.keys()) {
    mentionOnlyChars.delete(name);
  }

  // Identify referenced/offscreen-only locations from Pass 1 that were NOT filmed in Pass 5
  const filmedLocLower = new Set(
    Array.from(filmedLocations.keys()).map(normalizeLabelKey)
  );
  const excludedOffscreenLocations: string[] = [];
  for (const loc of pass1Data?.locations ?? []) {
    if (
      loc.location_type === "unspecified" ||
      !filmedLocLower.has(normalizeLabelKey(loc.name))
    ) {
      if (loc.location_type !== "sublocation") {
        excludedOffscreenLocations.push(loc.name);
      }
    }
  }

  const insertedAssetLabels: string[] = [];
  const preservedAssetLabels: string[] = [];
  const projectedEpisodeNumbers: number[] = [];

  const tx = sqlite.transaction(() => {
    // 1. Non-destructive Stage 2 asset projection (only if `assets` table exists)
    const hasAssetsTable = Boolean(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='assets'"
        )
        .get()
    );

    if (hasAssetsTable) {
      const existingAssets = sqlite
        .prepare("SELECT id, label, type, is_locked FROM assets WHERE project_id = ?")
        .all(params.projectId) as {
        id: string;
        label: string;
        type: string;
        is_locked: number | null;
      }[];

      const existingByKey = new Map<string, { id: string; label: string }>();
      for (const a of existingAssets) {
        existingByKey.set(normalizeLabelKey(a.label), {
          id: a.id,
          label: a.label,
        });
      }

      const insertAsset = sqlite.prepare(
        `INSERT INTO assets (
          id, project_id, type, label, acting_profile, role_tier, risk_priority, is_locked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
      );

      // Project on-screen / speaking characters
      const sortedChars = Array.from(onscreenCharCounts.entries()).sort(
        (a, b) => b[1] - a[1]
      );
      sortedChars.forEach(([name, sceneCount], idx) => {
        const key = normalizeLabelKey(name);
        if (existingByKey.has(key)) {
          preservedAssetLabels.push(existingByKey.get(key)!.label);
          return;
        }
        const isLead = idx < 3 || sceneCount >= 2;
        insertAsset.run(
          crypto.randomUUID(),
          params.projectId,
          "character_sheet",
          name,
          `On-screen character across ${sceneCount} approved scene${sceneCount === 1 ? "" : "s"}`,
          isLead ? "lead" : "supporting",
          isLead ? 10 : 40
        );
        existingByKey.set(key, { id: "new", label: name });
        insertedAssetLabels.push(name);
      });

      // Project group extras
      for (const groupName of groupExtras) {
        const key = normalizeLabelKey(groupName);
        if (existingByKey.has(key)) {
          preservedAssetLabels.push(existingByKey.get(key)!.label);
          continue;
        }
        insertAsset.run(
          crypto.randomUUID(),
          params.projectId,
          "group_extras",
          groupName,
          "Unnamed background group from approved Pass 5 breakdown",
          "minor",
          40
        );
        existingByKey.set(key, { id: "new", label: groupName });
        insertedAssetLabels.push(groupName);
      }

      // Project filmed on-screen locations ONLY
      let locIdx = 0;
      for (const [locName, subs] of filmedLocations.entries()) {
        const key = normalizeLabelKey(locName);
        if (existingByKey.has(key)) {
          preservedAssetLabels.push(existingByKey.get(key)!.label);
          locIdx++;
          continue;
        }
        const isPrimary = locIdx < 3;
        const subDesc =
          subs.size > 0 ? ` (areas: ${Array.from(subs).join(", ")})` : "";
        insertAsset.run(
          crypto.randomUUID(),
          params.projectId,
          "location_plate",
          locName,
          `Filmed on-screen location${subDesc}`,
          isPrimary ? "primary" : "secondary",
          isPrimary ? 30 : 50
        );
        existingByKey.set(key, { id: "new", label: locName });
        insertedAssetLabels.push(locName);
        locIdx++;
      }

      // Project on-screen props & vehicles
      for (const [propName, kind] of propsAndVehicles.entries()) {
        const key = normalizeLabelKey(propName);
        if (existingByKey.has(key)) {
          preservedAssetLabels.push(existingByKey.get(key)!.label);
          continue;
        }
        insertAsset.run(
          crypto.randomUUID(),
          params.projectId,
          "prop_sheet",
          propName,
          kind === "vehicle"
            ? "On-screen vehicle from approved Pass 5 breakdown"
            : "On-screen prop from approved Pass 5 breakdown",
          "supporting",
          kind === "vehicle" ? 20 : 50
        );
        existingByKey.set(key, { id: "new", label: propName });
        insertedAssetLabels.push(propName);
      }
    }

    // 2. Non-destructive Stage 3 episode projection (only if `episodes` table exists)
    const hasEpisodesTable = Boolean(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='episodes'"
        )
        .get()
    );

    if (hasEpisodesTable) {
      const approvedAtIso = new Date().toISOString();
      for (const ep of pass4Data.episodes) {
        const scriptMd = renderEpisodeScreenplayMarkdown(ep);
        const estRuntime =
          typeof ep.estimated_runtime_seconds === "number"
            ? Math.round(ep.estimated_runtime_seconds)
            : null;
        const screenplayRef = {
          artifactId: pass4ArtifactId,
          gateBArtifactId: null,
          episodeArchitectureVersion: pass4Data.episode_architecture_version,
          episodeOrder: ep.episode_order,
          sceneCount: ep.scenes.length,
          approvedAt: approvedAtIso,
        };

        const existingEp = sqlite
          .prepare(
            "SELECT id, continuity_ledger_json FROM episodes WHERE project_id = ? AND episode_number = ? LIMIT 1"
          )
          .get(params.projectId, ep.episode_order) as
          | { id: string; continuity_ledger_json: string | null }
          | undefined;

        if (existingEp) {
          const mergedLedger = mergeScreenplayRefIntoLedger(
            existingEp.continuity_ledger_json,
            screenplayRef
          );
          sqlite
            .prepare(
              `UPDATE episodes
               SET title = ?, estimated_runtime_sec = COALESCE(?, estimated_runtime_sec),
                   script_md = ?, continuity_ledger_json = ?
               WHERE id = ?`
            )
            .run(ep.title, estRuntime, scriptMd, mergedLedger, existingEp.id);
        } else {
          const freshLedger = mergeScreenplayRefIntoLedger(null, screenplayRef);
          sqlite
            .prepare(
              `INSERT INTO episodes (
                id, project_id, episode_number, title, synopsis, plan_status,
                target_clip_duration_sec, estimated_runtime_sec, pacing_basis,
                clip_sizing_mode, script_md, continuity_ledger_json
              ) VALUES (?, ?, ?, ?, ?, 'not_planned', 10, ?, 'content_driven', 'beat_sized', ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              params.projectId,
              ep.episode_order,
              ep.title,
              `Approved Pass 4 screenplay (${ep.scenes.length} scene${ep.scenes.length === 1 ? "" : "s"})`,
              estRuntime,
              scriptMd,
              freshLedger
            );
        }
        projectedEpisodeNumbers.push(ep.episode_order);
      }
    }

    // 3. Persist immutable Gate B decision artifact (preserves original Pass 4 artifact & version history)
    const decision: GateBDecisionData = {
      approved_at: new Date().toISOString(),
      gate_a_artifact_id: state.artifacts.gateA!.id,
      pass4_artifact_id: pass4ArtifactId,
      pass5_artifact_id: state.artifacts.pass5!.id,
      accepted_addition_block_keys: Array.from(acceptedSet),
      resolved_qa_issue_keys: state.qaIssues
        .filter((i) => i.resolutionStatus !== "open")
        .map((i) => i.issueKey),
      stage2_projection: {
        insertedAssetLabels,
        preservedAssetLabels,
        excludedMentionOnlyCharacters: Array.from(mentionOnlyChars),
        excludedOffscreenLocations,
      },
      stage3_projection: {
        projectedEpisodeNumbers,
        screenplayArtifactId: pass4ArtifactId,
      },
      producer_notes: params.producerNotes ?? null,
    };

    const docRow = sqlite
      .prepare("SELECT source_version, raw_text_hash FROM source_documents WHERE id = ?")
      .get(params.sourceDocumentId) as {
      source_version: number;
      raw_text_hash: string;
    };

    const inputHash = computeArtifactInputHash({
      sourceDocumentId: params.sourceDocumentId,
      sourceHash: docRow.raw_text_hash,
      artifactType: "gate_b_decision",
      upstreamArtifactHashes: {
        gateA: state.artifacts.gateA!.inputHash,
        pass4: state.artifacts.pass4!.inputHash,
        pass5: state.artifacts.pass5!.inputHash,
      },
      modelSlug: "producer_gate_b",
      promptVersion: "2.0.0",
      schemaVersion: "1.0.0",
      constraints: {
        acceptedAdditionBlockKeys: decision.accepted_addition_block_keys,
        resolvedQaIssueKeys: decision.resolved_qa_issue_keys,
        producerNotes: decision.producer_notes,
      },
    });

    const started = beginPassArtifact(sqlite, {
      projectId: params.projectId,
      sourceDocumentId: params.sourceDocumentId,
      artifactType: "gate_b_decision",
      inputHash,
      upstreamArtifactIds: [
        state.artifacts.gateA!.id,
        pass4ArtifactId,
        state.artifacts.pass5!.id,
      ],
      promptVersion: "2.0.0",
      schemaVersion: "1.0.0",
      modelSlug: "producer_gate_b",
      forceNewVersion: true,
    });

    const envelope: Stage1ArtifactEnvelope<GateBDecisionData> = {
      artifact_type: "gate_b_decision",
      schema_version: "1.0.0",
      prompt_version: "2.0.0",
      source_document_id: params.sourceDocumentId,
      source_version: docRow.source_version,
      input_hash: inputHash,
      created_at: new Date().toISOString(),
      model: { provider: "producer", slug: "producer_gate_b" },
      usage: {},
      status: "approved",
      data: decision,
    };

    const completed = completePassArtifact(sqlite, {
      artifactId: started.artifact.id,
      envelope,
      status: "approved",
    });

    return { gateBArtifact: completed.artifact, decision };
  });

  return tx();
}
