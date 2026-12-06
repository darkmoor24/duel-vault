# Capability Map: Duel Vault PWA (v2)

> **Estado:** Aprobado por el usuario (2026-12-05) tras `interview-me`, `spec-driven-development` Fase 0 y revisión adversarial cross-model (`doubt-driven-development`).
> **Rama de trabajo:** `v2` (preservando `v1.0.0` en `main`).
> **Stack aprobado:** Node.js LTS (`v24.14.1` verificado) + Vite + TypeScript estricto + Tailwind CSS + `vite-plugin-pwa` + IndexedDB (`idb`) + `Tesseract.js` (self-hosted) + escritor ZIP STORE + Vitest (`fake-indexeddb`).

## Decisiones Aprobadas
- **1B (Monetización):** Clave de licencia firmada offline con **Ed25519** (verificación local con clave pública embebida; módulo `licensing`).
- **2B (Descarga OCR):** Botón único **"Descargar OCR"** bajo demanda con barra de progreso; assets (`workerPath`, `corePath`, `langPath`) 100% self-hosted en el mismo origen.
- **3A (Umbral Fase 0):** **≥ 80%** de acierto en top-3 del *fuzzy match* sobre 50 cartas reales (si no se alcanza, reescribir cláusula 4 a *"OCR asistido"* o diferir OCR a `v2.1`).
- **4A (Teclado LP):** Teclado numérico propio dentro del modal rotado 180° por jugador (con opción de alternar al teclado nativo del sistema).
- **5A (Recorte v2.0.0):** En `v2.0.0` se usa `<input capture>` + recorte táctil manual en Android e iOS; cámara en vivo (`getUserMedia`), contraste invertido (salvo necesidad en Fase 0), `spa` opcional, sobrantes en desglose y modo *"Fusionar"* en importación quedan para `v2.1`.
- **Flujo Foto + OCR:** Proceso **único a la par** con una sola foto — de la misma captura se genera la miniatura JPEG (`≤ 420 px`) y el recorte de título para OCR + *fuzzy match*, desembocando en una sola pantalla de confirmación (foto + nombre editable + botones `1 | 2 | 3`).

## Módulos

| Module id | Responsabilidad | Depends on | Spec |
| :--- | :--- | :--- | :--- |
| `core-storage` | Esquema IndexedDB (`duel-vault-db`), transacciones atómicas multi-store (cero `await` no-IDB), índices `decks.nameKey` único y `cards.normalizedAliases` multiEntry, migración idempotente v1→v2, `onversionchange` + `BroadcastChannel`, caché en memoria para *fuzzy search*, respaldo ZIP STORE en 2 toques y restauración "Reemplazar todo" con backup previo | — | `SPEC-core-storage.md` |
| `licensing` | Verificación offline de claves de licencia firmadas con Ed25519 (clave pública embebida, almacenamiento local del estado activado y flujo de activación sin backend) | `core-storage` | `SPEC-licensing.md` |
| `pwa-shell` | Navegación móvil (`Duelo` / `Mazos` / `Colección`), `"orientation": "portrait"` (Android) + `history.pushState`/`popstate`, tolerancia horizontal iOS, `safe-area-inset-*`, iconos PNG `any`/`maskable` + `apple-touch-icon`, `navigator.wakeLock` en `visibilitychange` + aviso fallback, aviso iOS `display-mode: browser`, Service Worker de transición y pantalla de licencias (Apache 2.0 + no afiliación) | `core-storage`, `licensing` | `SPEC-pwa-shell.md` |
| `duel-panel` | Panel vertical cara a cara 180° desacoplado de fallos de IDB (arranque `localStorage` + persistencia IDB asíncrona tolerante a fallos), modal con teclado propio rotado 180° (y opción nativo) + íconos SVG espada/cruz, LP `[0, 999,999]`, alerta LP ≤ 2000, VFX explícitos cancelables (shake/flash/slash/daño flotante), colores de barra, sonidos synth counter/de-counter (0 ms) + audio propio ≤10 s (`AudioBuffer` en RAM, `audioSession='playback'`, `resume()` asíncrono, delay configurable), historial tipado deshacible (incl. `÷2` `Math.ceil` y Reset), moneda/dado, turnos y fases (`DP→SP→MP1→BP→MP2→EP`) con highlight activo, temporizador opcional por timestamps | `pwa-shell`, `core-storage` | `SPEC-duel-panel.md` |
| `vault-decks` | Catálogo personal (`cards`, `normalizedAliases`, fotos JPEG `≤ 420 px` en `card_media`), copias físicas (`physical_copies` con `'__BINDER__'`), mazos (`Main 40–60` validez blanda; `Extra ≤ 15`, `Side ≤ 15`, límite cross-zone duros con `enforceLimits: true`), selector rápido `1 \| 2 \| 3`, estado físico *"Ausente — actualmente en: X"*, compartir/mover vs. +N copias nuevas y *"Armar este mazo"* recalculado dentro de transacción | `core-storage`, `pwa-shell` | `SPEC-vault-decks.md` |
| `card-scanner` | Flujo único con 1 foto (`<input capture>`), downscale anti-OOM con `createImageBitmap({ resizeWidth })` (fallback `<img>`), generación simultánea de miniatura JPEG `≤ 420 px` + recorte táctil del título, OCR self-hosted (`workerPath`/`corePath`/`langPath` en `public/ocr/`) descargable bajo demanda con botón y progreso, *fuzzy match* sobre `cards` + `normalizedAliases` y pantalla de confirmación editable antes de guardar | `core-storage`, `vault-decks` | `SPEC-card-scanner.md` |

## Orden de Construcción
1. **Fase 0 — Spike en Dispositivo Real** (Android 15 + iPhone iOS 17.4+): 50 cartas reales OCR (≥80% top-3), Wake Lock, audio con silencio físico en iPhone, orientación en mesa, teclado 180°, `navigator.share` ZIP en 2 toques.
2. **Fase 1:** `core-storage` → `licensing` + `pwa-shell` (+ QA en dispositivo).
3. **Fase 2A:** `duel-panel` (+ QA en dispositivo).
4. **Fase 2B:** `vault-decks` (+ QA en dispositivo).
5. **Fase 3:** `card-scanner` (+ QA en dispositivo).
6. **Fase 4:** Higiene IP/licencias, `code-simplification` + `ponytail`, QA integral y release `v2.0.0`.
