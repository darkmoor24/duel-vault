# Duel Vault · PWA Offline-First (v2)

Aplicación web progresiva (PWA) 100% local-first compatible con **Android 15** e **iOS 17.4+**, sin servidores ni costos recurrentes, que combina un **Panel de Duelo** cara a cara con un **Gestor Físico de Colección y Mazos TCG**.

---

## Módulos Integrados

### 1. Panel de Duelo (`Duelo`)
- **Pantalla dividida vertical 180°** para jugar cara a cara en mesa.
- **Turnos y fases (`DP → SP → MP1 → BP → MP2 → EP`)** con resaltado visual del jugador en turno y temporizador opcional sin deriva.
- **Entrada de LP ergonómica:** teclado numérico propio rotado por jugador (con switch rápido al teclado nativo), botón `÷2` con redondeo oficial (`Math.ceil`), botones con íconos SVG (espada/cruz), barras personalizables (12 colores + rueda) y efectos visuales de combate cancelables.
- **Audio iOS/Android seguro:** pack de sonidos sintetizados counter/de-counter (0 ms) y soporte para subir tu propio audio de daño (≤ 5 MB, ≤ 10 s) con control de delay (1.5 s por defecto).
- **Herramientas de mesa:** historial deshacible (incluyendo `÷2` y reinicio), moneda y dado D6.

### 2. Gestor Físico de Colección y Mazos (`Mazos` & `Colección`)
- **Rastreo físico ("Ausente en deck"):** separa tu *decklist* ideal de las copias físicas que posees, mostrando en qué mazo o carpeta está cada copia (*"Ausente — actualmente en: \<Mazo\>"*).
- **Flujo rápido `1 | 2 | 3` y armado atómico:** mueve copias disponibles o suma nuevas copias a tu colección, y usa **"Armar mazo"** con vista previa transaccional.
- **Reglas configurables:** Main (40–60 indicador de validez), Extra (≤ 15), Side (≤ 15) y máximo de copias combinadas, con interruptor a modo **Casual**.
- **Escáner offline con 1 foto + OCR:** de una sola fotografía genera la miniatura JPEG (`≤ 420 px`) y lee el título con `Tesseract.js` 100% self-hosted (descarga bajo demanda ~7 MB) + búsqueda difusa con alias bilingües (ES/EN).

### 3. Respaldo, Offline y Licencias (`⚙ Ajustes`)
- Exportación/importación en archivo **ZIP STORE** (flujo en 2 toques compatible con `navigator.share` en móvil) con respaldo automático previo al restaurar.
- Verificación de licencias offline **Ed25519** (`DV1...`).

---

## Desarrollo y Pruebas (Local)

Requiere Node.js 20+ (probado en `v24.14.1`):

```powershell
npm install
npm run typecheck   # Verificación estricta de TypeScript
npm test            # Pruebas unitarias con Vitest + fake-indexeddb
npm run build       # Genera dist/ lista para desplegar en HTTPS
```

### Despliegue Rápido en HTTPS (Netlify Drop / GitHub Pages)
Para que Android e iOS habiliten Service Worker, cámara, Wake Lock y Share API se requiere **HTTPS**:
1. Ejecuta `npm run build` (genera `dist/`).
2. Sube la carpeta `dist/` a [app.netlify.com/drop](https://app.netlify.com/drop) o GitHub Pages.

### Generación de Llaves Ed25519 para Licencias
Antes de distribuir comercialmente, genera tu propio par de llaves (se guarda en `keys/`, ignorado por Git):
```powershell
node scripts/gen-license-keys.mjs
```
Copia la clave pública resultante en `src/core/licensing.ts` (`DEFAULT_LICENSE_PUBLIC_KEY_SPKI`) y emite claves individuales con:
```powershell
node scripts/sign-license.mjs "Nombre del comprador"
```

---

## Aviso Legal y Licencias Open Source
Duel Vault es una herramienta genérica independiente para juegos de cartas coleccionables y **no está afiliada, patrocinada ni respaldada por ningún editor oficial**. No distribuye imágenes, textos ni audio con derechos de autor de terceros; las fotos de cartas y audios personalizados pertenecen exclusivamente al usuario.

- OCR local impulsado por **Tesseract.js** y **tessdata** (Licencia Apache 2.0).
- UI y utilidades con **React**, **Vite**, **Tailwind CSS** e **idb** (Licencia MIT).
