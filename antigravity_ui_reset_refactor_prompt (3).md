# Antigravity UI Reset & Refactor Prompt — AI Microdrama Studio (v2.2)

Refactor the existing Next.js + SQLite AI Microdrama Studio app to implement the exact **midnight-blue glass theme**, **Launch Screen**, **Stage 1 live analysis & 2-step transition modal**, **Stage 2 4-face picker & 3-slot character cards**, and **Stage 3–4 draft-to-finish workflow**. **Preserve all working backend API routes, SQLite schema, adapters, and FFmpeg utilities.**

## 0. Active Testing Override: Route Image Generation Through OpenRouter

For this testing phase, route **all Stage 2 image generations** (4-face options, main character sheets, alternate looks, location plates, and props) through **OpenRouter's dedicated Images API** using `OPENROUTER_API_KEY`—so the user can test Stages 1 and 2 end-to-end with a single API key before funding Tein.

* **Adapter Implementation (`src/lib/adapters/openrouter-image.ts`):**
  * Call OpenRouter's **`POST https://openrouter.ai/api/v1/images`** endpoint with standardized `model`, `prompt`, `aspect_ratio`, `resolution`, and `input_references` parameters.
  * **Default Testing Model:** Lock **`meta/muse-image-2`** (**$0.01/image**, `$0.04` per 4-face grid) as the default.
  * **Selectable OpenRouter Image Roster (in Settings):**
    * `meta/muse-image-2` (Default — $0.01/img, fast testing & 4-face grids)
    * `bytedance-seed/seedream-5-5` (Character sheets, alternate looks & wardrobe edits)
    * `google/gemini-nano-banana-2.1` & `google/gemini-nano-banana-3` (Master location plates & multi-ref sheets)
    * `openai/gpt-image-2.6-flare` (Multi-view layout sheets & crisp text/signage props)
  * Read exact `usage.cost` from the OpenRouter response and increment `current_session_spend_usd` in SQLite so the Session Spend Cap tracks real spend accurately.
  * Extract the returned image payload (base64 data URL or remote URL), decode/save it immediately to the local vault (`./storage/projects/{projectId}/assets/`), and record its local path in SQLite.
  * Keep the **Tein** image adapter intact and selectable in **Settings → Image Provider (`OpenRouter (Testing)` | `Tein (Production)`)**, defaulting to **`OpenRouter (Testing)`** for now.
  * For 4-face generation, fire 4 parallel OpenRouter `/api/v1/images` requests (or 4 distinct seed/variation calls) and stream each card into the 4-face grid as it completes.

## 1. Wipe Dummy Seed Data & Build the True Launch Screen (`/`)

1. **Remove all hardcoded seed data:** Delete any seed script or default database rows for *"Bound by Vows"*, *"Arthur Vance"*, *"Rachel"*, or *"The Watch on the Balustrade"*. The app must boot clean with zero fake projects.
2. **Dedicated Launch Screen (`/`):**
   * **Background:** Deep midnight-blue starry night gradient (`#061438` top → `#030a1e` mid → `#000000` bottom) with subtle starlight dots.
   * **Hero:** Bold geometric sans-serif title (`AI MICRODRAMA STUDIO`) in cool silver-white metallic gradient (`#ffffff` → `#94a3b8`) + clean 1-line subtitle.
   * **Primary Action Card:** Centered frosted slate-blue glass dropzone (`Upload your script or novel` — `PDF, DOCX, FDX, TXT, or MD · up to 10 MB`). Uploading creates a new SQLite project, stores the raw untouched text, and routes to `/project/[id]`.
   * **Secondary Pills:** `Start without script` and `Browse recent projects` (shown when projects exist in SQLite).

## 2. Strict Visual Theme & Typography (Zero Gold, Zero Serif)

Enforce these global tokens in `globals.css` and Tailwind config:

* **Fonts:** `Inter` or `Plus Jakarta Sans` for all UI & headings; `JetBrains Mono` for manuscript/prompts. **Strictly ZERO serif fonts.**
* **Colors:**
  * `--bg-base`: `#050811` | `--bg-surface`: `#0b1120` | `--bg-glass`: `rgba(24, 39, 72, 0.42)` (`backdrop-filter: blur(16px)`)
  * `--border-subtle`: `rgba(148, 179, 224, 0.14)` | `--border-active`: `rgba(147, 197, 253, 0.45)`
  * `--text-primary`: `#f1f5f9` | `--text-secondary`: `#94a3b8`
  * `--accent-primary`: `#e2e8f0` (silver-white buttons with `#050811` text) and `#3b82f6` / `#60a5fa` (cool sapphire highlights)
  * `--status-success`: `#34d399` (passed QC, completed checklist ticks, spend ok)
  * **Strictly ZERO amber, yellow, or gold anywhere.**

## 3. Minimal Top Bar & Quiet Layout Shell (`/project/[id]`)

* **Top Bar:**
  * Left: `[← Home]` + editable `Project Title` (plus compact subtle subtitle showing locked aspect ratio & style once chosen).
  * Center: Animated 4-stage stepper: `1 Script` (shows live/final analysis elapsed timer `MM:SS`) → `2 Cast & Sets` (shows `ready/total` count + active timer) → `3 Episodes` (`ready/total`) → `4 Edit`.
  * Right: Compact `[Spend: $0.00 / $5.00]` badge + `[Settings ⚙]` modal trigger (holds OpenRouter LLM & Image Testing settings, Tein/Kie defaults, VIP/Standard/Priority queue tier, and Spend Cap).
* **Left Sidebar:** Quiet, collapsible. Shows `Full Manuscript` + `Episodes` (with hover `Merge` / `Split` actions post-analysis) on Stage 1; switches to grouped `Characters`, `Locations`, `Props` tree with circular face avatars/spinners on Stage 2. Pin `Continuity` as a collapsed drawer trigger at the very bottom.
* **Right Panel (`Co-Director`):**
  * Dynamic OpenRouter model dropdown (`Auto` + live free/paid OpenRouter models—no hardcoded outdated model names).
  * `Ask before generating` toggle + live step-by-step progress checklist during analysis/building (`Read the script`, `Split into X episodes`, `Found: X characters, Y locations, Z props`).
  * `+ Assets Drawer` trigger at bottom. **Hide Stage 3 Quick Actions (`Patch Insert`, `Last Frame`, `shotlist.html`) on Stages 1 & 2.**

## 4. Stage 1 (`Script`) — Raw-First Load, Pacing Target, Live Telemetry & 2-Step Modal

1. **Raw-First Load:** After uploading a script/chapter/novel, display the **untouched raw manuscript** in a single spacious center canvas. Do NOT auto-populate episodes or assets yet.
2. **Pre-Analysis Pacing Pill:** Place a compact pacing selector beside **`Analyze Script with Co-Director →`** with options: `Auto (60–90s)` | `Short (45–60s)` | `Extended (2–3 min)` | `Exact Count`. Pass the chosen target to OpenRouter during Pass 1 episode splitting.
3. **Live Analysis Telemetry:** Clicking **`Analyze Script with Co-Director →`** triggers the OpenRouter LLM pipeline (`Engine 1 v3.0`) and displays:
   * A live elapsed-time counter (`MM:SS`) in the top stepper (`1 Script 02:00`), saved to SQLite for personal tracking.
   * A top progress bar with live percentage (`0% → 100%`), active phase text (`Finding the episodes`, `Finding places and props`), and a **`Pause analyze`** button.
   * Live checklist updates in the right Co-Director panel.
   * **Backend Extraction:** During analysis, extract and save all episodes, characters (distinguishing humans vs. animals/creatures), locations, and props with full descriptions in SQLite—**with zero images generated**.
4. **Post-Analysis Controls:** Once analysis hits `100%`, replace the analyze button with **`Continue to Cast & Sets →`**, reveal the `Manuscript | Audit & Episode Map` pill toggle, and allow **`Merge`** / **`Split`** on episodes in the left sidebar.
5. **Two-Step Transition Modal (on clicking `Continue to Cast & Sets →`):**
   * **Modal Step 1 — Format & Style:**
     * **Select aspect ratio:** All **11 ratios** (`Auto`, `1:1`, `3:4`, `4:3`, `2:3`, `3:2`, `9:16`, `16:9`, `5:4`, `4:5`, `21:9`).
     * **Select style:** Visual preview card grid (e.g., *Cinematic Film Realism*, *Raw Documentary*, *K-Drama*, *Romantic Comedy*, *Dark Academia*, *Coming of Age*, *Anime*, *Noir 3D*) → **`Continue`**.
   * **Modal Step 2 — Scope (`What should we make first?`):**
     * Two selectable glass cards: **`Episode 1`** (*Cast, shots, and edit for Episode 1 to test the flow for less*) vs. **`All episodes`** (*Cast, shots, and edit for the whole script*) → **`Start building`**.
   * Confirming routes smoothly to **Stage 2 (`Cast & Sets`)**.

## 5. Stage 2 (`Cast & Sets`) — 4-Face Picker, 3-Slot Character Cards & Media Modal

1. **Auto-Populated Asset List (No Images Yet):**
   * Header shows `All assets [count]` + Episode filter dropdown (`Episode 1 v`) + active image provider pill (`OpenRouter · Muse Image 2`).
   * While compiling full asset prompts/details, show skeleton cards with `Building Episode 1 cast` and a live elapsed timer.
   * Once ready, group cards under **`Characters`**, **`Locations`**, and **`Props`**—all auto-named from analysis with **no images generated yet**.
   * Show real USD cost estimates on every generate button (e.g., `$0.04` for 4 faces, `$0.01` for 1 sheet on Muse Image 2—never display "Free").
2. **Human Character Card State Machine:**
   * **State A — Empty (`No faces yet`):** Shows placeholder + **`Generate faces ($0.04)`** (4 options via OpenRouter) + **`Upload`** + footer (`Edit manually`, `History`, `Edit with Co-Director`).
   * **State B — Generating 4 Faces:** Expands into 4 parallel `Generating` skeleton cards, starts live timer in top stepper (`2 Cast 0/12 00:14`), shows spinner next to name in left sidebar, and offers **`Cancel`**.
   * **State C — 4-Face Picker (`Pick a face`):** Displays 4 generated face portraits side-by-side. Clicking directly on a face selects it (sapphire border + checkmark badge), reveals top-right hover icons, and switches the primary CTA to **`Generate main sheet ($0.01)`** alongside `Regenerate` and `Upload`.
   * **State D — Locked Face + 3-Slot Horizontal Layout (`No sheets yet` → `Ready`):**
     * Updates the character's circular avatar in the left sidebar.
     * Displays **3 horizontal slots** side-by-side:
       1. **Left (`Face`):** Locked face-only portrait. Hovering reveals 3 stacked top-right circular icon buttons with tooltips (**`Full view`** lightbox, **`Download [asset]`**, **`Edit with Co-Director`** which attaches the image to the right Co-Director chat) plus a bottom **`Change`** pill to swap/upload a different face.
       2. **Middle (`Main Sheet`):** Main headless Character Sheet slot (`Sheet [Name] Ep. 1`). Visually quiet when unhovered; hovering reveals **`Generate`** and **`Upload`** directly on the card (footer `Generate` / `Upload` remain accessible).
       3. **Right (`+` Additional Looks):** Dashed glass card with `+` icon to add alternate outfits, changed looks, or state variants across the series.
3. **Animals, Locations & Props Cards:**
   * Skip the 4-face picker; open directly as a 2-slot horizontal card: **Primary Sheet/Plate** (`Generate` / `Upload`) + **`+` Variant/State** slot (e.g., night version, damaged prop). Location cards include editable **Left/Right Asymmetric Landmark** tags.
4. **Reusable Media Picker Modal (triggered by any `Upload` or `Change` button):**
   * Glass modal with tabs: **`Uploads`** | **`Generations`** | **`Liked`**, plus `Recent / All` pills, `Sort by`, and an **`Upload media`** dropzone tile to import files from the Surface Book 3.
5. **Bottom Batch Bar:** Sticky footer bar showing remaining ungenerated assets for the episode and **`Generate all ($X.XX est.)`** guarded by the Session Spend Cap.

## 6. Stage 3 (`Episodes`) & Stage 4 (`Edit`)

* **Stage 3 (`Episodes`):**
  * **`Plan episode`** button breaks the episode into scene/clip cards (`R2V` / `CONT` / `I2V` badge, attachment pills, world-side lock, per-clip model & Tein `VIP / Standard` selector).
  * **Draft-First Gate:** Generate **1–4 draft takes at 480p** (cheap preview) → pick winning take → **`Finish in 1080p`** upscale.
  * Exposes Stage 3 Co-Director Quick Actions (`Patch Insert`, `Last Frame`, `Export shotlist.html`).
* **Stage 4 (`Edit`):**
  * Ordered rough-cut timeline of approved clips with 4-frame crossfade toggle on `CONT` joins.
  * Integrated **Music & SFX (Kie.ai)** rack (Multi-Act Score, SFX, Room Tone) with `-20 dB` dialogue ducking.
  * **`Export 1080p Episode`** (FFmpeg local stitch) and **`Export Editing Package`** (script + notes + clips).

## 7. Motion, Smooth Scrolling & Animated Stage Transitions

Install **`framer-motion`** (`npm install framer-motion`) and wrap the root in `<MotionConfig reducedMotion="user">`:

* **Directional Stage Transitions:** `<AnimatePresence mode="wait" custom={direction}>` sliding forward/backward with crisp spring physics (`stiffness: 320, damping: 30, mass: 0.8`).
* **Gliding Stepper Pill:** `layoutId="active-stage-pill"` on the top 4-stage stepper.
* **Tactile Feedback & Custom Scrollbars:** Subtle spring hover/tap (`whileTap={{ scale: 0.97 }}`) on buttons/cards, animated modal/drawer backdrops, staggered card entrances (`staggerChildren: 0.04`), `scroll-behavior: smooth`, and thin `6px` translucent midnight-slate scrollbars.

## 8. Verification Checklist

* [ ] `/` boots on the clean midnight-blue Launch Screen with zero fake seed data, zero gold, and zero serif fonts.
* [ ] Uploading a script loads raw text first; `Analyze Script with Co-Director` respects the Pacing Target pill and runs live `%` progress + `MM:SS` timer + Co-Director checklist.
* [ ] `Continue to Cast & Sets` opens the 2-step modal (11 Aspect Ratios + Style → Episode 1 vs. All episodes).
* [ ] Stage 2 routes image generation through **OpenRouter `POST /api/v1/images`** defaulting to **`meta/muse-image-2` ($0.01/img)**, tracks real `usage.cost`, saves images locally to `./storage/`, supports the full 4-face picker → 3-slot card flow, hover actions (`Full view`, `Download`, `Edit with Co-Director`, `Change`), and the reusable `Uploads | Generations | Liked` media picker modal.
* [ ] Stage transitions, stepper pill, modals, and scrollbars feel smooth and responsive.
* [ ] `npm run build` passes with zero TypeScript errors.