---
name: duel-vault-ui
description: >-
  Orchestrates UI/UX improvements for Duel Vault PWA (v2). Use whenever designing,
  refactoring, styling, auditing, or polishing any interface, modal, drawer, HUD,
  VFX, or layout in this repository (DuelPanel, SettingsModal, DecksView, DeckEditor,
  CollectionView, CardScannerModal, SideNavDrawer, or src/index.css).
---

# Duel Vault UI Orchestrator

Routes UI tasks (React 18 + TypeScript + Tailwind + Vite PWA) to the right installed skills while saving tokens and respecting `AGENTS.md`.

## Step 1 - Save tokens before reading code

1. If `graphify-out/graph.json` exists, query it first (interpreter in `graphify-out/.graphify_python`, else `C:\Users\darkm\AppData\Local\Programs\Python\Python312\python.exe`): `graphify query "<question>"` / `graphify explain "<node>"`. Read only the files/line ranges it points to.
2. Oversized-file gate: avoid piling features into UI files above ~25 KB. Activate `code-simplification` + `ponytail` and extract focused subcomponents first (see `src/duel/`).
3. After structural changes, refresh the graph: `graphify update .`.

## Step 2 - Load skills before editing UI

**Always (core combo)**
- `ui-ux-pro-max` (`C:\Users\darkm\.gemini\config\skills\ui-ux-pro-max\SKILL.md`): design-system consistency, WCAG contrast, touch targets >= 44x44 px (also on 180-degree rotated controls), typography, spacing. Main driver for SettingsModal, DecksView, DeckEditor, CollectionView, CardScannerModal. Its `scripts/search.py` must be run with `C:\Users\darkm\AppData\Local\Programs\Python\Python312\python.exe` (plain `python` is the WindowsApps stub).
- `frontend-ui-engineering`: real accessibility, responsive (portrait/landscape/short viewports), loading/empty/error states.
- `game-ui-design` (duel HUD only): tabletop glance readability, LP/phase/counter/health-bar separation, safe zones, critical LP (<= 2000). Ignore gamepad and 4K TV rules.

**Selective**
- `antigravity-design-expert`: only for Cyber-Arena CSS 3D depth, glassmorphism, coin/drawer/modal transitions. Pure CSS + Tailwind. Do NOT add GSAP/Motion/Rive/tsParticles without explicit user approval (AGENTS.md: ask before runtime deps / precache growth).

**Refactor pair:** `code-simplification` + `ponytail` - minimal diffs, no speculative abstractions.

**Never activate here:** `improving-game-quality`, `game-development`.

## Step 3 - Guardrails

- 0 emojis in `src/**/*.tsx`; use SVGs from `src/shell/Icons.tsx`.
- No third-party TCG/Konami trademarks or external CDNs.
- `duel-panel` stays decoupled from `vault-decks` and tolerant to IndexedDB failures.
- Keep `orientation: 'any'` behavior and safe-area insets.

## Step 4 - Verify

1. `npm run typecheck`, `npm run test`, `npm run build` must exit 0.
2. Check real rendering with `npm run preview` + `/browser` in mobile portrait and landscape.
