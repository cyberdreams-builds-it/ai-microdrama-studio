import { describe, expect, it } from "vitest";
import {
  buildAnimalSheetPrompt,
  buildHumanFacePrompt,
  buildHumanMainSheetPrompt,
  buildLocationPlatePrompt,
  buildPropSheetPrompt,
  inferPropViewCount,
  sanitizeVisualDescription,
} from "@/lib/prompts/stage-2-visual-prompts";

describe("Stage 2 visual prompt sanitization & separation", () => {
  it("strips handheld props, species labels, and transient actions from human descriptions", () => {
    const raw =
      "Viola: Werewolf queen in a charcoal coat, clutching a brass key and folded paper note, smirking in profile with another person.";
    const cleaned = sanitizeVisualDescription(raw, "human", "Viola");
    expect(cleaned.toLowerCase()).not.toContain("viola");
    expect(cleaned.toLowerCase()).not.toContain("werewolf");
    expect(cleaned.toLowerCase()).not.toContain("brass key");
    expect(cleaned.toLowerCase()).not.toContain("paper note");
    expect(cleaned.toLowerCase()).not.toContain("smirking");
    expect(cleaned.toLowerCase()).not.toContain("in profile");
    expect(cleaned.toLowerCase()).toContain("charcoal coat");
  });

  it("preserves physical object nouns on props even when stored description is lore-only", () => {
    const built = buildPropSheetPrompt({
      stylePreset: "cinematic_film",
      assetLabel: "Project files",
      description:
        "Four-view Prop Reference Sheet on neutral mid-grey studio backdrop: Project files. Rashel's months-long project that Seth hands over to Viola.",
    });
    expect(built.prompt.toLowerCase()).toContain("project files");
    expect(built.prompt.toLowerCase()).not.toContain("four-view prop reference sheet");
    expect(built.viewCount).toBe(1);
    expect(built.aspectRatio).toBe("4:3");
  });

  it("infers 2-view 16:9 layout for openable or double-sided props and 1-view 4:3 for simple objects", () => {
    expect(inferPropViewCount("folded cream paper letter", "Resignation Letter")).toBe(2);
    expect(inferPropViewCount("heavy crystal wine glass", "Wine Glass")).toBe(1);

    const twoView = buildPropSheetPrompt({
      stylePreset: "cinematic_film",
      assetLabel: "Leather Dossier",
      description: "worn brown leather dossier with tabbed pages",
    });
    expect(twoView.viewCount).toBe(2);
    expect(twoView.aspectRatio).toBe("16:9");
    expect(twoView.prompt).toContain("open state");
  });

  it("builds human face prompts on flat neutral mid-gray with lower-body garments stripped", () => {
    const prompt = buildHumanFacePrompt({
      stylePreset: "cinematic_film",
      assetLabel: "Rashel",
      description: "Late-20s woman, dark wavy hair, black blazer, scuffed leather boots, jeans",
      variationIndex: 1,
    });
    expect(prompt).toContain("Flat solid neutral mid-gray studio backdrop");
    expect(prompt.toLowerCase()).not.toContain("boots");
    expect(prompt.toLowerCase()).not.toContain("jeans");
    expect(prompt).toContain("no white background");
  });

  it("builds 3-panel headless human main sheet prompts with empty hands and zero text/borders", () => {
    const prompt = buildHumanMainSheetPrompt({
      stylePreset: "k_drama",
      assetLabel: "Seth",
      description: "Tall man in tailored navy wool coat and dark trousers",
    });
    expect(prompt).toContain("seamless three-panel studio photograph");
    expect(prompt).toContain("completely empty hands");
    expect(prompt).toContain("zero text");
    expect(prompt).toContain("never cropped at the chest");
  });

  it("builds 16:9 location plate prompts anchored to left/right landmarks with zero people", () => {
    const prompt = buildLocationPlatePrompt({
      stylePreset: "cinematic_film",
      assetLabel: "Stone Dungeon Cell",
      description: "Damp underground stone cell with low practical sconce lighting",
      landmarkLeft: "Rusted iron barred door",
      landmarkRight: "Rough-hewn stone corner with wall chains",
    });
    expect(prompt).toContain("wide establishing 16:9 film still");
    expect(prompt).toContain("Rusted iron barred door");
    expect(prompt).toContain("Rough-hewn stone corner with wall chains");
    expect(prompt).toContain("completely empty of people or characters");
  });

  it("builds 3-view animal sheet prompts without text or stat tables", () => {
    const prompt = buildAnimalSheetPrompt({
      stylePreset: "cinematic_film",
      assetLabel: "Silver Wolf",
      description: "Large silver-gray timber wolf with thick winter coat",
    });
    expect(prompt).toContain("seamless three-view studio photograph");
    expect(prompt).toContain("zero stat tables");
  });
});
