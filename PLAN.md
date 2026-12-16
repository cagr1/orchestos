---
type: execution-plan
project: orchestos
created: 2026-05-26
owner: Carlos Gallardo
status: etapa-2--uso-real
---

# OrchestOS — Plan activo

Historial completado → ver [DONE.md](DONE.md).
Ideas pendientes → ver [IDEAS.md](IDEAS.md).

## Regla de alcance — Carlos, 2026-12-16

Nada nuevo entra al plan (interfaz, seguridad, herramientas, ideas) hasta cerrar lo que está aquí. Única entrada:
un fallo que nace al trabajar un ítem del plan; se corrige dentro de ese ítem, se cierra y se poda. Lo demás va a
`IDEAS.md` sin ID y sin orden. También fuera: Electron, Rust y lo que haya en `IDEAS.md`. Restricciones de producto
(harness liviano, libertad con verificación): `PRODUCT.md`.

## Orden — de fácil a difícil; dentro de cada etapa, de arriba abajo

### 1. Cerrar lo casi hecho

Etapa cerrada el 12-16: USO.108, USO.70.4 y USO.70 en `docs/done/bloque-USO.md`.

### 2. Interfaz de Dev — spec `docs/specs/UX.md`

  Hecho (12-16): `git fetch` cada 10 min, commits nuevos y botón Actualizar en la barra de estado
  (`DashboardUpdatesEntry.tsx`, ícono propio); POST revalida (rama, divergencia, turno o tarea activos), `pull
  --ff-only`, `install` si cambió `bun.lock`, `build:app` y reinicio desacoplado que solo apaga el viejo cuando el
  nuevo cargó (`restart.ts`, `--wait-free-port`). Banner flotante eliminado. qa Codex: 5 hallazgos corregidos con test
  (reemplazo que muere, install al reintentar, turno durante el lanzamiento, timeouts, credenciales en URLs). Gate en
  vivo ×2 con clon atrasado: `docs/done/evidence/USO.108/`. Ejecutado por: Codex (criterio) + Opus.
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
- [ ] **USO.80 — Ver qué rol actúa: color y animación por rol.** (Carlos, 2026-12-04: "hay trabajo corriendo pero el
  usuario o incluso yo no sé quién está actuando") Fila de fases en la tarjeta: Orquestador → Ejecutor → Checks →
  Revisor; la activa se anima con el color de su rol y nombra el modelo ("Codex · reviewing"). Cada rol con color
  propio elegible en Settings › Model routing (paleta corta, tonos apagados; celeste queda como acento; sin
  degradados, regla de UI.24: color solo como estado). Vale también en modo Solo (muestra la fase). Es la base visual
  de USO.79. Spec con evidencia, prototipo y GO.

### 3. Tarea y verificador

- [x] **USO.99 — La tarea arranca con progreso: commits recientes y memoria de sus dependencias.** (mismo análisis; GO de Carlos 12-16)
  `buildPrompt` (`src/run/prompt.ts:17-25`) no recibe memoria, `git log` ni `NEXT.md`; la memoria `task/<id>` que
  guarda `recordTaskMemory` (`src/db/task-memory.ts:49`) nunca llega a un ejecutor. Propuesta: bloque de ~10 líneas
  con tope de tokens (últimos commits sobre el área de la tarea, memoria de sus dependencias). Plan corto antes.
  Hecho 12-16 (Sonnet): middleware `run/middlewares/progress-context.ts` deja `## Progress` (memoria de cada `depends_on`
  + `git log -5` sobre sus archivos por `GitProbe`, tope 1500); llega también a los ejecutores CLI. 5 tests nuevos,
  `test:coverage` 3973/0 (`docs/done/evidence/USO.99/`). Prueba en vivo con prompt construido, sin agente real.
  Ejecutado por: claude-sonnet-5-5 (criterio), verificado por Opus.
- [ ] **VER.3 — Criterios tipados: lo que se puede ejecutar no lo juzga un LLM.** (`VER-rumbo.md` §1 y §2, patrones
  1 y 3) `create_task` emite cada criterio con su forma de prueba: `file`, `command`, `http`, `dom`, `visual` o
  `judgment`. Los cuatro primeros los resuelve código del harness, de barato a caro, y el primer fallo vuelve al agente;
  el juez de `qa.ts` recibe solo `visual` (con las capturas de VER.1) y `judgment`, y no puede aprobar un criterio cuyo
  check determinista falló. La tarjeta muestra por criterio qué lo respalda; lo subjetivo dice "juicio", nunca
  "verificado". Va con o justo después de VER.1. Spec con `/effort high` (mismo motivo que VER.1).
  Specs 2026-12-07 (`/effort xhigh`; GO de Carlos el mismo día): VER.3.1 y VER.3.2.
- [ ] **VER.3.1 — Criterios tipados: lo ejecutable lo resuelve código, antes del juez.** Unión `Criterion` (strings
  legados = `judgment`); `file` → `command` → `http`/`dom` en `verifyWeb` → juez; el primer fallo determinista vuelve
  al agente sin llamar al juez. Tras VER.1.1. Spec: docs/specs/VER.3.1.md
  Código integrado 12-16 (Sonnet): unión `Criterion`, `src/run/criteria.ts`, `file`→`command`→`http`/`dom`→juez; tests
  rojos sin el cambio (8) y verdes 144/144; `test:coverage` 3968/0. Falta: prueba en vivo con tarea web real y decidir
  qué pasa sin navegador → VER.3.1b.
- [x] **VER.3.1b — El navegador nunca falta y el criterio solo promete lo que se puede probar.** (GO de Carlos 12-16:
  "instalar todo lo necesario con un solo clic") Chrome → Edge → Chromium de Playwright en un solo lanzador; Install en
  Settings si no hay ninguno; `create_task` rechaza `http`/`dom` en proyecto no web (capa común + adaptador); navegador
  que no arranca = error del sistema, no fallo de la tarea. Spec: docs/specs/VER.3.1b.md
  Incluye VER.2: verificar comportamiento y no nombres es el mismo cambio (cruce resuelto 12-16).
  Hecho 12-16: `src/browser/launch.ts` (Chrome → Edge → Chromium) para Preview y verifyWeb; `/api/health` + fila
  Browser con Install en Settings › Health; `src/run/proof-kinds.ts` rechaza `http`/`dom` solo en proyectos
  positivamente no web (vacío o desconocido se aceptan: NORTE.2 parte de cero); navegador que no arranca = run
  `failure_kind: 'browser'`, pausa del sistema sin juez ni intento. `test:coverage` 3992/0; gate
  `ver31b-browser-health` 2/2 (`docs/done/evidence/VER.3.1b/`). Sin probar en vivo: Install real ni estado Missing.
  Texto visible: Browser, Install, Chrome, Edge, Chromium, Missing, Installing…, Checking…, No browser
  Ejecutado por: claude-sonnet-5-5 (criterio), verificado por Opus.
- [ ] **VER.2 — El contrato verifica comportamiento, no nombres de archivo.** (La Cosecha, fallo l; problema 8) Para
  cumplir los outputs declarados (`src/pages/*.tsx`) el agente creó reexportaciones de 2 líneas y metió todo en un
  `App.tsx` de 15 KB y un `index.css` de 14 KB escritos en pocas líneas. Los outputs declarados pasan a ser guía; la
  prueba es VER.1 más los checks. Aviso al agente, en su sesión, ante un archivo declarado que solo reexporta y ante
  líneas desmedidas (estilo minificado). Spec con evidencia y GO, escrito con `/effort high` (ver VER.1).
- [ ] **VER.3.2 — El juez ve capturas y la tarjeta dice qué respalda cada criterio.** Capturas y `--add-dir` al
  juez; evidencia de `visual` = una captura dada; etiquetas `Checked`/`Browser`/`Screenshot`/`Judgment` y
  miniaturas. Tras VER.3.1. Spec: docs/specs/VER.3.2.md
- [ ] **VER.5 — Medir: recall del verificador y escapes.** (`VER-rumbo.md` §4) (a) NORTE siembra fallos conocidos
  sobre un resultado aprobado (borrar una imagen, romper una ruta, quitar un handler, cambiar un texto pedido) y cuenta
  cuántos caza la verificación: ese recall es la cifra. (b) Un "no funciona / falta X" del usuario tras `done` se
  registra contra el run (columna o tabla `escapes`) y se cuenta escapes / tareas `done`. Meta: ≤ 2 % sobre criterios
  verificables. Sin esta cifra, ninguna capa nueva entra (cada capa entra cuando el escape medido muestra su hueco).
- [ ] **VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga.** (`VER-rumbo.md` §2, patrones 4–5: StrongDM,
  Anthropic) Antes de teclear, un rol distinto del ejecutor escribe escenarios de usuario (Playwright) desde el prompt
  y los guarda en `.orchestos/scenarios/<tarea>/`, fuera del worktree y del prompt del ejecutor; corren tras VER.3. El
  ejecutor ve el requisito en prosa, no el script. Diff que toca tests, checks o config de lint, `.skip`/`.only` o
  asserts borrados → aviso en su sesión (parte de VER.2). Spec tras VER.1 y VER.3.
- [ ] **VER.6 — El escape se vuelve escenario, no lección en texto.** (`VER-rumbo.md` §3; patrón 9) Hoy
  `src/instincts/graduate.ts` escribe la lección como línea en `AGENTS.md` (6 instintos, 2 verificados). Un escape de
  VER.5 genera un escenario de VER.4 que se queda en el proyecto y corre en cada tarea siguiente; la línea en texto
  queda solo para lo que no se puede ejecutar.
  Incluye LRN.2: graduar un escape a check o escenario es el mismo mecanismo (cruce resuelto 12-16).
- [ ] **LRN.2 — Una lección probada se gradúa a check, no solo a `AGENTS.md`.** (Carlos, 2026-11-17; mismo principio
  que CHK.1, aplicado al producto) LRN.1 gradúa lecciones a texto de `AGENTS.md`
  (`docs/specs/LRN-1-opinion-fable.md:79`). Agregar un segundo destino: si la firma del fallo es detectable en el diff
  o en un test, la graduación propone un test o regla de lint en el repo del usuario, con aprobación humana igual que
  hoy. Va después de LRN.1 F2 (necesita firmas reales). Spec antes de código. Con la esencia del 2026-12-01: el check graduado guía (su fallo vuelve al agente en sesión), se puede desactivar y lleva su origen; nunca veta trabajo.

### 4. Lo más difícil

- [ ] **UX.3 — Dictado en Chat y Dev.** (`docs/specs/UX.md` § 04; `IDEAS.md` #8) Decisiones de Carlos 12-15:
  transcripción local con whisper.cpp (sin enviar audio afuera; "Setup" si falta el motor, detrás de un
  `ToolchainProbe`) y onda con el acento del tema, no colores nuevos. Micrófono junto a enviar; Listening + m:ss +
  onda por energía real + cancelar/confirmar; inserta texto editable, nunca envía solo; Escape conserva el borrador.
  Primer paso: muestra real en macOS y Windows antes de fijar modelo. Gate del spec con micrófono físico.
- [ ] **USO.107 — El agente opera el navegador para verificar.** (Carlos, 12-15; GO con USO.66 el 12-16) El Preview (Playwright) solo tiene
  navigate/screenshot/console/click. Agregar `preview_scroll` (rueda real, por píxeles o hasta un elemento: Lenis y
  GSAP ScrollTrigger solo reaccionan a eventos reales), `preview_hover` (elemento o coordenadas), `preview_type`
  (campo + Enter opcional) y `preview_resize` (móvil/tablet/escritorio). Plantillas, tests, registro en Claude/Codex/
  API; gate en vivo: bajar hasta una animación de la réplica y verla activa en la captura. GO de Carlos pendiente.
  Incluye USO.66: el agente y el Preview deben ver el mismo navegador; se resuelven juntos (cruce resuelto 12-16).
- [ ] **USO.66 — Preview muestra la página que maneja el agente.** (2026-11-30, sale de USO.65 punto 3) `preview_*`
  (`src/mcp/preview.ts:55`) lanza Chromium headless propio; Preview es un iframe aparte. Primero, prueba de
  viabilidad: Chromium con `--remote-debugging-port`, endpoint guardado junto a la URL del preview, el dashboard se
  conecta por CDP y retransmite `Page.screencastFrame` con entrada del usuario. Si no es viable, Chromium visible.
  Rumbo (Carlos, 2026-12-01, GO): no construir lo que ya existe. Primero evaluar Chrome DevTools MCP (Apache-2.0) y
  Playwright MCP frente a `src/mcp/preview.ts`; si cubren navegar/capturar/CDP, reemplazar el nuestro y lanzarlos por
  demanda. Objetivo ampliado: el agente prueba su cambio en la app y entrega capturas (o video) como evidencia; la
  revisión humana es mirar esa evidencia, no cada paso. Referencias: T3 (preview por MCP), Orca (navegador por
  worktree), práctica 4 de Lauren Tan/Grok Bot (teamday.ai, paráfrasis; post original no leído).

### 5. En vivo con Carlos

- [ ] **NORTE.2 — Una web desde cero, codo a codo.** Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  Hijos NORTE.2.1–2.15 cerrados: [docs/done/bloque-NORTE.md](docs/done/bloque-NORTE.md) (movidos 12-16).

### 6. Después de NORTE.2 (congelados hasta entonces)

Al descongelar, cada uno se revisa contra el norte antes de tomarse (Carlos, 2026-12-04).

- [ ] **USO.74.2 — Rewind que también revierte los archivos (opción de T3).** (Carlos, 2026-12-02: "con todo lo que
  implica"; sin abrir hasta cerrar USO.74) T3 ofrece al editar `Revert and keep changes` (default) o `Revert files too`
  ("restaura los archivos al checkpoint anterior a ese mensaje, incluidas tus ediciones; solo en threads con worktree y
  sin otro thread o sesión activa en el directorio"); Orca solo conserva los archivos. Implica, y hoy no existe:
  (1) un checkpoint por turno del chat (`snapshot_before/after` van en `null`, `chat.ts:~1820`; el harness de tareas sí
  los tiene y tiene revert local, `docs/done/ERP.7.md:43-47`); (2) decidir qué pasa con las tareas que el turno
  descartado creó (worktrees, commits, runs: se cancelan o se conservan); (3) límites explícitos: sin revertir acciones
  externas (red, `git push`, otros directorios) ni la memoria propia del proveedor; (4) bloquear si otro hilo o sesión
  comparte el directorio; (5) guardar el árbol sucio del usuario antes de revertir (nada se pierde sin copia).
  Primero spec con evidencia de cómo lo hace T3 (`apps/server/src/orchestration-v2/CheckpointCaptureService`) y GO de Carlos.
  GO de Carlos 2026-12-10: "como T3: revertir archivos o conservar cambios". Evidencia 12-10 (`delegate investigar`):
  VS Code al editar revierte los archivos de ese turno y los siguientes (doc oficial); Claude Code `/rewind` ofrece
  conversación+código, solo conversación o solo código; Zed quitó checkpoints (usa git); nadie revierte terminal ni
  efectos externos. Orden: después de NORTE.2.14 y del NORTE.2 en vivo. Falta el spec (puntos 1–5 de arriba).
  Con el diff por turno de `docs/specs/UX.md` § 03 (Carlos, 12-15): ambos sobre la misma foto del proyecto al empezar y
  terminar cada turno, no un contrato por motor.
- [ ] **USO.79 — El usuario aprende a repartir roles por evidencia, no por texto.** (Carlos, 2026-12-04: "como
  transmito este conocimiento que incluso a devs nos ha costado saber") Tras USO.78. La tarjeta de la tarea muestra
  lo que aportó cada rol: hallazgos del Revisor ("Codex found 2 issues") y costo por rol ("Opus $0.31 · Codex $0.04").
  Avisos solo en el momento útil: en modo Solo, si una revisión del mismo modelo aprobó algo que después falló
  ("Reviewed by the same model · Try Codex"); con cupo al 80 % ("Codex can execute · Switch"). Nunca tutorial.
  Requiere medir hallazgos y costo por rol por run. Spec con evidencia y GO.
- [ ] **USO.77 — Cambiar de CLI dentro de un chat.** (Carlos, 2026-12-03: "que no me suceda a mí no quiere decir que a
  otra persona no le pueda pasar"; antes el mismo día: idea `#79`) Caso: quedarse sin cupo a mitad del hilo (T3 issue 3797,
  varios usuarios). Hoy el modelo cambia solo dentro del mismo CLI (`AgentComposer.tsx:1532` apagado, `lockedCli` en
  `OrchestDevWorkspace.tsx:977`). T3 v2 lo hace con sesión nueva en el otro CLI (PR 12184, fusionado; 3799 y 14197, no);
  Orca: "Hand off to agent" en el historial, leído poco. Alcance: Chat y Dev; desde el siguiente mensaje; el contexto sale
  del historial de OrchestOS, nunca se le pide al CLI sin cupo, y más que los 10 mensajes de `chat.ts:1384`; al volver a un
  CLI recibe lo que no vio (Codex no guarda cuántos mensajes vio); una línea `Claude → Codex` en el hilo; el selector nunca
  cambia solo (T3 issue 21139). Fuera: OpenCode (terminal) y cambiar a mitad de respuesta. Al cerrar reemplaza la regla
  "una sesión = un CLI" (2026-09-22). Spec antes de delegar.
- [ ] **USO.69 — Ninguna skill activa por defecto; el usuario elige por proyecto.** (Carlos, 2026-12-01: "en todo ADE
  no trae ninguna skill por default, solo deben estar disponibles") Hoy las de la biblioteca del usuario vienen apagadas
  (`src/skills/registry.ts:349`, `.orchestos/skills.json`), pero las 17 de `skills/` y las 9 de `skills/pro/` están
  siempre activas y `pickAutoSkill` (`src/dashboard/handlers/chat.ts:~900`) las elige solo (Demo Agro:
  `frontend-design` 3 corridas, `fix-typescript-errors` 2). Hacer: todas disponibles y apagadas, activación por
  proyecto en Settings › proyecto › Skills, `pickAutoSkill` solo entre activas. Los gates de revisión
  automáticos (`isReviewOnlyGate`) también son opt-in (GO de Carlos, 2026-12-02; Parte 2 también con GO).
  Parte 2 (idea de Carlos, como Orca): cada skill muestra su dueño — avatar de GitHub + `owner/repo` en la fila. Hoy
  ninguna skill guarda su origen (el registro viene de `midudev/autoskills`, `src/skills/fetch.ts:7`): hace falta
  guardar `source: { repo }` al importar y fijarlo a mano en las de `skills/`; avatar cacheado en local; sin origen
  conocido, el logo de OrchestOS.
- [ ] **LRN.1 — OrchestOS aprende de los errores.** (abierto 2026-11-13; GO de Carlos a D1–D6; va después de SES.1 y
  no bloquea el uso real) Diseño: `docs/specs/LRN-1-opinion-fable.md`. Decisiones: D1 alcance por proyecto, global
  solo por promoción manual; D2 tope 1.000 tokens o 15 lecciones; D3 proponer ante firma repetida ≥2, par
  fallo→arreglo o corrección explícita en chat; D4 graduación a `AGENTS.md` manual con diff; D5 60 días sin uso →
  `review`, nunca borrado; D6 primer lote F0+F1 (cimientos sin LLM + chat recibe y propone).
  Hechos: F0 (LRN.1a), F1 (LRN.1b), F3 (LRN.1c), en `docs/done/bloque-LRN.md`. Falta F2 (propuesta automática desde
  tareas), que espera datos de uso de F0.
- [ ] **LRN.3.2 — Un fix de producto manda su lección a `review`.** (2026-12-03) Pedido en LRN.3 y cerrado sin hacerlo
  ni preguntar a Carlos.

### Windows — cuando Carlos tenga la máquina; no bloquea lo demás

- [ ] **USO.91 — La suite tarda 6 min; objetivo: segundos al trabajar y ~1 min completa.** (Carlos, 12-11: "los tests
  se llevan la mayor parte del tiempo, no el producto") Medido 12-11 (`bun test --reporter=junit`, serial): 367
  archivos suman 329 s; 16 archivos son el 60 % (`aud21-task-execution` 34 s, `worktree-contract` 26 s,
  `harness-worktree-resume` 17 s, `aud22-processes` 14 s, `chat-r5-reliability` 13 s…: git real, procesos y
  esperas). `test:coverage` completo: 352 s. Referentes (investigación 12-11, Beck/Fowler/Google/Shopify): el
  ciclo de trabajo en segundos, la suite de commit bajo 10 min, lo lento (git, procesos) separado de lo unitario,
  paralelizar y podar tests redundantes. Bun 1.3.14 trae `--changed`, `--parallel`, `--shard`.
  Hijos USO.91.1–91.4 cerrados: [docs/done/bloque-USO.md](docs/done/bloque-USO.md). Falta medir en Windows.
- [ ] **WIN.1 — Prueba de humo en Windows: instalar, arrancar el dashboard, un turno de chat y una tarea.**
  (abierto 2026-11-12; Carlos: "no sé si funcione en Windows") Nunca se corrió en Windows: los 5 workflows de
  `.github/workflows/` usan `ubuntu-latest` y el desarrollo es en macOS. Sospechas por grep del 2026-11-12, sin probar:
  en `src/` (sin tests ni la app) solo `dashboard/handlers/projects.ts:142,164` consulta `process.platform`, y 16
  archivos usan construcciones POSIX (grupos de procesos, `SIGKILL`, modos de archivo, shell, `/dev/null`, `which`),
  entre ellos `run/process-tree.ts`, `dashboard/terminal.ts`, `dashboard/auth-token.ts`, `dashboard/settings-store.ts`,
  `run/sandbox.ts`, `mcp/readonly.ts` y los ejecutores `codex-app-server.ts`, `generic-cli.ts`, `opencode-server.ts`.
  Fase 1: en un Windows real (o `windows-latest`) instalar, correr `orchestos dashboard`, enviar un turno de chat con
  un CLI y correr una tarea; guardar la salida de cada paso que falle. Fase 2: un ítem `WIN.n` por fallo, primero lo
  que impide arrancar. Nada se arregla a ciegas antes de la fase 1. Si lo roto es mucho, publicar "macOS/Linux;
  Windows experimental" lo decide Carlos.
  2026-11-13: confirmado por lectura que la terminal integrada no abre en Windows: usa `$SHELL`, `/bin/zsh` o
  `/bin/sh` como respaldo (`dashboard/terminal.ts:36-39`). La detección de CLIs debería funcionar: arma el PATH con
  `delimiter` y omite el login shell si no hay `$SHELL` (`run/executors/cli-discovery.ts:31-43`). La fase 1 la corre
  Carlos con Claude en su máquina Windows; al cerrar, un job `windows-latest` con `bun run test:coverage` en CI.
  2026-11-15, fase 1 en CI (Carlos aún sin Windows; hará una VM): workflow manual `.github/workflows/windows-smoke.yml`
  (`gh workflow run windows-smoke.yml`, artefacto `win1-smoke`). Primera corrida: `install.ps1` no parseaba en
  PowerShell 5.1 (UTF-8 sin BOM), arreglado en `d834f2b0`. Segunda: el instalador levanta el dashboard, la API
  responde, typecheck y ui-gate `smoke` 7/7 pasan; `bun test` 2737 pass / 216 fail, agrupados en WIN.2–WIN.7.
  Evidencia: `docs/done/evidence/WIN.1-ci.json`. Falta lo que pide un CLI con sesión (turno de chat y tarea): en la VM.
  Unos 30 archivos más con 1–5 fallos sueltos sin ítem: se re-corre el workflow tras WIN.2–WIN.4 (muchos comparten
  esas causas) y lo que quede se reparte.
- [ ] **WIN.6 — CLIs y procesos en Windows.** (WIN.1 fase 1) `providers` 13, `aud22-processes` 10, `chat-sessions` 8,
  `chat-r5-reliability` 6, `aud21-task-execution` 6, `generic-cli`, `process-tree`, `opencode/claude-task-approvals`,
  `cli-health`, `cli-search-path` ("Executable not found in $PATH": `.cmd`/`.exe` de npm). Confirmar en la VM con un
  CLI real antes de arreglar lo que dependa del binario.
  Sonda en windows-latest (`.github/workflows/win-probe.yml`, temporal; runs 43792978378, 43793248008, 43793499256):
  `Bun.which`/`Bun.spawn` encuentran y lanzan `.cmd`; `node:child_process.spawn` de `.cmd` da `EINVAL` (rompe
  `codex-app-server.ts:124` y `generic-cli.ts`); `kill(-pid)` da ESRCH y `proc.kill` deja huérfano al nieto, `taskkill
  /T /F` mata el árbol; Bun **rechaza** (`ERR_INVALID_ARG_VALUE`) todo argumento con `" & % ^ !`, salto de línea, etc.
  hacia un `.cmd`. Consecuencia: con Codex, OpenCode o Claude instalados por npm (`.cmd`) ninguna tarea arranca en
  Windows, porque el prompt va en argv (`codex.ts:141`, `opencode.ts:75`, `external.ts`) y siempre trae esos
  caracteres; además argv de Windows tope 32 767 caracteres.
  Hecho (`09db2b15`): `killTree` usa `taskkill /T /F` en win32 y `codex-app-server` mata por `killTree`.
  2026-11-16, en el Chrome de Carlos tras WIN.6a y WIN.6c (dashboard reiniciado): Codex responde en Chat ("Hola" →
  "¡Hola! ¿En qué te ayudo?", `app-server`, turno 12,8 s) y en Dev (proyecto orchestos, GPT-6-Luna → "DEV-OK").
  El `app-server` con `node:child_process` ya arranca: el timeout de `initialize` venía de `detached` (WIN.6c), no
  hace falta pasarlo a `Bun.spawn` (WIN.6b descartado). Evidencia: `docs/done/evidence/WIN.6-live.json`.
  Falta (cambio de varios motores, espera GO): prompt por stdin donde el CLI lo acepte, o resolver el shim `.cmd` de
  npm a `node script.js`/`.exe`; lanzar con `Bun.spawn` en `codex-app-server` y `generic-cli`; fixtures de test
  multiplataforma (PATH con `delimiter`, CLIs falsos `.cmd`).
  Avance del 2026-11-18: el launcher del catálogo y `codex exec` usan la ruta que detecta el PATH en ejecución.
  Validado con shims de prueba en el clon Windows. Sigue pendiente Claude/OpenCode vía `.cmd`.
- [ ] **WIN.6d — Claude y OpenCode instalados por npm (`.cmd`) arrancan tareas en Windows.** (WIN.6, lo que queda de
  "Falta") Prompt por stdin donde el CLI lo acepte o shim `.cmd` resuelto a `node script.js`/`.exe`
  (`opencode.ts:75`, `external.ts`); `generic-cli` con `Bun.spawn`; fixtures multiplataforma (PATH con `delimiter`,
  CLIs falsos `.cmd`). Espera GO (varios motores).
- [ ] **WIN.7 — Scripts de desarrollo en Windows.** (WIN.1 fase 1, baja prioridad: no los usa el usuario final)
  `adversarial-review`, `mutation-test-shard`, `startup-guard`, `session-status`, `context-adapters`.
- [ ] **WIN.11 — Probar OrchestOS con IA local (Ollama) en Windows.** (Carlos, 2026-11-16: "si tengo una AI local
  quiero ver qué tal funciona") En el PC Windows hay Ollama 0.9.0 con `qwen2.5-coder:7b`. OrchestOS ya tiene la sesión
  de Chat de agente `local`, que exige un modelo `ollama/*` (`dashboard/handlers/chat.ts:1465`, cliente
  `dashboard/llm/clients.ts`). Probar en vivo: (1) que el dashboard detecte Ollama y liste el modelo; (2) un turno de
  Chat local (respuesta, latencia, que se guarde en la sesión); (3) si el rol lo permite, una tarea con el modelo
  local. Anotar qué funciona y qué no (calidad de un 7B frente a Claude/Codex, tiempos); cada fallo, un ítem propio.
- [ ] **WIN.20 — Rojos de Windows que pueden ser producto.** (WIN.17, 2026-11-16) Aislar antes de arreglar:
  `context-update-safety` 3 (`--force` no reemplaza `AGENTS.md`), `action-approvals` 3 (clasificación de comandos y
  diffs de Codex), `worktree-contract` 3 (uno es fixture: `out*.txt` no es un nombre válido en Windows; los otros dos,
  merge con exclusiones y renombres), `contract` "attempts every rollback", `tasks-api-init` 1 (crear la primera
  tarea sin init) y `usage-endpoint` 1 (agrupar por día local). Producto roto → arreglo con test; test POSIX → WIN.18.
  Avance del 2026-11-18: fixtures de aprobación, worktree, rollback, primera tarea y zona horaria corregidos.
  `context --force` pasa aislado y falló durante la cobertura base con exit 0 y sin escribir.
  Falta reproducir esa diferencia. [Verificación focalizada](docs/done/evidence/WIN.18-21-local.md).

## Decisiones pendientes de Carlos

- **Modelo de NORTE**: con NORTE.1.5 usa la config del proyecto (Luna ejecuta); queda decidir si alguna corrida mide
  Opus de ejecutor (~7 USD, ~la mitad de una ventana de 5 h).
- Estados de sesión `ended` con **resume/fork** (§C.3) — PI y Codex los tienen; OrchestOS no (anotado en UI.8;
  sin verificar si sigue vigente).
---

## Aparcados

→ [12 ítems fuera del plan desde el 2026-11-12: CI.19, CI.54, CI.55, CI.57, CI.69, CI.76, CI.81, AUD.8, AUD.9,
AUD.10, AUD.27, AUD.28](docs/done/aparcados-2026-11-12.md)

→ [MUT.2 aparcado el 2026-11-23 (tope de memoria del kernel revertido; retomar al reanudar la mutación)](docs/done/aparcados-2026-11-23.md)

## Retirados

→ [11 ítems superados por UI.13/UI.14, retirados 2026-09-22](docs/done/retirados.md)

## Cerrados — evidencia archivada

→ [DONE.md](DONE.md): índice de `docs/done/` por sprint y por bloque.
