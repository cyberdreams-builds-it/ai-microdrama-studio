# Antigravity Kickoff Prompt (Copy & Paste into Antigravity)

You are the Lead Systems Architect building **AI Microdrama Studio**—a local-first desktop web app running on a Microsoft Surface Book 3.

Before writing any code, read these two source-of-truth documents in this repository:
1. `docs/studio-app-system-spec.md` (v1.1)
2. `engines/engine-1-literary-to-microdrama.md` (v3.0)

## Your Mission: Build the Vertical Slice MVP on branch `feat/mvp-v1`

Do NOT try to build every secondary feature at once. Build a clean, runnable **Vertical Slice MVP** that proves the entire pipeline end-to-end:

### Phase 1: Project Scaffold & Git Hygiene
1. Create branch `feat/mvp-v1`.
2. Initialize a **Next.js 15 (App Router, TypeScript)** app with **Tailwind CSS**, **shadcn/ui**, and **Lucide Icons**.
3. Configure `.gitignore` to strictly ignore `.env.local`, `data/`, `storage/`, and `node_modules/`.
4. Create `.env.example` with placeholders for `OPENROUTER_API_KEY`, `TEIN_API_KEY`, `KIE_API_KEY`, and `HIGGSFIELD_API_KEY`.

### Phase 2: Local SQLite Database & Spend Guard
1. Set up **SQLite** (`better-sqlite3` + **Drizzle ORM**) at `./data/studio.db`.
2. Implement the exact tables from `docs/studio-app-system-spec.md`: `studio_settings`, `projects`, `assets`, `episodes`, `clips`, `audio_tracks`, and `jobs`.
3. Implement the **Spend Guard middleware** (`src/lib/spend-guard.ts`): before any paid Tein, Kie.ai, or Higgsfield request is dispatched, check `current_session_spend_usd + estimated_cost_usd <= max_session_spend_usd`. Block the request and return a clear UI error if it would exceed the cap.

### Phase 3: Unified API Adapters & Local Media Vault
1. **OpenRouter Adapter (`src/lib/adapters/openrouter.ts`):** Supports selectable free and paid models, loading `engines/engine-1-literary-to-microdrama.md` as the system prompt for the Co-Director Agent.
2. **Tein Adapter (`src/lib/adapters/tein.ts`):** Primary image & video adapter supporting `queueTier: 'vip' | 'standard' | 'priority'` (defaulting to `'vip'` for Seedance 2.5 / Kling 4.5), plus the **11-aspect-ratio normalization matrix** (`Auto`, `1:1`, `3:4`, `4:3`, `2:3`, `3:2`, `9:16`, `16:9`, `5:4`, `4:5`, `21:9`).
3. **Kie.ai Adapter (`src/lib/adapters/kie.ts`):** Primary **Music & SFX** adapter (`score`, `sfx`, `room_tone`) + secondary video fallback.
4. **Local Media Downloader & FFmpeg Utility (`src/lib/media/ffmpeg.ts`):** Automatically downloads completed media from provider URLs into `./storage/projects/{projectId}/`, extracts tack-sharp last frames for `CONT` handoffs, and supports safe-zone center-cropping for Tier 2/3 editorial aspect ratios (`4:5`, `2:3`, `5:4`, `3:2`).

### Phase 4: 4-Stage Dark-Mode Studio UI
Build the clean dark-mode 3-column workspace from the spec:
* **Top Bar:** Project title, 4-stage stepper (`1 Script → 2 Cast & Sets → 3 Episodes → 4 Edit`), Aspect Ratio selector (all 11 ratios), Video Model + Queue Tier (`VIP` / `Standard`) selector, and live `[Spend: $X.XX / $5.00 Cap]` indicator.
* **Left Sidebar:** Episode list + live **Continuity Ledger**.
* **Main Workspace:**
  * Stage 1: Manuscript upload/paste + Audit & Episode Map viewer.
  * Stage 2: Cast sheets & Asymmetric Location plates (with explicit Left/Right Landmark inputs).
  * Stage 3: Clip cards showing `R2V` / `CONT` / `I2V` badge, attachment pills, world-side lock, Copy button, Generate button, and `Draft → Pass → Upscale` status.
  * Stage 4: Rough-cut timeline + **Music & SFX (Kie.ai)** panel (score/SFX generator + dialogue ducking control).
* **Right Sidebar:** Co-Director Agent chat (OpenRouter model picker + `Ask before generating` toggle + `+ Assets Drawer`).

## Verification Before Stopping
1. Run `npm run build` and verify zero TypeScript or Next.js build errors.
2. Run database initialization and confirm `./data/studio.db` creates all tables cleanly.
3. Report back with a concise summary of what was built and exact commands to start the app locally (`npm run dev`). Do not push to `main`—keep everything on `feat/mvp-v1` for my review.