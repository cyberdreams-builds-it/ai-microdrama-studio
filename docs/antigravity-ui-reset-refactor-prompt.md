# Antigravity UI Reset & Refactor Prompt — AI Microdrama Studio

Refactor the existing Next.js + SQLite AI Microdrama Studio app to fix the launch flow, visual theme, and layout density. **Preserve all working backend API routes, SQLite schema, adapters (OpenRouter, Tein, Kie.ai), and FFmpeg utilities**—this is a strict frontend, routing, and seed-data reset.

---

## 1. Wipe Dummy Seed Data & Build the True Launch Screen (`/`)

1. **Remove all hardcoded seed data:** Delete any seed script or default database rows for *"Bound by Vows"*, *"Arthur Vance"*, *"Rachel"*, or *"The Watch on the Balustrade"*. The app must boot clean with zero fake projects.
2. **Make `/` a dedicated Launch Screen (matching the clean Short Drama Studio entry screen):**
   * **Background:** Deep midnight-blue starry night gradient (`#061438` at top → `#030a1e` mid → `#000000` pure black at bottom) with subtle, sparse starlight dots.
   * **Hero:** Crisp, bold geometric sans-serif title (`SHORT DRAMA` / `MICRODRAMA STUDIO`) with a cool silver-white metallic gradient (`#ffffff` → `#94a3b8`) and a clean 2-line subtitle underneath.
   * **Primary Action Card:** A centered, spacious **frosted slate-blue glass dropzone** (`Upload your script` — `PDF, DOCX, FDX, TXT, or MD · up to 10 MB`) with a subtle dashed border and glowing document icon. Dropping or selecting a file creates a new project in SQLite and routes directly to `/project/[id]`.
   * **Secondary Pills (below the dropzone):**
     * `Start without script` (creates a blank project and routes to `/project/[id]`)
     * `Open Saved Project` (only shown if projects exist in SQLite—renders a clean compact list/dropdown of existing projects with delete option).

---

## 2. Strict Visual Theme & Typography (Zero Gold, Zero Serif)

Replace the entire amber/gold directing-room palette and all serif fonts immediately. Enforce these exact design tokens globally in `globals.css` and Tailwind config:

* **Fonts:**
  * UI & Headings: `Inter` or `Plus Jakarta Sans` (clean geometric sans-serif).
  * Manuscript / Prompts / Code: `JetBrains Mono` (monospace).
  * **Strictly ZERO serif fonts anywhere in the app.**
* **Color Tokens:**
  * `--bg-base`: `#050811` (near-black midnight)
  * `--bg-surface`: `#0b1120` (deep slate-navy panels)
  * `--bg-glass`: `rgba(24, 39, 72, 0.42)` with `backdrop-filter: blur(16px)`
  * `--border-subtle`: `rgba(148, 179, 224, 0.14)`
  * `--border-active`: `rgba(147, 197, 253, 0.45)`
  * `--text-primary`: `#f1f5f9` (cool ice-white)
  * `--text-secondary`: `#94a3b8` (muted cool slate)
  * `--accent-primary`: `#e2e8f0` (crisp silver-white primary buttons with `#050811` dark text) or `#3b82f6` / `#60a5fa` (cool sapphire-blue active highlights)
  * `--status-success`: `#34d399` (subtle emerald for passed QC / spend ok)
  * **Strictly ZERO amber, yellow, or gold (`#d4a259`, `#f59e0b`, etc.) anywhere.**

---

## 3. Declutter the 4-Stage Workspace (`/project/[id]`) — Strict Progressive Disclosure

The workspace must feel spacious (at least 60–70% visual breathing room). **Show ONLY what belongs to the active stage.**

### A. Minimal Top Bar
* **Left:** `[← Home]` icon + editable `Project Title`.
* **Center:** Clean 4-stage stepper: `1 Script` → `2 Cast & Sets` → `3 Episodes` → `4 Edit`.
* **Right:** Compact `[Spend: $0.00 / $5.00]` badge + `[Settings ⚙]` button.
* **Move out of the top bar:** Aspect Ratio (`11 options`), Image Model, Video Model, Queue Tier (`VIP / Standard / Priority`), and Spend Cap MUST live inside the `[Settings ⚙]` modal/popover (with per-clip overrides only on Stage 3). Do NOT cram dropdown pills into the top bar.

### B. Quiet Left Sidebar (Narrow, Collapsible)
* Show ONLY:
  * `Full Script` (active on Stage 1)
  * `Episodes` list (appears only after episodes are generated)
* **Remove `Continuity Ledger` from the left sidebar.** Put `Continuity Ledger` behind a clean slide-over drawer button in the workspace header so it never splits or crowds the sidebar.

### C. Clean Center Workspace (Stage-Specific Only)
* **Stage 1 (`Script`):**
  * Default view is **one single, spacious manuscript canvas** (clean dark slate surface, generous padding, monospace or clean sans text) with a single centered primary button at the bottom: **`Analyze Script`**.
  * **Remove the `60:30:10` palette cards from Stage 1** (move them to Stage 2 `Cast & Sets`).
  * **Do NOT show the `Adaptation Audit` panel side-by-side by default.** Show a clean pill toggle (`Manuscript | Audit & Episode Map`) at the top of the canvas *only after* analysis has been run.
* **Stage 2 (`Cast & Sets`):**
  * Clean grid of Character Sheets, Asymmetric Location Plates (showing Left/Right Landmark tags), and the collapsible `60:30:10` Visual Palette.
* **Stage 3 (`Episodes`):**
  * Clean Clip Cards (`R2V` / `CONT` / `I2V` badge, attachment pills, per-clip model/VIP selector, Prompt Preview, Copy, Generate, QC Pass/Upscale).
* **Stage 4 (`Edit`):**
  * Rough-cut timeline, 4-frame crossfade toggle, and the **Music & SFX (Kie.ai)** generator panel with `-20 dB` dialogue ducking.

### D. Clean Right Panel (Co-Director Agent)
* **Fix the Model Selector:** Remove the hardcoded `Gemini 2.0 Flash (Free)` label. Populate the dropdown dynamically from OpenRouter (e.g., `Auto`, plus live free & paid models from `/api/openrouter/models` or a clean configurable OpenRouter model list).
* Keep the compact `Ask before generating` toggle and the `+` **Assets Drawer** trigger (`Cast | Uploads | Generations | Liked`).
* **Strict Stage Gating on Quick Actions:** Hide `Patch Insert`, `Last Frame`, and `shotlist.html` on Stage 1 and Stage 2. Only render those three buttons when the user is on **Stage 3 (`Episodes`)**.

---

## 4. Verification Checklist Before Finishing
- [ ] Opening `http://localhost:3000` lands on the clean midnight-blue starry **Launch Screen** (`/`) with zero fake *Bound by Vows* data.
- [ ] Zero gold/amber accents and zero serif fonts remain anywhere in the UI.
- [ ] Uploading a `.txt` or `.md` file creates a real SQLite project and opens a spacious, uncluttered Stage 1 (`Script`) canvas.
- [ ] Top bar has no cluttered model/ratio/VIP dropdowns (all tucked cleanly into `Settings ⚙`).
- [ ] Stage 3 tools (`Patch Insert`, `Last Frame`, `shotlist.html`) do not appear on Stage 1.
- [ ] `npm run build` passes with zero TypeScript errors.