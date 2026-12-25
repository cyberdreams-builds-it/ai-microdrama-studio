import type Database from "better-sqlite3";

export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS studio_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  max_session_spend_usd REAL NOT NULL DEFAULT 5.00,
  current_session_spend_usd REAL NOT NULL DEFAULT 0.00,
  default_queue_tier TEXT NOT NULL DEFAULT 'vip',
  ask_before_generating INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  engine_mode TEXT NOT NULL,
  default_aspect_ratio TEXT NOT NULL,
  default_image_model TEXT NOT NULL,
  default_video_model TEXT NOT NULL,
  visual_look TEXT NOT NULL,
  palette_json TEXT,
  source_text TEXT,
  audit_md TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  type TEXT NOT NULL,
  label TEXT NOT NULL,
  acting_profile TEXT,
  locked_voice TEXT,
  landmark_left TEXT,
  landmark_right TEXT,
  image_prompt TEXT,
  local_file_path TEXT,
  is_locked INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS episodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  episode_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  script_md TEXT,
  continuity_ledger_json TEXT
);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  scene_code TEXT NOT NULL,
  router_mode TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'tein',
  video_model TEXT NOT NULL,
  queue_tier TEXT NOT NULL DEFAULT 'vip',
  aspect_ratio TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  world_side_lock TEXT,
  attachment_asset_ids_json TEXT,
  start_frame_path TEXT,
  compiled_prompt TEXT NOT NULL,
  status TEXT DEFAULT 'draft',
  local_video_path TEXT,
  last_frame_path TEXT,
  estimated_cost_usd REAL DEFAULT 0,
  actual_cost_usd REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audio_tracks (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  track_type TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'kie',
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  ducking_db INTEGER DEFAULT -20,
  local_file_path TEXT,
  cost_usd REAL DEFAULT 0,
  status TEXT DEFAULT 'draft'
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_job_id TEXT NOT NULL,
  queue_tier TEXT DEFAULT 'standard',
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  created_at INTEGER NOT NULL
);
`;

export function seedInitialData(sqlite: Database.Database) {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO studio_settings (id, max_session_spend_usd, current_session_spend_usd, default_queue_tier, ask_before_generating)
       VALUES (1, 5.00, 0.00, 'vip', 1)`
    )
    .run();

  const existingProject = sqlite
    .prepare(`SELECT COUNT(*) as count FROM projects`)
    .get() as { count: number };

  if (existingProject.count > 0) return;

  const now = Date.now();
  const projectId = "proj_bound_by_vows";

  const sourceText = `CHAPTER 1 — THE LAKEHOUSE ANNULMENT

The rain had stopped ten minutes ago, leaving the slate terrace slick as black glass above Lake Como's cold autumn water. Arthur Vance stood by the wrought-iron railing with his hands buried in his charcoal cashmere coat, watching the ferry lights blur across the fog. Inside his right coat pocket sat the engraved silver pocket watch Rachel's father had pressed into his palm three hours before dying—its inner lid etched with the date of the trust transfer Rachel still believed Arthur had forged.

Behind him, the French doors clicked open. Rachel didn't put on a wrap. She stepped onto the wet flagstones in her ivory silk dinner blouse, holding a folded cream envelope in her left hand.

"Sign the annulment before my brother comes downstairs," she said quietly. Her voice didn't shake, which meant she was furious. "Leave the house keys on the marble island. Keep the Geneva shares if that's what it takes."

Arthur turned halfway toward her, keeping his right hand around the cold watch in his pocket. "You think I married you for twelve percent of a shipping line."

"I saw the wire receipt in my father's study, Arthur." Her eyes dropped to his pocket, then snapped back to his face. "Don't make me call security on our anniversary."

Arthur pulled the silver pocket watch out with his right hand and set it face-up on the wet stone balustrade between them, popping the sprung lid so the warmth of the terrace sconce caught the engraving inside.

"Read the date under his initials," Arthur said softly. "Then tell me who wired the money out of Geneva."

Rachel stepped closer, her fingers hovering over the open silver lid. For two full seconds neither of them breathed—her pupils widened as she recognized her own brother's countersignature etched beside the date.`;

  const auditMd = `## Step 2: Literary Adaptation Audit — *Bound by Vows*

### 1. Core Dramatic Spine
* **Premise:** On their first anniversary at a fog-bound lakehouse, estranged heiress Rachel confronts her husband Arthur with annulment papers—only for a dead father's engraved pocket watch to expose her own brother as the family traitor.
* **Protagonist & Immediate Objective:** Rachel wants Arthur's signature and immediate departure before her brother Julian comes downstairs.
* **Central Emotional Promise:** High-restraint aristocratic betrayal turning on tactile physical proof.

### 2. Compression & Triage Plan
* **Keep:** The terrace confrontation, the annulment envelope vs. engraved silver pocket watch reversal.
* **Merge:** Combine off-screen Geneva trust exposition into the single physical engraving inside the watch lid (2 speaking leads, 2 asymmetric locations).
* **Cut:** Three paragraphs of ferry-light backstory (translated into Arthur's silent opening posture and pocketed right hand).

### 3. Prose-to-Visual Translation Plan
* *"Which meant she was furious"* → Measured low-register whisper, unblinking stillness, knuckles whitening on the cream envelope in her left hand.
* *Inner lid trust backstory* → Extreme macro insert of the sprung silver watch lid catching 3200K terrace sconce light on the countersignature.

### 4. Key Verbatim Lines & Hero Props
* **Lines:** *"Sign the annulment before my brother comes downstairs."* / *"You think I married you for twelve percent of a shipping line."* / *"Read the date under his initials."*
* **Hero Props:** Engraved Silver Pocket Watch (open lid), Folded Cream Annulment Envelope.

### 5. High-Risk VFX & Moderation Flags
* **Low VFX Risk:** Wet slate reflections & fog—anchor via asymmetric terrace landmarks so wet reflections never flip 180° on OTS reverse cuts.

---

## Step 3: Serialized Episode Map
* **Episode 1 — *The Watch on the Balustrade* (60s):** Opens mid-confrontation as Rachel steps onto the wet slate terrace with the annulment envelope. Escalates across their quiet accusation exchange until Arthur places and opens the silver pocket watch on the stone balustrade. Ends on a 2.5s silent extreme reaction close-up as Rachel reads her brother's signature—hard cut to black.
* **Episode 2 — *Footsteps on the Stair* (60s):** Picks up 1 second later inside the marble kitchen archway as Julian's footsteps descend; Rachel must hide the watch and bluff her own brother while Arthur watches her allegiance fracture in real time.`;

  const paletteJson = JSON.stringify({
    dominant60: "Wet charcoal slate & deep steel-blue evening mist (6500K ambient)",
    secondary30: "Warm limestone terrace wall & ivory silk catching 3200K iron sconce",
    accent10: "Tarnished sterling silver watch case & amber tungsten catchlights",
  });

  sqlite
    .prepare(
      `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, palette_json, source_text, audit_md, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      projectId,
      "Bound by Vows",
      "engine_1_literary",
      "9:16",
      "nano_banana_3",
      "seedance_2_5",
      "cinematic_film",
      paletteJson,
      sourceText,
      auditMd,
      now
    );

  // Seed Assets (2 Cast + 2 Asymmetric Locations + 1 Hero Prop)
  const insertAsset = sqlite.prepare(
    `INSERT INTO assets (id, project_id, type, label, acting_profile, locked_voice, landmark_left, landmark_right, image_prompt, local_file_path, is_locked)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertAsset.run(
    "asset_arthur_overcoat",
    projectId,
    "character_sheet",
    "Arthur — Cashmere Overcoat",
    "Late-thirties self-made maritime financier carrying the quiet physical economy of someone who grew up watching wealthier men talk too much. Broad shoulders held slightly inward against cold air, lean jaw with a faint shaving nick near the left chin, steady dark-hazel eyes with slow blink rate and sharp amber catchlights. Under accusation he never raises volume or gestures broadly; his weight settles onto both heels and his chin lowers two degrees. Triggered tic: when his integrity is questioned, his right thumb presses once against his crooked index knuckle before his hand moves. Measured, unhurried stride. However, when Rachel mentions her late father, his throat swallows once and his gaze drops briefly to the stone before re-locking onto hers.",
    "\"Low baritone, 38, crisp mid-Atlantic restraint, unhurried 2.1 words-per-second cadence that drops softer and drier under pressure rather than rising.\"",
    null,
    null,
    "Fixed Three-View Headless Character Reference Sheet (16:9) on neutral mid-grey studio backdrop, zero film grain: VIEW 1 — FULL BODY, FRONT, HEADLESS wearing tailored charcoal cashmere overcoat over dark slate turtleneck and charcoal wool trousers; VIEW 2 — FULL BODY, REAR; VIEW 3 — FRONT CLOSE-UP of 38-year-old man with sharp cheekbones, dark neatly combed hair, dark-hazel eyes, clean neutral studio lighting.",
    null,
    1
  );

  insertAsset.run(
    "asset_rachel_ivory",
    projectId,
    "character_sheet",
    "Rachel — Ivory Silk Blouse",
    "Mid-thirties old-money architectural restorer whose posture projects porcelain composure forged to survive a predatory family boardroom. Tall, collarbone-forward carriage, neck elongated, dark chestnut hair pinned in a low twist with two damp tendrils loose near her right temple, cool grey-green eyes with rapid micro-saccades that scan hands and pockets before faces. She treats anger as precision—still shoulders, controlled shallow inhales through the nose. Triggered tic: when bracing for conflict, her left ring finger taps the edge of whatever paper she holds. Smooth, deliberate heel-to-toe gait. However, when confronted with undeniable physical proof, her lips part three millimeters, blink rate freezes completely, and all defensive tension drains from her jaw.",
    "\"Clear mezzo-soprano, 34, cultivated coastal neutrality, poised medium-slow delivery whose consonants sharpen like cut glass when masking hurt.\"",
    null,
    null,
    "Fixed Three-View Headless Character Reference Sheet (16:9) on neutral mid-grey studio backdrop, zero film grain: VIEW 1 — FULL BODY, FRONT, HEADLESS wearing tailored ivory silk long-sleeve dinner blouse tucked into high-waisted black tailored trousers; VIEW 2 — FULL BODY, REAR; VIEW 3 — FRONT CLOSE-UP of 34-year-old woman with grey-green eyes, low pinned dark chestnut hair, clean neutral lighting.",
    null,
    1
  );

  insertAsset.run(
    "asset_loc_terrace",
    projectId,
    "location_plate",
    "Lakehouse Slate Terrace (Night)",
    null,
    null,
    "Wrought-iron railing & misty Lake Como drop-off (6500K blue dusk)",
    "Warm limestone French doors, boxwood hedge & glowing 3200K iron wall sconce",
    "Empty establishing location reference plate (9:16), wet charcoal slate lakehouse terrace right after autumn rain, ZERO people. LEFT SIDE: black wrought-iron balustrade and wide stone coping overlooking misty dark Lake Como water at 6500K twilight. RIGHT SIDE: warm cream limestone villa facade with tall paned French doors, clipped boxwood hedge, and a single lit 3200K warm iron lantern sconce casting amber pools across wet flagstones. Clean crisp architectural plate.",
    null,
    1
  );

  insertAsset.run(
    "asset_loc_kitchen",
    projectId,
    "location_plate",
    "Villa Marble Kitchen Archway",
    null,
    null,
    "Honed Nero Marquina marble island & brass pendant (3200K)",
    "Carved oak staircase landing descending from upper shadow",
    "Empty establishing location reference plate (9:16), luxury Italian villa kitchen at night, ZERO people. LEFT SIDE: honed black marble island with warm brushed-brass pendant light at 3200K. RIGHT SIDE: tall stone archway revealing dark carved-oak staircase descending from upper floor.",
    null,
    0
  );

  insertAsset.run(
    "asset_prop_watch",
    projectId,
    "prop_sheet",
    "Engraved Silver Pocket Watch",
    null,
    null,
    null,
    null,
    "Four-view Prop Reference Sheet on neutral mid-grey backdrop: antique sterling silver hunter-case pocket watch, sprung lid open at 95 degrees, white enamel Roman-numeral dial, inner silver lid cleanly engraved with cursive initials 'H.M. / J.M. — 14.10' in crisp macro detail.",
    null,
    1
  );

  // Seed Episodes
  const ep1Ledger = JSON.stringify({
    timeOfDay: "Night — 10 mins post-rain (6500K lake mist / 3200K sconce)",
    characters: [
      {
        name: "Arthur",
        wardrobe: "Charcoal cashmere overcoat (dry shoulders, hem slightly damp)",
        props: "Silver pocket watch (RIGHT pocket → placed open on balustrade)",
        state: "Calm restraint; knows Julian drained the Geneva trust",
      },
      {
        name: "Rachel",
        wardrobe: "Ivory silk blouse, no outer wrap, low chestnut twist",
        props: "Folded cream annulment envelope (LEFT hand)",
        state: "Controlled fury → stunned silent realization at 0:57",
      },
    ],
  });

  const ep2Ledger = JSON.stringify({
    timeOfDay: "Night — Continuous (30s after Ep 1 cliffhanger)",
    characters: [
      {
        name: "Rachel",
        wardrobe: "Ivory silk blouse (cuff damp from stone balustrade)",
        props: "Silver pocket watch concealed in RIGHT palm; annulment envelope on marble island",
        state: "Knows Julian forged the wire; testing Julian's alibi",
      },
      {
        name: "Arthur",
        wardrobe: "Charcoal cashmere overcoat (unbuttoned indoors)",
        props: "None (hands visible)",
        state: "Silent observer backing Rachel's pivot",
      },
    ],
  });

  const insertEpisode = sqlite.prepare(
    `INSERT INTO episodes (id, project_id, episode_number, title, script_md, continuity_ledger_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  insertEpisode.run(
    "ep_1",
    projectId,
    1,
    "The Watch on the Balustrade",
    `### EPISODE 1 — THE WATCH ON THE BALUSTRADE (~60s | 74 spoken words)\n\n**0:00–0:14 [Clip 1 — R2V]**\nEXT. LAKEHOUSE SLATE TERRACE — NIGHT\nWet flagstones shine between the wrought-iron lake railing (LEFT) and the warm 3200K limestone French doors & boxwood hedge (RIGHT). ARTHUR stands at the left railing, right hand inside his charcoal overcoat pocket. RACHEL steps from the right French doors in ivory silk, cream envelope held in her LEFT hand.\n\nRACHEL\n"Sign the annulment before my brother comes downstairs. Leave the house keys on the marble island."\n\n**0:14–0:28 [Clip 2a — CONT]**\nArthur turns halfway toward her, keeping his left shoulder toward the wrought-iron lake railing.\n\nARTHUR\n"You think I married you for twelve percent of a shipping line."\n\nRACHEL\n"I saw the wire receipt in my father's study, Arthur. Don't make me call security on our anniversary."\n\n**0:28–0:44 [Clip 2b — I2V Insert/Action]**\nArthur draws the engraved silver pocket watch with his RIGHT hand, sets it on the wet stone balustrade, and pops the lid open into the 3200K sconce beam.\n\nARTHUR\n"Read the date under his initials. Then tell me who wired the money out of Geneva."\n\n**0:44–0:58 [Clip 3a — R2V Cliffhanger]**\nRachel leans over the open silver lid. ZERO DIALOGUE. Her grey-green eyes lock on the etched countersignature; her lips part three millimeters, blink rate freezes—HARD CUT TO BLACK.`,
    ep1Ledger
  );

  insertEpisode.run(
    "ep_2",
    projectId,
    2,
    "Footsteps on the Stair",
    `### EPISODE 2 — FOOTSTEPS ON THE STAIR (~60s | Draft Outline)\n\nINT. VILLA MARBLE KITCHEN ARCHWAY — CONTINUOUS\nHeavy dress shoes descend the carved oak staircase (RIGHT). Rachel slides the open silver pocket watch off the terrace threshold into her RIGHT palm just as Julian enters under the brass pendant light (LEFT).`,
    ep2Ledger
  );

  // Seed Clips for Episode 1 (demonstrating R2V, CONT, I2V across the Three-Mode Shot Router)
  const insertClip = sqlite.prepare(
    `INSERT INTO clips (id, episode_id, scene_code, router_mode, provider, video_model, queue_tier, aspect_ratio, duration_sec, world_side_lock, attachment_asset_ids_json, start_frame_path, compiled_prompt, status, local_video_path, last_frame_path, estimated_cost_usd, actual_cost_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertClip.run(
    "clip_ep1_1",
    "ep_1",
    "1",
    "R2V",
    "tein",
    "seedance_2_5",
    "vip",
    "9:16",
    14,
    "Arthur=Left(Wrought-Iron Railing) | Rachel=Right(French Doors & Boxwood Hedge)",
    JSON.stringify([
      "asset_arthur_overcoat",
      "asset_rachel_ivory",
      "asset_loc_terrace",
    ]),
    null,
    `ATTACHMENT MANIFEST: Arthur — Cashmere Overcoat | Rachel — Ivory Silk Blouse | Lakehouse Slate Terrace (Night)
SETTINGS: Seedance 2.5 (VIP) | R2V | 9:16 | 14s | 720p

SCENE CONTEXT & ACTIVE REFERENCES: Exterior wet charcoal slate lakehouse terrace at night matching Lakehouse Slate Terrace (Night) exactly. The man in the charcoal cashmere overcoat matches Arthur — Cashmere Overcoat exactly, positioned CAMERA-LEFT beside the black wrought-iron railing overlooking 6500K misty lake water, his RIGHT hand resting inside his coat pocket. The woman in the ivory silk blouse matches Rachel — Ivory Silk Blouse exactly, stepping forward CAMERA-RIGHT in front of the warm limestone French doors and boxwood hedge lit by the 3200K iron wall sconce, holding a folded cream envelope in her LEFT hand.

PERFORMANCE & DIALOGUE: After a 0.9s ambient rain-drip beat, the woman stops two paces from the balustrade, shoulders still, grey-green eyes steady on him, and speaks in "Clear mezzo-soprano, 34, cultivated coastal neutrality, poised medium-slow delivery whose consonants sharpen like cut glass when masking hurt": "Sign the annulment before my brother comes downstairs. Leave the house keys on the marble island." Final 1.0s silent mouth-closed hold as he shifts his chin two degrees toward her.

CAMERA & LIGHTING: 47° FOV medium two-shot, no drift mid-segment, shadow-side three-quarter framing; 6500K cool blue lake mist from camera-left contrasting against 3200K warm amber sconce key on wet slate and ivory silk, live boom-mic terrace acoustics, natural 35mm cinema motion cadence.`,
    "passed",
    null,
    null,
    0.28,
    0.28
  );

  insertClip.run(
    "clip_ep1_2a",
    "ep_1",
    "2a",
    "CONT",
    "tein",
    "seedance_2_5",
    "vip",
    "9:16",
    14,
    "Arthur=Left(Wrought-Iron Railing) | Rachel=Right(French Doors & Boxwood Hedge)",
    JSON.stringify([
      "asset_arthur_overcoat",
      "asset_rachel_ivory",
      "asset_loc_terrace",
    ]),
    "./storage/projects/proj_bound_by_vows/clips/clip_ep1_1_last.png",
    `ATTACHMENT MANIFEST: Clip 1 Saved End-Frame (Start Frame) | Arthur — Cashmere Overcoat | Rachel — Ivory Silk Blouse
SETTINGS: Seedance 2.5 (VIP) | CONT | 9:16 | 14s | 720p

SCENE CONTEXT & ACTIVE REFERENCES: Direct seamless continuation from start frame on the wet slate terrace. Arthur remains locked CAMERA-LEFT against the black wrought-iron railing and misty lake; Rachel remains locked CAMERA-RIGHT before the warm 3200K French doors and boxwood hedge with the cream envelope in her LEFT hand.

PERFORMANCE & DIALOGUE: Arthur turns halfway toward her, weight settled on his heels, speaking in "Low baritone, 38, crisp mid-Atlantic restraint, unhurried 2.1 words-per-second cadence that drops softer and drier under pressure rather than rising": "You think I married you for twelve percent of a shipping line." HARD CUT at 0:06 to OTS reverse preserving exact world sides (Arthur foreground-left shoulder, Rachel midground-right by warm sconce). Rachel's eyes drop briefly to his right coat pocket then snap up: "I saw the wire receipt in my father's study, Arthur. Don't make me call security on our anniversary." 1.0s silent mouth-closed stillness at tail.

CAMERA & LIGHTING: 63° FOV medium-tight exchange, no drift mid-segment, dual 6500K dusk / 3200K tungsten sconce separation, crisp boom-mic dialogue with faint lake water ambience.`,
    "qc_review",
    null,
    null,
    0.28,
    0
  );

  insertClip.run(
    "clip_ep1_2b",
    "ep_1",
    "2b",
    "I2V",
    "tein",
    "kling_4_5",
    "vip",
    "9:16",
    12,
    "Arthur=Left(Wrought-Iron Railing) | Pocket Watch=Center Stone Balustrade | Rachel=Right(Sconce)",
    JSON.stringify([
      "asset_arthur_overcoat",
      "asset_prop_watch",
      "asset_loc_terrace",
    ]),
    "./storage/projects/proj_bound_by_vows/assets/watch_balustrade_keyframe.png",
    `ATTACHMENT MANIFEST: Composed Start Keyframe (Watch on Wet Balustrade) | Engraved Silver Pocket Watch | Arthur — Cashmere Overcoat
SETTINGS: Kling 4.5 (VIP) | I2V | 9:16 | 12s | 1080p

SCENE CONTEXT & ACTIVE REFERENCES: Tight tabletop/balustrade insert opening on the composed start frame. Arthur's RIGHT hand (in charcoal cashmere cuff from CAMERA-LEFT) sets the Engraved Silver Pocket Watch onto the wet dark stone balustrade and presses the crown with his SAME right thumb.

PERFORMANCE & DIALOGUE: Silent 1.0s mechanical click window as the sterling silver hunter lid springs open to 95 degrees, catching the warm 3200K sconce beam from camera-right across the engraved inner lid ('H.M. / J.M. — 14.10'). Off-camera left, Arthur speaks in "Low baritone, 38, crisp mid-Atlantic restraint, unhurried 2.1 words-per-second cadence that drops softer and drier under pressure rather than rising": "Read the date under his initials. Then tell me who wired the money out of Geneva." 1.0s silent hold on the gleaming engraving.

CAMERA & LIGHTING: Crisp macro push-in across wet stone texture, shallow depth of field, 3200K amber specular highlight across silver engraving against 6500K misty lake bokeh.`,
    "draft",
    null,
    null,
    0.36,
    0
  );

  insertClip.run(
    "clip_ep1_3a",
    "ep_1",
    "3a",
    "R2V",
    "tein",
    "seedance_2_5",
    "vip",
    "9:16",
    6,
    "Rachel=Right(Warm Sconce Key, Looking Down-Left at Balustrade)",
    JSON.stringify(["asset_rachel_ivory", "asset_loc_terrace"]),
    null,
    `ATTACHMENT MANIFEST: Rachel — Ivory Silk Blouse | Lakehouse Slate Terrace (Night)
SETTINGS: Seedance 2.5 (VIP) | R2V | 9:16 | 6s | 1080p

SCENE CONTEXT & ACTIVE REFERENCES: Extreme cliffhanger reaction close-up on the woman matching Rachel — Ivory Silk Blouse exactly, positioned CAMERA-RIGHT with warm 3200K limestone sconce rim light on her right temple and damp chestnut tendril, looking down-left toward the balustrade.

PERFORMANCE & DIALOGUE: ZERO DIALOGUE — COMPLETELY SILENT SHOT. Her grey-green eyes track three millimeters across the engraving below frame, micro-saccades abruptly freeze, pupils dilate subtly in the amber catchlight, her lips part three millimeters in silent shock as defensive tension drains from her jaw. Hold tack-sharp for final 1.5s before immediate hard cut to black.

CAMERA & LIGHTING: 84° telephoto portrait FOV (` + "`29°`" + ` equivalent tight close-up), no drift mid-segment, shallow focus locked on catchlights in eyes, 3200K warm side-key against 6500K dark slate background, quiet night air only.`,
    "draft",
    null,
    null,
    0.18,
    0
  );

  // Seed Audio Tracks (Kie.ai)
  const insertAudio = sqlite.prepare(
    `INSERT INTO audio_tracks (id, episode_id, track_type, provider, title, prompt, duration_sec, ducking_db, local_file_path, cost_usd, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertAudio.run(
    "audio_ep1_score",
    "ep_1",
    "score",
    "kie",
    "Ep 1 Multi-Act Chamber Suspense Score",
    "Minimalist nocturnal chamber thriller score, 58 seconds, instrumental only: Act 1 (0:00-0:28) sparse felt piano single notes and sub-bass pulse leaving clean vocal midrange pocket; Act 2 (0:28-0:44) tense cello harmonic swell on pocket-watch reveal; Act 3 (0:44-0:58) high bowed glass tension cutting to dead silence at 0:57.5 cliffhanger.",
    58,
    -20,
    null,
    0.06,
    "draft"
  );

  insertAudio.run(
    "audio_ep1_room",
    "ep_1",
    "room_tone",
    "kie",
    "Post-Rain Lake Como Terrace Room Tone",
    "Seamless diegetic night exterior room tone: gentle Lake Como water lapping below stone terrace, occasional soft water drop from iron railing, clean quiet nocturnal air, zero voices, zero music.",
    60,
    -22,
    null,
    0.02,
    "draft"
  );

  insertAudio.run(
    "audio_ep1_sfx",
    "ep_1",
    "sfx",
    "kie",
    "Sterling Silver Pocket Watch Lid Click",
    "Crisp close-mic Foley: heavy antique silver pocket watch set onto wet slate stone followed 0.4s later by sharp metallic spring-latch click of hunter lid popping open.",
    4,
    -6,
    null,
    0.02,
    "draft"
  );

  // Reflect initial passed Clip 1 spend ($0.28) in studio_settings so top bar Spend meter immediately feels alive
  sqlite
    .prepare(
      `UPDATE studio_settings SET current_session_spend_usd = 0.28 WHERE id = 1`
    )
    .run();
}
