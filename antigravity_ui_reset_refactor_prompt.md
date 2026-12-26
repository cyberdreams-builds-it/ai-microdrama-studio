# Antigravity UI Reset & Refactor Prompt — AI Microdrama Studio

Refactor the existing Next.js + SQLite AI Microdrama Studio app to fix the launch flow, visual theme, layout density, and motion feel. **Preserve all working backend API routes, SQLite schema, adapters (OpenRouter, Tein, Kie.ai), and FFmpeg utilities**—this is a strict frontend, routing, motion, and seed-data reset.

## 1. Wipe Dummy Seed Data & Build the True Launch Screen (`/`)

1. **Remove all hardcoded seed data:** Delete any seed script or default database rows for *"Bound by Vows"*, *"Arthur Vance"*, *"Rachel"*, or *"The Watch on the Balustrade"*. The app must boot clean with zero fake projects.

2. **Make `/` a dedicated Launch Screen (matching the clean Short Drama Studio entry screen):**

   * **Background:** Deep midnight-blue starry night gradient (`#061438` at top → `#030a1e` mid → `#000000` pure black at bottom) with subtle, sparse starlight dots.

   * **Hero:** Crisp, bold geometric sans-serif title (`AI MICRODRAMA STUDIO`) with a cool silver-white metallic gradient (`#ffffff` → `#94a3b8`) and a clean 1–2 line subtitle underneath.

   * **Primary Action Card:** A centered, spacious **frosted slate-blue glass dropzone** (`Upload your script or novel` — `PDF, DOCX, FDX, TXT, or MD · up to 10 MB`) with a subtle dashed border and glowing document icon. Dropping or selecting a file creates a new project in SQLite and routes directly to `/project/[id]`.

   * **Secondary Pills (below the dropzone):**

     * `Start without script` (creates a blank project and routes to `/project/[id]`)

     * `Browse recent projects` (only shown if projects exist in SQLite—opens a clean glass modal/list of existing projects with delete option).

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

  * `--status-success`: `#34d399` (subtle emerald for primary CTA glow, passed QC, and spend ok)

  * **Strictly ZERO amber, yellow, or gold (`#d4a259`, `#f59e0b`, etc.) anywhere.**

## 3. Declutter the 4-Stage Workspace (`/project/[id]`) — Strict Progressive Disclosure

The workspace must feel spacious (at least 60–70% visual breathing room). **Show ONLY what belongs to the active stage.**

### A. Minimal Top Bar

* **Left:** `[← Home]` icon + editable `Project Title`.

* **Center:** Clean 4-stage stepper: `1 Script` → `2 Cast & Sets` → `3 Episodes` → `4 Edit`.

* **Right:** Compact `[Wallet / Spend: $0.00 / $5.00]` badge + `[Settings ⚙]` button.

* **Move out of the top bar:** Aspect Ratio (`11 options`), Image Model, Video Model, Queue Tier (`VIP / Standard / Priority`), and Spend Cap MUST live inside the `[Settings ⚙]` modal/popover (with per-clip overrides only on Stage 3). Do NOT cram dropdown pills into the top bar.

### B. Quiet Left Sidebar (Narrow, Collapsible)

* Show ONLY:

  * `Full Manuscript` / `Chapters` (active on Stage 1)

  * `Episodes` list (appears only after episodes are generated)

* **Remove `Continuity Ledger` from the main sidebar body.** Put `Continuity` as a sleek collapsed drawer trigger pinned to the bottom of the left sidebar so it never splits or crowds the column.

### C. Clean Center Workspace (Stage-Specific Only)

* **Stage 1 (`Script`):**

  * Default view is **one single, spacious manuscript canvas** (clean dark slate surface, generous padding, clean sans/mono text) with a single centered primary button at the bottom: **`Analyze Script with Co-Director →`**.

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

## 4. Motion, Smooth Scrolling & Animated Stage Transitions

Install **`framer-motion`** (`npm install framer-motion`) and make the entire app feel fluid, tactile, and cinema-grade without ever feeling sluggish:

1. **Directional Stage-to-Stage Transitions:**
   * Wrap the active Stage view (`1 Script → 2 Cast & Sets → 3 Episodes → 4 Edit`) in `<AnimatePresence mode="wait" custom={direction}>`.
   * Track navigation direction (`next` vs. `prev`): moving forward slides the outgoing stage gently left with a subtle fade + scale (`x: -24, opacity: 0, scale: 0.99`) while the incoming stage glides in from the right (`x: 24 → 0, opacity: 0 → 1, scale: 0.99 → 1`) using a crisp spring (`stiffness: 320, damping: 30, mass: 0.8`). Moving backward reverses the slide direction.
2. **Fluid Stepper Pill (`layoutId`):**
   * Use Framer Motion's `layoutId="active-stage-pill"` on the top 4-stage stepper so the glowing glass highlight and bottom sapphire indicator dot smoothly glide between `Script`, `Cast & Sets`, `Episodes`, and `Edit` when clicked.
3. **Tactile Clicks & Hover Micro-Interactions:**
   * Apply subtle spring press feedback (`whileHover={{ y: -1 }}`, `whileTap={{ scale: 0.97 }}`) to all primary buttons, dropzone cards, and clip cards.
   * On the Launch Screen dropzone, animate a soft sapphire border glow and gentle icon lift when dragging a file over it.
4. **Silky Scrolling & Custom Scrollbars:**
   * Enable `scroll-behavior: smooth` globally and style all scrollable panels (manuscript canvas, left sidebar, Co-Director chat, clip lists) with ultra-thin, translucent midnight-slate scrollbars (`6px` wide, `rgba(148, 179, 224, 0.18)` thumb that brightens on hover) so there are zero harsh Windows default scrollbars.
5. **Glass Modals, Drawers & Staggered Lists:**
   * Animate the `Settings ⚙` modal, `+ Assets Drawer`, and `Continuity` slide-over with smooth spring slide/fade + backdrop blur.
   * Stagger card grids (Cast Sheets on Stage 2, Clip Cards on Stage 3) lightly (`staggerChildren: 0.04`) so stages feel alive as they enter.
   * Respect `prefers-reduced-motion` via `<MotionConfig reducedMotion="user">` at the app root.

## 5. Verification Checklist Before Finishing

* [ ] Opening `http://localhost:3000` lands on the clean midnight-blue starry **Launch Screen** (`/`) with zero fake *Bound by Vows* data.

* [ ] Zero gold/amber accents and zero serif fonts remain anywhere in the UI.

* [ ] Uploading a `.txt` or `.md` file creates a real SQLite project and opens a spacious, uncluttered Stage 1 (`Script`) canvas.

* [ ] Top bar has no cluttered model/ratio/VIP dropdowns (all tucked cleanly into `Settings ⚙`).

* [ ] Stage 3 tools (`Patch Insert`, `Last Frame`, `shotlist.html`) do not appear on Stage 1.

* [ ] Switching between `Script → Cast & Sets → Episodes → Edit` plays a smooth directional spring transition with a gliding `layoutId` stepper pill.

* [ ] All scrollable panels use custom thin dark-glass scrollbars and buttons have crisp tactile press feedback.

* [ ] `npm run build` passes with zero TypeScript errors.