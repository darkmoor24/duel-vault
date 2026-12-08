# Project Rules: Duel Vault PWA (v2)

## Tech Stack
- TypeScript (strict), Vite, Tailwind CSS, `vite-plugin-pwa`
- Local-first storage: IndexedDB (`idb`) + `localStorage` fast boot snapshot for `duel-panel`
- Offline OCR: `Tesseract.js` in Web Worker with 100% self-hosted assets under `public/ocr/`
- Backup: uncompressed ZIP (STORE) with `manifest.json` + binary JPEGs/audio (2-tap export)
- Tests: Vitest + `fake-indexeddb`

## Version Control & Workflow
- `main` holds tagged `v1.0.0` (do not break or rewrite `v1.0.0`).
- All v2 work lives on branch `v2` (or short-lived feature branches off `v2`) with small atomic commits (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`).
- Always follow `CAPABILITY-MAP.md` module boundaries and dependency direction (zero cycles).
- Keep diffs minimal and simple (`ponytail` + `code-simplification`): no speculative abstractions.

## Hard Engineering Boundaries
- **Always:**
  - Validate and normalize all names/aliases; reject values whose normalized form is empty.
  - Perform all async non-IDB work (canvas, `createImageBitmap`, `decodeAudioData`, ZIP unpack, `fetch`) **before** opening an IndexedDB transaction. Never `await` non-IDB promises inside an active IDB transaction.
  - Store card photos as `image/jpeg` (quality 0.75, max width 420 px) — never `image/webp` via `canvas.toBlob` (Safari fallback bug).
  - Enforce custom audio limit: `≤ 5 MB` file AND `≤ 10 s` decoded duration.
  - Use `createImageBitmap(..., { resizeWidth })` (with `<img>` fallback) — never allocate full 24 MP canvases on mobile.
  - Keep `duel-panel` decoupled from `vault-decks` and fault-tolerant if IndexedDB fails or fills quota.
  - Run tests and build before every commit once Vite/Vitest are initialized.
- **Ask first:**
  - Changing IndexedDB schema version or store keys.
  - Adding runtime dependencies or increasing initial PWA precache size.
  - Changing licensing cryptography or public key format.
- **Never:**
  - Bundle or reference Konami/third-party TCG trademarks, logos, external card APIs, or copyrighted audio (`assets/sfx.mp3` stays gitignored).
  - Fetch Tesseract worker/WASM/traineddata from external CDNs (jsDelivr).
  - Commit secrets, private Ed25519 signing keys, `node_modules/`, or `dist/`.

## Skill Orchestration & Agent Rules
- **Commits:** Only run `git commit` when the user explicitly asks to commit.
- **Context & Token Efficiency:** Apply `context-engineering` + `graphify` (query `graphify-out/graph.json` first instead of reading whole directories; read only exact files/line ranges needed).
- **Planning & Clarification:** Route by phase using `using-agent-skills` / `agent-skills`. Use `interview-me`, `idea-refine`, `spec-driven-development`, and `generative_ui` (interactive HTML mockups) before major or ambiguous changes.
- **UI, HUD & Game Feel:** Automatically load `.agents/skills/duel-vault-ui/SKILL.md`, combining `ui-ux-pro-max`, `frontend-ui-engineering`, `game-ui-design` (HUD, ignoring gamepad/4K TV), and selectively `antigravity-design-expert` (pure CSS 3D/glassmorphism, no runtime animation libs without approval), `improving-game-quality` (VFX, particles, shake, safe margins — ignore arcade `config.json`), and `game-development` (tactile interaction/gesture physics — no canvas/3D engines).
- **Execution & Performance:** Deliver in thin verifiable slices (`incremental-implementation`), keep diffs minimal (`ponytail` + `code-simplification`), and animate GPU-composited properties (`performance-optimization`).
