---
name: duel-vault-ui
description: >-
  Orchestrates UI/UX improvements for Duel Vault PWA (v2). Use whenever designing,
  refactoring, styling, auditing, or polishing any interface, modal, drawer, HUD,
  VFX, or layout in this repository (DuelPanel, PlayerStage, DuelHud, DuelSimpleModals,
  DuelPlayerModals, DuelStartModal, DuelToolsDrawer, SettingsModal, DecksView,
  DeckEditor, CollectionView, CardScannerModal, SideNavDrawer, or src/index.css).
---

# Duel Vault UI Orchestrator

Routes UI/UX tasks in Duel Vault PWA (React 18 + TypeScript + Tailwind + Vite PWA)
through the full engineering skill chain while minimizing token spend and respecting
`AGENTS.md` and `CAPABILITY-MAP.md`.

## Phase 1 — Context & Scope (Save Tokens First)

1. **Context Engineering + Graph-First (`context-engineering` + `graphify`):**
   - Query `graphify-out/graph.json` first (`& (Get-Content graphify-out\.graphify_python) -m graphify.cli query "<question>" --budget 1200`) instead of reading whole files.
   - Read only the exact files and line ranges needed.
   - Oversized-file gate: if a UI file exceeds ~25 KB, apply `code-simplification` + `ponytail` to extract focused subcomponents before adding features.
   - Refresh the graph after structural changes (`graphify`).
2. **Clarify Before Guessing (`using-agent-skills`, `interview-me`, `idea-refine`, `spec-driven-development`):**
   - Surface assumptions explicitly before non-trivial UI work.
   - If requirements are ambiguous, run `interview-me` (1 question at a time until >=95% confidence) or `idea-refine` before coding.
   - Keep `CAPABILITY-MAP.md` module boundaries intact (`duel-panel` decoupled from `vault-decks`, zero import cycles).
3. **Optional Visual Mockup (`generative_ui`):**
   - For major HUD/layout changes, optionally render a compact HTML/Tailwind preview inline before editing `src/`.

## Phase 2 — Load UI & Engineering Skills

### Core UI Combo (Always Apply)
- **`ui-ux-pro-max`** (`C:\Users\darkm\.gemini\config\skills\ui-ux-pro-max\SKILL.md`): design-system consistency, WCAG contrast, touch targets >= 44x44 px (including 180-deg rotated controls), typography, spacing. Main driver for `SettingsModal`, `DecksView`, `DeckEditor`, `CollectionView`, `CardScannerModal`. Run `scripts/search.py` with `C:\Users\darkm\AppData\Local\Programs\Python\Python312\python.exe`.
- **`frontend-ui-engineering`**: accessible semantics, responsive (`portrait` / `landscape` / short viewports), clean loading/empty/error states.
- **`game-ui-design`** (duel HUD only): tabletop glance readability, clear LP / counter / health-bar / phase hierarchy, safe zones, critical LP (<= 2000). **Ignore** gamepad and 4K TV rules.

### Selective Visual Polish
- **`antigravity-design-expert`**: ONLY for Cyber-Arena CSS 3D depth, glassmorphism, custom scrollbars, 3D coin/die, and drawer/modal transitions using **pure CSS + Tailwind**. Do NOT add GSAP/Motion/Rive/tsParticles without explicit user approval (`AGENTS.md`).

### Execution & Quality Discipline (Always Apply)
- **`incremental-implementation`**: deliver in thin, verifiable slices (fix bug -> layout -> HUD -> modals -> 3D -> verify each) rather than one giant edit.
- **`ponytail`** + **`code-simplification`**: smallest complete diff that solves the ask, zero speculative wrappers, preserve exact behavior when refactoring.
- **`performance-optimization`**: animate only GPU-composited properties (`transform`, `opacity`), avoid layout thrash or continuous `box-shadow`/`filter` animations, and keep `vite-plugin-pwa` precache lean.

### Selective Game-Feel & Tactile Interaction
- **`improving-game-quality`**: Use selectively for combat VFX, particles, impact shake, and safe viewport margins (ignore arcade `config.json` A/B/X/Y rules).
- **`game-development`**: Use selectively for tactile interaction loops and gesture physics (e.g., draggable/flickable coin/controls) — do NOT introduce canvas/3D engines (Phaser/PixiJS/Three.js).

## Phase 3 — Project Guardrails

- 0 emojis in `src/**/*.tsx`; use SVGs from `src/shell/Icons.tsx`.
- 0 third-party TCG/Konami trademarks or external CDNs.
- Keep `duel-panel` decoupled from `vault-decks` and fault-tolerant to IndexedDB failures.
- Preserve `orientation: 'any'` responsiveness and `safe-area-inset-*` padding.

## Phase 4 — Verify (Code + Live Visual)

1. `npm run typecheck`, `npm run test`, `npm run build` must all exit `0`.
2. Verify live rendering on `npm run preview` via `/browser` in both **mobile portrait** and **mobile landscape** viewports.
