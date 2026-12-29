# Plan de trabajo — Bugs y mejoras (Duel Vault v2)

> Documento vivo. Implementado en rama v3; cada ítem verificado con tsc/tests/build (prueba en dispositivo pendiente).
> Base: **v2.0.0** (commit `d4b8ce50`) · Registrado: 2026-12-11 · **17 implementados en v3**

## Objetivo

¿Cómo hacemos que la app se sienta clara y sin fricción, con un solo componente
por cada cosa compartida, sin cambiar lo que ya funciona?

## Fase A — Claridad de UI (textos y layout)

- [x] **3. Editar carta: modal muy abajo, Eliminar pegado al bottom** — `vault/`
  Hecho cuando: el modal queda bien posicionado y hay margen/padding visible
  entre el botón Eliminar y el borde inferior.
- [x] **8. Registrar carta manual: mismo padding/margin que el 3** — `vault/`
  Hecho cuando: el mismo arreglo del ítem 3, en este modal. (Depende del 3.)
- [x] **5. "Carpeta" es "Colección"** — `vault/` + `scanner/` (toda la UI)
  Hecho cuando: ningún texto visible dice "Carpeta". Solo cambia el texto,
  no la lógica. (Hacer antes o junto con el 4.)
- [x] **4. "+1 carpeta" / "-1 carpeta" → "Agregar" / "Quitar"** — `vault/`
  Hecho cuando: los botones dicen Agregar y Quitar; no queda ningún
  "+1 carpeta" / "-1 carpeta" en la UI.

## Fase B — Componentes compartidos (paradigma modular)

- [x] **10. Lo compartido es un solo componente** — todo `src/`
  Hecho cuando: cantidad y sección a mandar (y lo demás compartido) son un
  solo componente reutilizable, sin copias en varios sitios.
- [x] **9. Registrar manual: copias = mismo componente del escaneo** — `vault/` + `scanner/`
  Hecho cuando: el selector (1, 2, 3 y Personalizado) es el mismo componente
  en Registrar manual y en el registro por escaneo. (Depende del 10.)
- [x] **13. Control único para Escanear y Agregar manual** — `scanner/` + `vault/`
  Hecho cuando: un solo componente invocable desde Colección o desde Mazos,
  sin controles duplicados. Desde Colección no muestra sección; desde Mazos
  sí, con la zona por defecto del ítem 7. (Depende del 10 y del 7.)

## Fase C — Colección y decks

- [x] **6. Mover desde Editar carta: indicar cantidad al deck (máx 3)** — `vault/`
  Hecho cuando: al mover se muestra cuántas copias van al deck y no permite
  mandar más de 3.
- [x] **12. "Agregar a {deck}": sin opción de agregar a la colección** — `vault/`
  Hecho cuando: el modal no muestra esa opción; al agregar desde Mazos, la
  carta se crea en la colección automáticamente si no estaba.
- [x] **14. Búsqueda por código: dropdown tipo select con input para filtrar** — `scanner/`
  Hecho cuando: al escribir en el input se filtran los códigos coincidentes
  en el dropdown y se puede elegir uno. (Hoy es un input con sugerencias
  en vivo y botón Buscar; validar ese flujo y ajustarlo a este patrón.)
- [x] **15. Un deck no es "listo para jugar" sin mínimo 40 en Main Deck** — `vault/` + `core/`
  Hecho cuando: un deck con menos de 40 cartas en Main no se puede marcar
  como listo para jugar. El Extra y el Side son opcionales: no hace falta
  un mínimo en ellos para que el deck esté listo.
- [x] **17. Distintos layouts para ver la colección y los decks** — `vault/`
  Hecho cuando: la colección se puede ver en distintos layouts (en lista, en
  cuadros flex/grid, o por imagen de la carta) y los decks se ven como una
  cuadrícula de cajas de deck seleccionables, estilo la pantalla de selección
  de Master Duel (imagen de referencia).

## Fase D — Tipo de carta y zonas

- [x] **7. Identificar el tipo y la zona por defecto (Main / Extra / Side)** — `scanner/` + `vault/` + `core/`
  Hecho cuando: se detecta el tipo (Monstruo / Spell / Trap / Link / Synchro…),
  la zona por defecto es Main o Extra según el tipo, y existe la opción
  Side Deck (hoy no existe). (Primero validar el supuesto de abajo.)

## Fase E — Duelista (audio y efectos)

- [x] **1. Slider de retraso (ms) solo con audio personalizado** — `duel/`
  Hecho cuando: sin audio personalizado el slider no aparece (o está
  deshabilitado); con audio personalizado, aparece y funciona.
- [x] **2. Galería de efectos de daño/salud en el panel de duelista** — `duel/`
  Hecho cuando: los efectos de daño/salud (los VFX de cambio de LP) se pueden
  elegir/usar desde el panel de duelista. (Hay trabajo previo en
  `CombatVfxOverlay.tsx`.)

## Fase F — Licencia

- [x] **11. Pruebas de licencia offline y generación de keys** — `core/licensing.ts`
  Hecho cuando: hay un flujo probado para generar y validar keys. Definir
  antes si hace falta un panel de admin y qué gestiona. (La licencia Ed25519
  ya existe; falta el flujo de pruebas y el de generación.)

## Fase G — Escáner (efectos al capturar)

- [x] **16. Al capturar la foto se aplican los efectos, sin importar el camino** — `scanner/`
  Hecho cuando: al capturar la foto — ya sea desde el botón, por OCR+hash o
  por coincidencia OCR — se dispara el flash y desaparecen el recuadro de
  enfoque, el slider de tamaño de marco y el botón Centrar. El Top 3 de
  sugerencias desaparece solo si no hubo coincidencias durante el escaneo;
  si hubo coincidencias, el Top 3 sigue visible para elegir una.
  (Hoy el auto-confirmar por título+imagen ya oculta marco/slider/Centrar
  y Top 3; falta que los tres caminos de captura se comporten igual.)

## Supuestos a validar (antes de implementar)

- **7:** la app ya lee el tipo si el índice lo trae (`type`/`card_type`) y
  `ml/build_art_hashes.py` lo pasa del catálogo al índice
  (`ml/merge_es_names.py` preserva el campo). El catálogo actual no trae
  tipo, pero ya existe `ml/enrich_catalog_type.py`: lo añade cruzando el
  catálogo con el `cardinfo.json` local por `card_id`, sin descargar nada.
  Falta solo el paso local de Sergio: correr el enrich + regenerar el
  índice (`build_art_hashes.py` imprime la cobertura "Entradas con type:
  X/Y"). Hasta entonces, sin tipo en el índice la zona por defecto es Main.
- **11:** decidido: **sin panel de admin en la PWA** (la llave privada nunca
  viaja con la app). La administración es tooling local
  (`scripts/gen-license-keys.mjs` + `scripts/sign-license.mjs`); ver
  `docs/licencia-offline.md`.

## No se hace (por ahora)

- Cambiar la lógica del pipeline del escáner (umbrales, ROIs, fórmulas).
- Añadir features fuera de estos 17 ítems.
- Migrar el OCR a v5 o cambiar el modelo.
- Tocar el dataset local (+13k imágenes) ni los assets de `public/ml/`.

## Verificación

Por ítem: `npx tsc --noEmit`, `npm run test` y `npm run build` en verde,
más el check manual de su criterio de "Hecho cuando". Checkpoint al cerrar
cada fase antes de seguir con la siguiente.

---

## Futura v4

> No es parte de los 17 ítems de v2 ni se cuenta en los pendientes. Es el
> trabajo a futuro: mejorar el modelo OCR y un generador de decks.

### Mejora del modelo OCR (reentrenamiento y aprendizaje)

Dos niveles: (A) una matriz de aprendizaje offline en la PWA, y (B)
reentrenar el modelo neuronal con datos reales. El (A) es barato y se puede
hacer primero; el (B) es un proyecto aparte.

#### Nivel A — Matriz de aprendizaje (offline, en la PWA)

- [ ] **V4-A1. Guardar el par (texto OCR, carta aceptada) al confirmar**
  Hecho cuando: cada vez que se acepta una carta, se guarda en IndexedDB el
  texto crudo que leyó el OCR junto con la carta correcta.
- [ ] **V4-A2. Consultar la matriz antes/después del fuzzy**
  Hecho cuando: si el texto OCR (o su forma normalizada) ya fue aceptado
  antes como una carta, esa carta se usa (o se impulsa) en la coincidencia.
  El sistema mejora con cada carta aceptada, sin reentrenar nada.
- [ ] **V4-A3. Guardar el recorte del título validado (para entrenar después)**
  Hecho cuando: junto con el par, se guarda el recorte del título (la imagen)
  que se validó, para usarlo como muestra de entrenamiento real en el Nivel B.

#### Nivel B — Reentrenar el modelo (fine-tuning, fuera de la PWA)

- [ ] **V4-B1. Generar los pares (título, nombre) desde el dataset de Hugging Face**
  Dataset: `akumoth/ygo_card_img` (25.2k filas: `img` + `name` + `card_type` + `id`).
  Hecho cuando: de cada imagen completa se recorta la zona del título (mismo
  ROI del escáner) y se empareja con su `name`; se filtran imágenes muy chicas
  y nombres con caracteres fuera del diccionario latino (187 clases).
- [ ] **V4-B2. Afinar el modelo desde los pesos preentrenados**
  Hecho cuando: se entrena `latin_PP-OCRv3_rec` (fine-tuning, no desde cero)
  con los pares del B1 en la GTX 1660 6 GB (batch 32–64). El diccionario se
  mantiene en 187 clases para que el modelo sea reemplazo directo del worker.
- [ ] **V4-B3. Aumento de datos (renders limpios → fotos reales)**
  Hecho cuando: el entrenamiento incluye aumento (glare, desenfoque,
  perspectiva, brillo) y/o se mezclan recortes de fotos reales validadas
  (Nivel A3), para que el modelo generalice a fotos y no solo a renders.
  Si hacen falta otros filtros de tratamiento de imagen para mejorar la
  detección (escala de grises, contraste, ecualización, etc., como se usa al
  entrenar modelos), se aplican — en especial para las cartas foil, donde el
  brillo del foil es lo que más confunde la lectura del título.
- [ ] **V4-B4. Evaluar contra el modelo base**
  Hecho cuando: hay un set de validación apartado (títulos no vistos) y se
  mide precisión / CER del modelo afinado vs el base, en renders y en fotos
  reales.
- [ ] **V4-B5. Exportar a ONNX y publicar el modelo actualizado**
  Hecho cuando: el modelo afinado se exporta a ONNX (`paddle2onnx`), se
  verifica que la entrada/salida coincidan con lo que espera el worker
  (187 clases), se reemplaza `latin_PP-OCRv3_rec.onnx` en `public/ml/` y se
  sube la versión de caché ML (`duel-vault-ml-v2` → v3). (El export con
  `paddle2onnx` ya dio errores de DLL en Windows; vigilar ese paso.)
- [ ] **V4-B6. Backend ligero (opcional, solo si hace falta sincronizar)**
  Hecho cuando (si se decide): un servicio ligero junta las muestras
  validadas, corre el reentrenamiento periódicamente y distribuye el modelo
  actualizado. Para un solo usuario, entrenar en su propia máquina alcanza;
  el backend solo añade valor para sincronizar entre dispositivos/usuarios
  o automatizar el ciclo.

#### Supuestos y límites (OCR)

- El dataset de Hugging Face trae nombres solo en inglés. Afinar con títulos
  en inglés mejora el dominio visual (fuente, fondo, foil) y eso se transfiere
  a cartas en español, pero el modelo no aprende palabras en español. Para
  eso hacen falta títulos en español (fotos reales o renders en español).
- El entrenamiento no se puede hacer en la PWA (`onnxruntime-web` solo hace
  inferencia). El Nivel A sí vive en la PWA; el Nivel B se hace fuera.
- Hacen falta suficientes muestras validadas (cientos) antes de que el
  reentrenamiento valga la pena. El Nivel A es el que genera esas muestras.
- El `card_type` del dataset (Monster/Spell/Trap/…) es un dato extra útil
  para el ítem 7 (identificar el tipo de carta).

### Generador de decks

- [x] **V4-C1. Generador/constructor de decks tipo Master Duel**
  Implementado el 2026-12-28 en la copia local, pendiente de prueba en
  celular y de push/deploy con aprobación en vivo. Incluye catálogo local
  generado con `ml/build_card_catalog.py` (`public/ml/card_catalog.json`,
  carga perezosa y caché runtime, sin precache), búsqueda por nombre
  ES/EN/código/passcode, filtros por tipo/atributo/nivel-rango-enlace/
  ATK/DEF/arquetipo, vista visual por zonas, ubicación física exacta y
  acciones explícitas para traer desde colección, mover desde otro mazo
  avisando que quedará faltante, dejar solo en lista o registrar copias.
  Ilustraciones en línea opcionales con ajuste visible: foto propia
  primero, ilustración solo si se activa y hay internet, caché solo de
  cartas vistas o en mazos y ficha offline como respaldo.
  Catálogo generado en esta fase: 14,764 cartas, 14,223 con nombre en
  español, 6,398,270 bytes (1,397,899 gzip aprox.).

## Resumen por área

| Área | Ítems |
|---|---|
| `duel/` | 1, 2 |
| `vault/` | 3, 4, 5, 6, 8, 9, 12, 15, 17 |
| `scanner/` + `vault/` + `core/` | 7, 13, 14 |
| `scanner/` | 16 |
| Todo `src/` (modular) | 10 |
| `core/licensing.ts` | 11 |

## Registro de cambios

| Fecha | Cambio |
|---|---|
| 2026-12-11 | Creado con 13 ítems. Nada implementado. |
| 2026-12-11 | Ítem 14: búsqueda por código (dropdown select con filtro). |
| 2026-12-11 | Refinado con idea-refine + context-engineering + resto de skills: agrupado en fases por dependencia, cada ítem con su criterio de "Hecho cuando", supuestos a validar y lista de "No se hace". Sin quitar contenido. |
| 2026-12-11 | Ítem 15: un deck no es "listo para jugar" sin mínimo 40 en Main Deck (Extra y Side opcionales). |
| 2026-12-11 | Ítem 16: al capturar la foto (botón, OCR+hash o coincidencia OCR) se aplican los efectos (flash, ocultar marco/slider/Centrar y Top 3 solo si no hay coincidencias). |
| 2026-12-11 | Sección "Futura v4 — Mejora del modelo OCR": matriz de aprendizaje offline (A1–A3) y reentrenamiento con el dataset `akumoth/ygo_card_img` (B1–B6), con sus supuestos y límites. No se cuenta en los 16 pendientes de v2. |
| 2026-12-11 | Ítem 2 aclarado: los VFX son de daño/salud. Ítem 17: layouts para ver la colección (lista, flex/grid, por imagen) y los decks como cuadrícula de cajas estilo Master Duel. V4-C1: generador/constructor de decks tipo Master Duel / Master Duel Pro (open source, como referencia). La sección v4 ahora agrupa OCR y generador de decks. |
| 2026-12-11 | Los planes quedaron en el repo (docs/). V4-B3: si hacen falta filtros de tratamiento de imagen (escala de grises, contraste, etc.) para mejorar la detección, sobre todo en foil, se aplican al entrenar. |
| 2026-12-11 | Implementación v3 de los 17 ítems en rama v3 (versión 3.0.0): verificada con tsc, tests y build; prueba en dispositivo pendiente. Dudas discutidas entre 3 agentes (simplicidad, UX, riesgos). |
| 2026-12-28 | Bloque aprobado por Sergio implementado en copia local: máximo 3 por zona también en casual y rastreo físico limitado a la necesidad total del mazo; inicio de duelo con 2d6 por jugador en vez de moneda; V4-C1 creador con catálogo e ilustraciones en línea opcionales; diagnóstico del escáner colapsado sin borrar Hamming/glare/OCR; persistencia completa del duelo en curso con localStorage + IndexedDB, relojes restaurados pausados y botón para reanudar. Sin push/deploy hasta aprobación en vivo; falta prueba en celular. |
