# Plan v5 — Generalizar la app a otros TCG (Pokémon y más)

> Documento vivo. Es un plan de **mediano plazo**: no es parte de v2, v3 ni v4.
> Hoy la app es solo para Yu-Gi-Oh!; la idea de v5 es generalizarla para que
> también sirva para Pokémon u otro TCG.
>
> - Base: v2.0.0 (commit `d4b8ce50`) · Registrado: 2026-12-11
> - Estado: **visión / por definir** (nada implementado)

## Objetivo

¿Cómo hacemos que la app deje de ser solo de Yu-Gi-Oh! y pueda manejar otros
TCG (Pokémon primero) sin reescribirla desde cero cada vez?

## Idea central: el "perfil de juego"

Hoy todo asume Yu-Gi-Oh!: los tipos de carta, las zonas (Main / Extra / Side),
la regla de máximo 3 copias y mínimo 40 en Main, el sistema de LP (8000), el
marco de la carta para el escáner, la fuente de datos (YGOPRODeck). Para
generalizar, eso tiene que salir del código y pasar a ser un **perfil de
juego**: una configuración/módulo por TCG que define cómo es ese juego, y la
app trabaja contra esa abstracción.

## Áreas de trabajo

- [ ] **V5-1. Abstraer el perfil de juego**
  Hecho cuando: tipos de carta, zonas, reglas de deck (tamaños, copias) y
  sistema de vida/daño se definen en un perfil por juego, no quemados en el
  código. Yu-Gi-Oh! pasa a ser el primer perfil.
- [ ] **V5-2. Panel de duelo por juego**
  Hecho cuando: el contador se adapta al juego (LP en YGO; premios/contadores
  de daño en Pokémon, por ejemplo), con sus efectos de daño/salud por juego.
- [ ] **V5-3. Escáner por juego**
  Hecho cuando: el marco de la carta, los ROI de título/arte, la galería de
  hashes y el OCR se configuran por juego. Cada TCG tiene su forma de carta,
  su fuente de título y su catálogo.
- [ ] **V5-4. Datos por juego**
  Hecho cuando: cada juego tiene su fuente de datos y su catálogo local
  (YGOPRODeck para YGO; la API/dataset que corresponda para Pokémon), con
  nombres, tipos y códigos por juego.
- [ ] **V5-5. Colección y decks multi-juego**
  Hecho cuando: la colección y los decks se pueden separar (o filtrar) por
  juego, y las reglas de cada deck son las de su juego.
- [ ] **V5-6. Licencia**
  Hecho cuando: se define si la licencia es general o por juego.

## Supuestos y preguntas abiertas

- ¿Qué TCG primero? (Se asume Pokémon.) Cada juego nuevo es su propio perfil,
  su catálogo y su galería de hashes.
- Datos e imágenes: cada TCG tiene sus fuentes y sus condiciones de uso
  (nombres, imágenes de cartas). Hay que revisar qué se puede usar y cómo,
  juego por juego. La app sigue sin marcas de terceros en el código.
- El escáner es la parte más atada a YGO (marco, ROI, hashes, OCR). Es
  probablemente lo más caro de generalizar.
- Esto es mediano plazo: primero v3 (bugs) y v4 (OCR + generador de decks).
  v5 no bloquea nada de lo anterior.

## No se hace (por ahora)

- Nada de esto en v3 ni v4.
- No reescribir la app desde cero: se generaliza sobre lo que ya existe.

## Registro de cambios

| Fecha | Cambio |
|---|---|
| 2026-12-11 | Plan v5 creado: generalizar la app a Pokémon u otro TCG (mediano plazo). Nada implementado. |
