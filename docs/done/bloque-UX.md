# Cerrados de UX — interfaz de Dev (spec `docs/done/specs/UX.md`)

## Movidos desde `PLAN.md` el 2026-12-16 (poda)

- [x] **UX.1 — Un solo reparto de espacio en Dev.** (revisión UX de Carlos, 12-15, GO; `docs/done/specs/UX.md` § 01)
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
- [x] **UX.2a — La línea de actividad dice qué hace y sobre qué.** (`docs/done/specs/UX.md` § 02) Hoy "Reading/Editing/
  Running" sin objetivo y un pulso común (`TurnActivity.tsx:41,181`). Verbo + archivo relativo + tiempo tabular, en
  Chat y Dev; prioridad error > herramienta pendiente > texto > espera; concurrencia "+N"; "Working" si no hay
  clase; sin movimiento al terminar; sin repetir animaciones al reconectar. Gate: turno real que lee, edita, ejecuta
  y responde; etiqueta en pantalla < 250 ms tras el evento; un solo Thinking.
  Hecho 12-16: `classifyTurnActivity` (`thread/activity.ts`) única para Chat y Dev; aviso `no-response` conservado.
  381 tests, `chat-streaming` 27/27, `chat-timeout` 7/7, `dev-session-tabs` 65/65 (`docs/done/evidence/UX.2a/`).
  Sin probar: turno real con agente (< 250 ms) ni vista Dev en vivo.
  Texto visible: Running, Editing, Reading, Searching, Fetching, Browsing, Writing, Thinking, Working, Paused, Failed
  Texto visible: Worked for — verbos de `UX.md` § 02; el ícono solo no distingue la acción (UX.2b lo complementa).
- [x] **UX.2b — Iconos animados por acción.** (`docs/done/specs/UX.md` § 02, dirección de arte) Tras UX.2a. Glifos
  vectoriales de 1,5 px por acción (leer, buscar, escribir, editar, ejecutar, navegar), distinguibles en captura
  estática, quietos al terminar, movimiento reducido respetado. Cierra con vídeo.
  Incluye USO.80: misma superficie de actividad (cruce resuelto 12-16).
  Hecho 12-16: `thread/ActivityGlyph.tsx`, un SVG por verbo con `motion`, quieto con movimiento reducido y al terminar.
  310 tests, `chat-streaming` 27/27, `chat-timeout` 7/7; siluetas, fotogramas y vídeo en `docs/done/evidence/UX.2b/`.
  USO.80 sigue abierto aparte (pide spec, prototipo y GO).
- [x] **UX.3 — Dictado en Chat y Dev.** (`docs/done/specs/UX.md` § 04; cerrado 2026-12-23) Local con whisper.cpp y
  `ggml-small-q5_1` (190 MB; `tiny` y `base` cambian el sentido en español). Micrófono junto a enviar, onda por energía real,
  texto editable en el cursor, nunca envía; Setup instala motor y modelo por clic; Settings → Chat → Dictation.
  `POST /api/dictation/prepare` abre el motor al hablar y se cierra al terminar, cancelar o recargar: ~0,35 s tras ✓ en M5,
  ~430 MB solo al hablar (pico 443 con `-bs 1 -bo 1`; 560 sin él), 0 después. Sin voz no se llama al motor (en silencio whisper inventa texto).
  Ejecutado por: claude-sonnet-5-6 (servidor e interfaz), claude-opus-5-6 (motor y arreglos); qa: gpt-6.2-sol.
  Commits `654638cd`, `0637fa3a`. Windows: descarga, `tar.exe` y transcripción en CI (run 51385878554, ~8 s sin GPU); el
  botón Install no se ha corrido allí. Sin medir en un equipo de 8 GB.
  Gate en vivo: navegador (Playwright) con motor real, `ui:gate dictation` 42/42 (`ORCHESTOS_GATE_WHISPER=<carpeta con
  whisper-cli y el modelo>`). Micrófono físico: Carlos, 12-23 ("me entendió bien", "mejoró mucho").
  Texto visible: Dictate, Listening, Transcribing, Setup, Engine, Model, Install, Installing, Install failed, Retry, Mic blocked, No mic, Mic lost,
  Mic failed, No speech, Busy, Too long, Engine failed, Dictation, Español, English, Auto.


- [x] **UX.4 — El icono de enviar se ve en todos los temas.** (Cerrado 2026-12-23; pedido de Carlos) El icono era blanco fijo y en Carbon el acento es casi
  blanco (`#f4f4f5`): desaparecía; en Graphite apenas se leía. `ComposerSubmitButton` usa `text-app-bg`, como los demás botones de acento; vale también para Stop.
  Gate en vivo: dashboard real en navegador (`ui:gate` temporal), contraste medido: OrchestOS 9,1, Graphite 7,4, Carbon 18,1, Light 3,9 —
  `docs/done/evidence/UX.4/enviar-4-temas.png`. Sin delegación: una clase; ejecutado por claude-opus-5-6

- [x] **UX.5 — El diff muestra el archivo completo, sin resaltar palabras y con franja lateral.** (Cerrado 2026-12-24; pedido de Carlos) `DevDiffPanel.tsx`:
  sin plegado de líneas iguales, sin fondo por palabra (retira lo de USO.94), franja de 4 px roja o verde entre número y texto (naranja y azul en la paleta
  daltónica), en Unified y Split. Al abrir salta al primer cambio; si el archivo cambia mientras se mira, conserva la posición. Número alineado con el texto.
  El diff de respaldo (binario o archivo sin contenido completo) sigue igual: solo trae los bloques del patch.
  Gate en vivo: `ui:gate diff-view` 23/23 (rojo con el código anterior), `editor-languages` 40/40 en 4 temas, `appearance` 23/23, `dev-session-tabs` 65/65 —
  `docs/done/evidence/UX.5-live.json`. Conservar la posición al cambiar el archivo: sin prueba propia. Sin revisor de otro proveedor. Ejecutado por: claude-opus-5-6

- [x] **UX.6 — El pie del Browser no muestra el comando del servidor.** (Cerrado 2026-12-24; pedido de Carlos) `DevPreviewPanel.tsx`: queda el botón y, si hay algo
  que decir, una palabra de estado (Running, Stopped, un error). El comando pasa al tooltip: "Start server · <comando>", con su instalación; parar dice
  "Stop server · :<puerto>". Hallado al verificar y corregido: desde USO.111 pulsar el estado no abría el log del servidor, porque la lista por
  proyecto no trae `project` y `handleServerLogs` salía sin hacer nada (`App.tsx`).
  Gate en vivo: `ui:gate vis6-server` 12/12, puesto al día con el panel derecho (fallaba desde UX.1b), `vis6-recents` 16/16, `browser-tabs` 23/23,
  `ux1c-unavailable` 4/4 — `docs/done/evidence/UX.6-live.json`. Sin revisor de otro proveedor. Ejecutado por: claude-opus-5-6

- [x] **UX.7 — La terminal y su marco tienen un solo tono.** (Cerrado 2026-12-24; pedido de Carlos) Desde UX.1b la terminal vive en la columna derecha, más
  oscura que ella, y se veía un borde. `OpenCodeTerminal.tsx` pinta su sección con `--app-surface` y la fila de iconos la iguala mientras está abierta
  (`ShellHeader.tsx`, `rightSurface`). La pestaña de OpenCode sigue negra (USO.25).
  Gate en vivo: `ui:gate terminal-settings` mide los tres tonos en los 4 temas (rojo con el código anterior: `8,12,20` contra `14,19,32`), `dev-terminal`,
  `opencode-terminal`, `browser-tabs` y `ux1b-tools` verdes — `docs/done/evidence/UX.7-live.json`. Sin revisor de otro proveedor. Ejecutado por: claude-opus-5-6
