import fs from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

const SCHEMAS_DIR = path.resolve(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "schemas"
);

const EXPECTED_SCHEMAS = [
  "pass1_extraction.schema.json",
  "pass2_map_audit.schema.json",
  "pass3_episode_architecture.schema.json",
  "pass4_screenplay_package.schema.json",
  "pass5_production_qa.schema.json",
];

describe("v2 Narrative Intelligence JSON Schemas (Ajv 2020-12 compilation baseline)", () => {
  it("compiles all 5 bundled Stage 1 JSON Schemas with Ajv2020 cleanly", () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);

    for (const file of EXPECTED_SCHEMAS) {
      const fullPath = path.join(SCHEMAS_DIR, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const raw = JSON.parse(fs.readFileSync(fullPath, "utf-8"));
      const validate = ajv.compile(raw);
      expect(typeof validate).toBe("function");
    }
  });
});
