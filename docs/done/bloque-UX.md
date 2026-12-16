# Cerrados de UX — interfaz de Dev (spec `docs/specs/UX.md`)

## Movidos desde `PLAN.md` el 2026-12-16 (poda)

- [x] **UX.1 — Un solo reparto de espacio en Dev.** (revisión UX de Carlos, 12-15, GO; `docs/specs/UX.md` § 01)
  Inspector y Browser son dos `ResizableAside` con anchos guardados por separado (`OrcaRightInspector.tsx:521`,
  `App.tsx:3081`, `ResizableAside.tsx:28`): a 1024 se pierde el menú, el aviso de versión tapa la URL y un destino
  caído muestra el 502 en texto plano del proxy (`src/preview/proxy.ts:159`). Una fuente de anchos en el contenedor,
  selector de herramientas solo con iconos (Browser, Terminal, Archivos) que conserva el estado de cada una, reparto
  por breakpoints del spec, aviso de versión en la barra de estado (con USO.108) y superficie "Unavailable" con Retry/
  Start (USO.106). Gate del spec: 1440/1280/1024/979/780/779, arrastre sobre iframe sin recargarlo, 125 % de zoom.
  - [x] **UX.1c — Destino caído: "Unavailable" con Retry/Start.** Cabecera `x-orchestos-preview-unavailable` en el 502
    del proxy; Start vuelve a la URL pedida. Gate `ux1c-unavailable` 4/4 (`docs/done/evidence/UX.1c/`).
    Texto visible: "Unavailable", "Retry", "Start" (contrato de `UX.md` § 01; un ícono solo no dice que el destino cayó).
  - [x] **UX.1a — Geometría única.** `layout/dev-geometry.ts` (`computeDevLayout`, una clave `orchestos-dev-widths`
    que migra las tres viejas); separador 8/32 px, Escape, doble clic, ARIA. Gate `ux1a-geometry` 10/10: 1440→779 al
    píxel, arrastre sobre el iframe sin recarga, 125 %; `vis6-layout`, `shell-look` siguen verdes (`docs/done/evidence/UX.1a/`).
    Texto visible: "Back", "Forward" en el menú ··· bajo 280 px (un menú lleva rótulo; los íconos ya están en la barra).
  - [x] **UX.1b — Selector solo con iconos.** `dev/DevToolTabs.tsx`: Browser, Terminal, Archivos en la columna derecha,
    tablist con flechas/Inicio/Fin, selección por proyecto; sin pestaña Browser en el hilo. Cambiar de herramienta no
    desmonta iframe ni terminal. Gates `ux1b-tools` 15/15 (rojo forzando remontaje) + 10 flujos vecinos verdes
    (`docs/done/evidence/UX.1b/`). Sin texto visible nuevo (nombres en aria-label y tooltip).
- [x] **UX.2a — La línea de actividad dice qué hace y sobre qué.** (`docs/specs/UX.md` § 02) Hoy "Reading/Editing/
  Running" sin objetivo y un pulso común (`TurnActivity.tsx:41,181`). Verbo + archivo relativo + tiempo tabular, en
  Chat y Dev; prioridad error > herramienta pendiente > texto > espera; concurrencia "+N"; "Working" si no hay
  clase; sin movimiento al terminar; sin repetir animaciones al reconectar. Gate: turno real que lee, edita, ejecuta
  y responde; etiqueta en pantalla < 250 ms tras el evento; un solo Thinking.
  Hecho 12-16: `classifyTurnActivity` (`thread/activity.ts`) única para Chat y Dev; aviso `no-response` conservado.
  381 tests, `chat-streaming` 27/27, `chat-timeout` 7/7, `dev-session-tabs` 65/65 (`docs/done/evidence/UX.2a/`).
  Sin probar: turno real con agente (< 250 ms) ni vista Dev en vivo.
  Texto visible: Running, Editing, Reading, Searching, Fetching, Browsing, Writing, Thinking, Working, Paused, Failed
  Texto visible: Worked for — verbos de `UX.md` § 02; el ícono solo no distingue la acción (UX.2b lo complementa).
- [x] **UX.2b — Iconos animados por acción.** (`docs/specs/UX.md` § 02, dirección de arte) Tras UX.2a. Glifos
  vectoriales de 1,5 px por acción (leer, buscar, escribir, editar, ejecutar, navegar), distinguibles en captura
  estática, quietos al terminar, movimiento reducido respetado. Cierra con vídeo.
  Incluye USO.80: misma superficie de actividad (cruce resuelto 12-16).
  Hecho 12-16: `thread/ActivityGlyph.tsx`, un SVG por verbo con `motion`, quieto con movimiento reducido y al terminar.
  310 tests, `chat-streaming` 27/27, `chat-timeout` 7/7; siluetas, fotogramas y vídeo en `docs/done/evidence/UX.2b/`.
  USO.80 sigue abierto aparte (pide spec, prototipo y GO).
