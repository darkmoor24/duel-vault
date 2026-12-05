# Statement of Intent: Duel Vault PWA (v2)

- **Fecha de confirmación:** 2026-12-05
- **Estado:** Confirmado explícitamente por el usuario (`interview-me`)

## Intención Confirmada

- **Resultado:** Una PWA móvil unificada, instalable y offline-first compatible con **Android e iOS** con dos módulos independientes bajo la misma app:
  1. **Gestor de Colección y Mazos Físicos:** alta con foto propia + OCR local del nombre (editable + *fuzzy match*), selector rápido `1 | 2 | 3`, zonas Main/Extra/Side con toggle de reglas/casual, y rastreo físico *"Ausente — actualmente en: X"* con opción de mover copias entre mazos o registrar copias nuevas en la colección.
  2. **Panel de Duelo mejorado** (evolución de v1): vertical cara a cara 180°, colores de barra personalizables, botones espada/cruz, VFX de combate, pack de sonidos sintetizados counter/de-counter + subida de audio personalizado con delay configurable, deshacer/historial LP + `÷2`, moneda/dado, contador de turnos con fases `DP → SP → MP1 → BP → MP2 → EP` + *highlight* al jugador en turno estilo Master Duel, y temporizador opcional.
- **Usuario:** El creador y sus amigos en mesa primero, y después jugadores locales/comunidad de TCG (Android e iOS) dispuestos a pagar $50–$100 MXN (pago único).
- **Por qué ahora:** Ya existe un panel de duelo funcional en v1 que gustó; unificarlo con el rastreo físico de *staples* compartidas y herramientas de mesa lo convierte en un producto útil y vendible con $0 en costos fijos.
- **Éxito:** Fotografiar una carta, que el OCR prellene el nombre, asignar `1–3` copias a un mazo, saber al instante en qué otro mazo está físicamente esa copia, mover copias rápido al armar otro deck y llevar un duelo completo (turnos/fases con *highlight*, temporizador opcional, LP/historial/`÷2`, moneda/dado, VFX y sonidos) 100% offline en Android e iOS.
- **Restricciones:** **100% local-first en el dispositivo** ($0 de servidor, sin backend ni cuentas, respaldo exportar/importar JSON), **compatible con Android (Chrome) e iOS (Safari PWA)** y **100% libre de activos con copyright** (diseño, íconos y sonidos generados propios; fotos y audios personalizados aportados por cada usuario).
- **Fuera de alcance (v1 de este producto / v2 del repo):** Selector/vínculo de mazos dentro del Panel de Duelo, backend/cuentas/sincronización en la nube, integración o distribución de nombres/imágenes oficiales desde YGOPRODeck/Konami, pasarela de pago integrada, precios de mercado y duelos en red.
