# AI Microdrama Studio — System Specification (v1.1)

**Target Hardware:** Microsoft Surface Book 3 (Local-First Desktop Web App — `$0/mo` hosting, no cloud database required)  
**Version Control:** GitHub (Code, Engine Prompts & Schema tracked; `.env`, SQLite DB & heavy media excluded)

---

## 1. Architecture & Tech Stack (Local-First on Surface Book 3)

Because 100% of LLM, image, video, and audio inference runs remotely via API, your Surface Book 3 only runs the UI, local database, async job poller, and lightweight FFmpeg post-processing.

* **Framework:** **Next.js 15 (App Router, TypeScript)** — unified frontend + local backend API routes in a single `npm run dev` command.
* **UI & Styling:** **Tailwind CSS + shadcn/ui + Lucide Icons** — dark-mode directing-room aesthetic matching the 4-stage studio layout.
* **Database:** **SQLite** (`better-sqlite3` + **Drizzle ORM**) stored locally at `./data/studio.db`. Zero cloud fees, instant queries, single-file backup.
* **Local Media Vault:** `./storage/projects/{projectId}/{assets|clips|audio}/` — the backend automatically downloads every completed image, video, and audio file to your SSD immediately so expiring provider URLs never break a project.
* **Post-Processing:** Local **FFmpeg** (`fluent-ffmpeg`) for:
  * Extracting tack-sharp end-frames (`CONT` handoffs).
  * Auto-cropping Tier 2/3 editorial aspect ratios (`4:5`, `2:3`, `5:4`, `3:2`) from safe-zone video renders.
  * Applying 4-frame crossfades, ducking music beds (`-18 dB` to `-22 dB`), and stitching rough-cut episode previews.

---

## 2. API Provider Strategy (Lowest Cost + Spend Guard)

Your backend uses **three clean gateway abstractions** so you can swap providers in `.env.local` without touching app code:

1. **LLM Gateway — OpenRouter (`OPENROUTER_API_KEY`):**
   * Single key for free drafting models and flagship reasoning models (Claude, GPT, Gemini) with pass-through pricing.
2. **Primary Image & Video Gateway — Tein (`TEIN_API_KEY`):**
   * Pay-as-you-go (`$1` = 1 credit, non-expiring, zero charge on failed renders) covering **Seedance 2.5 / 2.6**, **MAGI-2**, **Muse Video 2 / Image 2**, **Kling 4.0 / 4.5**, **Nano Banana**, and **Seedream**.
   * **VIP Slow-Queue Routing (`queueTier: 'vip'`):** Defaults batch/background video jobs to Tein's VIP slow-queue endpoints (`Seedance 2.5 VIP`, `Kling 4.5 VIP`) to slash per-second render costs while you work on other scenes, with a one-click toggle to `standard` or `priority` when you need instant turnaround.
   * **Hard Session Spend Cap (Mandatory):** A global `max_session_spend_usd` guardrail in SQLite/UI blocks any new paid API submission once the session total reaches your cap (default `$5.00`, adjustable in Settings) and warns before reference-video calls that bill input + output seconds.
3. **Primary Music & SFX Gateway (+ Secondary Media Fallback) — Kie.ai (`KIE_API_KEY`):**
   * **Dedicated Audio Engine:** Primary provider for **Episode Scores** (multi-act cues, `$0.06/song`), **SFX** (impacts, doors, footsteps), **Room Tone**, and **Stem Separation** (vocal isolation).
   * **Secondary Media Fallback:** Available per clip for models not on Tein (e.g., **HappyWan**) or as a failover.
4. **Optional Promo Override — Higgsfield API (`HIGGSFIELD_API_KEY`):**
   * Optional toggle when promotional/volume discounts beat Tein on standard-speed Seedance or HappyWan runs.

---

## 3. Music & SFX Generation Module (Powered by Kie.ai)

Built directly into **Stage 4 (Edit)** and accessible from the **Co-Director Agent**:

* **Multi-Act Episode Score Generator:** Takes the episode's exact runtime (e.g., `1:28`) and scene-transition timestamps (e.g., `0:48` kitchen-to-lake drop) to generate a cohesive, dialogue-friendly score ending on a hard cliffhanger cutoff.
* **SFX & Room-Tone Generator:** Generates standalone diegetic cues (rain, distant lake water, room hum, door clicks) to layer under isolated dialogue.
* **FFmpeg Mix Presets:** One-click dialogue ducking (`-18 dB` to `-22 dB` under speech, swelling during silent reaction beats) and local `.wav`/`.mp3` export.

---

## 4. SQLite Database Schema (`src/db/schema.ts`)

```sql
-- Global Studio Settings & Hard Spend Guard
CREATE TABLE studio_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  max_session_spend_usd REAL NOT NULL DEFAULT 5.00,
  current_session_spend_usd REAL NOT NULL DEFAULT 0.00,
  default_queue_tier TEXT NOT NULL DEFAULT 'vip', -- 'vip' | 'standard' | 'priority'
  ask_before_generating INTEGER NOT NULL DEFAULT 1
);

-- Projects (Novels or Original Series)
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  engine_mode TEXT NOT NULL,          -- 'engine_1_literary' | 'engine_2_original'
  default_aspect_ratio TEXT NOT NULL, -- 'Auto'|'1:1'|'3:4'|'4:3'|'2:3'|'3:2'|'9:16'|'16:9'|'5:4'|'4:5'|'21:9'
  default_image_model TEXT NOT NULL,  -- 'nano_banana_3'|'seedream_5_5'|'gpt_image_2_6'|'muse_image_2'
  default_video_model TEXT NOT NULL,  -- 'seedance_2_5'|'magi_2'|'happywan'|'muse_video_2'|'kling_4_5'|'flow_manual'
  visual_look TEXT NOT NULL,          -- 'cinematic_film' | 'raw_documentary'
  palette_json TEXT,                  -- 60/30/10 materials + Kelvin WB
  source_text TEXT,                   -- Uploaded chapter/novel
  audit_md TEXT,                      -- Approved Step 2 Audit
  created_at INTEGER NOT NULL
);

-- Cast, Locations, Props & Group Extras
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  type TEXT NOT NULL,                 -- 'character_sheet'|'character_variant'|'location_plate'|'prop_sheet'|'group_extras'
  label TEXT NOT NULL,                -- Human-readable: 'Arthur — Cashmere Overcoat'
  acting_profile TEXT,                -- 150-200 word master profile
  locked_voice TEXT,                  -- Permanent 1-2 sentence voice anchor
  landmark_left TEXT,                 -- Asymmetric location left landmark
  landmark_right TEXT,                -- Asymmetric location right landmark
  image_prompt TEXT,
  local_file_path TEXT,               -- './storage/projects/.../arthur.png'
  is_locked INTEGER DEFAULT 0
);

-- Episodes
CREATE TABLE episodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  episode_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  script_md TEXT,
  continuity_ledger_json TEXT         -- Wardrobe, stains, props, knowledge state
);

-- Clips & Three-Mode Shot Router
CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  scene_code TEXT NOT NULL,           -- '1', '2a', '2b', '3a'
  router_mode TEXT NOT NULL,          -- 'R2V' | 'CONT' | 'I2V' | 'INSERT'
  provider TEXT NOT NULL DEFAULT 'tein', -- 'tein' | 'kie' | 'higgsfield' | 'manual'
  video_model TEXT NOT NULL,
  queue_tier TEXT NOT NULL DEFAULT 'vip', -- 'vip' | 'standard' | 'priority'
  aspect_ratio TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  world_side_lock TEXT,               -- 'Arthur=Left(Railing) | Rachel=Right(Hedge)'
  attachment_asset_ids_json TEXT,     -- Ordered array of asset IDs
  start_frame_path TEXT,              -- Saved end-frame for CONT or cut-shot keyframe
  compiled_prompt TEXT NOT NULL,
  status TEXT DEFAULT 'draft',        -- 'draft'|'generating'|'qc_review'|'passed'|'upscaled'|'failed'
  local_video_path TEXT,
  last_frame_path TEXT,               -- Auto-extracted by FFmpeg on completion
  estimated_cost_usd REAL DEFAULT 0,
  actual_cost_usd REAL DEFAULT 0
);

-- Music & SFX Tracks (Primary Provider: Kie.ai)
CREATE TABLE audio_tracks (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  track_type TEXT NOT NULL,           -- 'score' | 'sfx' | 'room_tone' | 'stem_vocal'
  provider TEXT NOT NULL DEFAULT 'kie',
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  ducking_db INTEGER DEFAULT -20,     -- Dialogue ducking level
  local_file_path TEXT,               -- './storage/projects/.../audio/ep1-score.mp3'
  cost_usd REAL DEFAULT 0,
  status TEXT DEFAULT 'draft'         -- 'draft'|'generating'|'ready'|'failed'
);

-- Async API Job Queue
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,             -- 'tein' | 'kie' | 'higgsfield'
  provider_job_id TEXT NOT NULL,
  queue_tier TEXT DEFAULT 'standard', -- 'vip' | 'standard' | 'priority'
  target_type TEXT NOT NULL,          -- 'asset' | 'clip' | 'audio'
  target_id TEXT NOT NULL,
  status TEXT NOT NULL,               -- 'queued'|'processing'|'completed'|'failed'
  error_message TEXT,
  created_at INTEGER NOT NULL
);
```

---

## 5. Unified API Adapter Contracts (`src/lib/adapters/`)

Every media provider implements a shared TypeScript interface so the UI stays model-agnostic:

```ts
export type AspectRatio =
  | 'Auto' | '1:1' | '3:4' | '4:3' | '2:3' | '3:2'
  | '9:16' | '16:9' | '5:4' | '4:5' | '21:9';

export type QueueTier = 'vip' | 'standard' | 'priority';

export interface VideoGenerationRequest {
  provider: 'tein' | 'kie' | 'higgsfield';
  model: 'seedance_2_5' | 'magi_2' | 'happywan' | 'muse_video_2' | 'kling_4_5';
  queueTier: QueueTier;        // Defaults to 'vip' on Tein for lowest cost
  routerMode: 'R2V' | 'CONT' | 'I2V';
  prompt: string;
  aspectRatio: AspectRatio;
  durationSec: number;
  resolution: '480p' | '720p' | '1080p' | '4k';
  referenceImages: string[];
  startFrame?: string;         // Required for CONT / I2V
  endFrame?: string;           // Optional (MAGI-2)
}

export interface AudioGenerationRequest {
  provider: 'kie';
  trackType: 'score' | 'sfx' | 'room_tone';
  prompt: string;
  durationSec: number;
  instrumentalOnly: boolean;
}

export interface SpendGuardCheck {
  estimatedCostUsd: number;
  currentSessionSpendUsd: number;
  maxSessionSpendUsd: number;
  allowed: boolean;            // False blocks API dispatch until user raises cap
}
```

### Aspect Ratio Normalization Matrix
* **GPT Image 2.5 / 2.6:** Translates ratio strings to exact multiples-of-16 pixels (`4:5` → `1024x1280`, `2:3` → `1024x1536`, `5:4` → `1280x1024`, `3:2` → `1536x1024`, `21:9` → `1792x768`).
* **Video Models:** `1:1, 3:4, 4:3, 9:16, 16:9, 21:9, Auto` pass natively. `4:5` & `2:3` route via exact-ratio `I2V` start frame (or `3:4` + FFmpeg center-crop). `5:4` & `3:2` route via exact-ratio `I2V` start frame (or `4:3`/`16:9` + FFmpeg center-crop).

---

## 6. UI Wireframes (4-Stage Studio Layout)

```text
+------------------------------------------------------------------------------------+
| [Logo] Bound by Vows  | (1) Script  (2) Cast & Sets  (3) Episodes  (4) Edit        |
|                       | [9:16 v] [Tein: Seedance 2.5 VIP v] [Spend: $1.42/$5.00]   |
+---------------+--------------------------------------------+-----------------------+
| LEFT SIDEBAR  | MAIN WORKSPACE (Changes by Stage 1-4)      | CO-DIRECTOR AGENT     |
|               |                                            |                       |
| [Full Script] | Stage 1: Manuscript + Audit / Episode Map  | Chat with OpenRouter  |
| - Ep 1 (60s)  | Stage 2: Cast Grid + Asymmetric Sets       | (Model picker: Free / |
| - Ep 2 (60s)  |          (Left/Right Landmark tags!)       |  Claude / GPT / Gem)  |
|               | Stage 3: Clip Cards:                       |                       |
| [Continuity   |   +--------------------------------------+ | [Ask before gen: ON]  |
|  Ledger]      |   | Clip 2a | [CONT] | 10s | Tein (VIP)  | | [Spend Cap: $5.00]    |
| - Arthur: dry |   | Refs: [Clip 1 End-Frame]             | |                       |
| - Rachel: mad |   | Side Lock: Arthur=L | Rachel=R       | | Quick Actions:        |
|               |   | [Prompt Preview] [Copy] [Generate]   | | > Patch w/ Insert     |
|               |   | Status: [Draft] -> [Pass] [Upscale]  | | > Extract Last Frame  |
|               |   +--------------------------------------+ | > Export shotlist.html|
|               | Stage 4: Timeline + 4-Frame Crossfade +    |                       |
|               |   [Music & SFX (Kie.ai)] (Score/SFX/Room)  | [+ Assets Drawer]     |
|               |   [Ducking: -20dB] [Export Rough Cut]      | (Cast|Uploads|Gen|Fav)|
+---------------+--------------------------------------------+-----------------------+
```

---

## 7. GitHub Repository Structure & Hygiene

```text
ai-microdrama-studio/
├── engines/
│   ├── engine-1-literary-to-microdrama.md   # Tracked in Git (v3.0)
│   └── engine-2-trend-to-microdrama.md      # Tracked in Git (future)
├── docs/
│   ├── studio-app-system-spec.md            # Tracked in Git (v1.1)
│   └── antigravity-kickoff-prompt.md        # Tracked in Git
├── src/
│   ├── app/                                 # Next.js 4-stage UI & API routes
│   ├── db/                                  # Drizzle SQLite schema & Spend Guard
│   └── lib/adapters/                        # OpenRouter, Tein, Kie.ai, Higgsfield, FFmpeg
├── data/                                    # IGNORED (.gitignore) — studio.db
├── storage/                                 # IGNORED (.gitignore) — MP4s, PNGs, MP3s
├── .env.local                               # IGNORED (.gitignore) — API keys
├── .env.example                             # Tracked — blank key template
└── .gitignore
```