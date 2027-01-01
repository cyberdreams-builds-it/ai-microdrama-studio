# AI Microdrama Studio (MVP v1)

Local-first desktop web studio for converting chapters and novels into serialized AI microdramas (**Engine 1 v3.0 Literary-to-Microdrama**). Designed for zero-hosting local execution (`$0/mo`) on Windows / Microsoft Surface Book 3.

## Tech Stack
- **Next.js 15 (App Router, TypeScript)** + **Tailwind CSS** + **shadcn/ui** + **Lucide Icons**
- **Local SQLite (`./data/studio.db`)** via `better-sqlite3` + **Drizzle ORM**
- **Mandatory Hard Session Spend Guard (`src/lib/spend-guard.ts`)** blocking paid dispatches above your session cap (default `$5.00`)
- **Unified API Adapters (`src/lib/adapters/`)**:
  - **OpenRouter (`openrouter.ts`)**: Selectable free & flagship reasoning models with `engines/engine-1-literary-to-microdrama.md` v3.0 loaded as the Co-Director system prompt
  - **Tein (`tein.ts`)**: Primary image & video gateway (`VIP` slow-queue cost routing for Seedance 2.5 / Kling 4.5 + 11-aspect-ratio normalization matrix)
  - **Kie.ai (`kie.ts`)**: Primary **Music & SFX** engine (multi-act scores, Foley SFX, room tone) + secondary video fallback
  - **Higgsfield (`higgsfield.ts`)**: Optional promotional override
- **Local Media Vault & FFmpeg (`src/lib/media/ffmpeg.ts`)**: Immediate local SSD download (`./storage/projects/{projectId}/`), tack-sharp `CONT` last-frame `.png` extraction, Tier 2/3 editorial aspect-ratio (`4:5`, `2:3`, `5:4`, `3:2`) safe-zone center-cropping, and dialogue-ducked rough-cut MP4 export.

## Quick Start

1. **Configure API Keys (optional for initial local UI/FFmpeg dry-run testing):**
   ```powershell
   Copy-Item .env.example .env.local
   ```
   Fill in `OPENROUTER_API_KEY`, `TEIN_API_KEY`, `KIE_API_KEY`, and optionally `HIGGSFIELD_API_KEY` inside `.env.local`. *(Without live keys, the studio automatically runs in Local FFmpeg Simulation Mode while still strictly enforcing the SQLite Spend Guard and generating real local `.png`, `.mp4`, and `.wav` files in `./storage/`.)*

2. **Initialize Local SQLite Database (`./data/studio.db`):**
   ```powershell
   npm run db:init
   ```

3. **Start the Studio App:**
   ```powershell
   npm run dev
   ```
   Open `http://localhost:3000`.

---

Made by Isaac Peter.
