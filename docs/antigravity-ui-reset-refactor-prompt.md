# Antigravity UI Reset & Refactor Prompt — AI Microdrama Studio (v2.2)

Refactor the existing Next.js + SQLite AI Microdrama Studio app to implement the exact **midnight-blue glass theme**, **Launch Screen**, **Stage 1 live analysis & 2-step transition modal**, **Stage 2 4-face picker & 3-slot character cards**, and **Stage 3–4 draft-to-finish workflow**. **Preserve all working backend API routes, SQLite schema, adapters, and FFmpeg utilities.**

## 0. Active Testing Override: Route Image Generation Through OpenRouter

* **Adapter Implementation (`src/lib/adapters/openrouter-image.ts`):**
  * Calls `POST https://openrouter.ai/api/v1/images` with `model`, `prompt`, `aspect_ratio`, `resolution`, and `input_references`.
  * Default testing model: `meta/muse-image-2` ($0.01/img, $0.04 per 4-face grid).
  * Selectable OpenRouter image roster in Settings:
    * `meta/muse-image-2` (Default — $0.01/img)
    * `bytedance-seed/seedream-5-5` ($0.035/img)
    * `google/gemini-nano-banana-2.1` ($0.03/img) & `google/gemini-nano-banana-3` ($0.04/img)
    * `openai/gpt-image-2.6-flare` ($0.06/img)
  * Tracks exact `usage.cost` into SQLite `current_session_spend_usd` and saves returned images to `./storage/projects/{projectId}/assets/`.
  * Tein image adapter stays intact and selectable via **Settings → Image Provider (`OpenRouter (Testing)` | `Tein (Production)`)**.
  * 4-face generation dispatches 4 parallel `generate_face_slot` calls, streaming each card into the grid as it completes.

## 1. Clean Boot & Launch Screen (`/`)
* Zero hardcoded seed data (*Bound by Vows*, *Arthur Vance*, *Rachel*, *The Watch on the Balustrade*).
* Starry midnight-blue backdrop (`#061438` → `#030a1e` → `#000000`), metallic silver-white `AI MICRODRAMA STUDIO` hero, frosted slate-blue dropzone (`up to 50 MB`), `Start without script`, and `Browse recent projects`.

## 2. Strict Visual Theme & Typography (Zero Gold, Zero Serif)
* `Plus Jakarta Sans` + `JetBrains Mono`. Zero serif fonts, zero amber/yellow/gold.

## 3. Minimal Shell & Sidebars
* Top bar: `[← Home]` + editable title + locked `Aspect Ratio · Style` subtitle; 4-stage `layoutId` stepper with live `MM:SS` timers & `ready/total` counts; Spend pill; `[Settings ⚙]` (LLM + OpenRouter Image Testing + Tein/Kie + Spend Cap).
* Left sidebar: `Full Manuscript` + `Episodes` with post-analysis hover `Split` / `Merge` on Stage 1; grouped `Characters`, `Locations`, `Props` tree with avatars & spinners on Stage 2; `Continuity` pinned at bottom.
* Right panel: `Co-Director` with live OpenRouter model selector, `Ask before generating`, Analysis Checklist, attached-asset pill, `+ Assets Drawer`, and Stage 3-only Quick Actions.

## 4. Stage 1 (`Script`)
* Raw-first manuscript load.
* Pre-analysis **Pacing Target** pill beside `Analyze Script with Co-Director →`: `Auto (60–90s)` | `Short (45–60s)` | `Extended (2–3 min)` | `Exact Count`.
* Live `%` progress bar, `MM:SS` timer, `Pause analyze`, checklist updates, zero images generated.
* Post-analysis: `Continue to Cast & Sets →` (2-step modal: 11 Aspect Ratios + 8 Styles → `Episode 1` vs `All episodes`).

## 5. Stage 2 (`Cast & Sets`)
* `All assets [count]`, Episode filter dropdown, active provider pill (`OpenRouter · Muse Image 2`).
* 4-state Human Character cards (`No faces yet` → 4 parallel streaming skeletons → `Pick a face` → 3-slot `Face` | `Main Sheet` | `+ Additional Looks` with hover tooltips).
* 2-slot Animal/Location/Prop cards, reusable `Uploads | Generations | Liked` Media Picker modal, sticky `Generate all ($X.XX est.)` batch bar.

## 6. Stage 3 (`Episodes`) & Stage 4 (`Edit`)
* `Plan episode`, Draft-First Gate (`1–4` `480p` takes → pick winner → `Finish in 1080p`).
* Rough-cut timeline, 4-frame `CONT` crossfade toggle, Kie.ai Music & SFX rack (`-20 dB` ducking), `Export 1080p Episode`, `Export Editing Package`.
