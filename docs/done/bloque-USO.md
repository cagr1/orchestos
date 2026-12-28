# Cerrados de USO — fallos vistos en el uso real (etapa 2, desde 2026-11-13)

Movidos desde `PLAN.md` el 2026-11-13.

- [x] **USO.1 — Tres flujos de UI rojos reproducidos antes del uso real.** Gate en vivo: navegador Playwright, `chat-settings`, `project-tabs` y `providers` verdes con `gate:evidence` (labels `USO.1-<flujo>`), diagnóstico en `docs/done/evidence/USO.1-live.json`.
  `providers`: producto roto, ocultar un CLI no mandaba el proyecto (`api/settings.ts:285`), test en `clis.test.ts`.
  `chat-settings`: gate desfasado, 5 filas tras SES.1b y Enter en el diálogo activa Cancel (foco seguro).
  `project-tabs`: gate desfasado, `dist/` sin ignorar bloqueaba el sandbox del fixture. Los otros 9 rojos de la
  nocturna inválida pasaron al re-correrlos con la máquina despierta.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.1.md
  Fuera de scope declarado: `scripts/ui-gate/flows/*.mjs` (gates desfasados) y `docs/done/evidence/USO.1-live.json`.

- [x] **USO.2 — El dashboard abre sin token en la URL.** Gate en vivo: navegador Playwright en `localhost` sin `#t=`, Chat renderizado y 16 llamadas `/api` sin 401; `smoke` 7/7 y `dev-terminal` 16/16, `docs/done/evidence/USO.2-live.json`. (reportado por Carlos 2026-11-13, GO al arreglo)
  AUD.7 (`c9c0fac6`) exige el token en `/api/*` y la UI solo lo obtenía de `#t=`: abrir `localhost:4242` a mano,
  desde un marcador u otro navegador mostraba "Dashboard token required". El servidor inyecta el token en el HTML
  (mismo origen + chequeo de Host), la pantalla se borra y `orchestos dashboard` abre el navegador.
  Ejecutado por: gpt-6-luna (mecanico) · revisión qa: sin defectos · Spec: docs/specs/USO.2.md

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **USO.3 — Peticiones de sobra, modelos que no existen y borde del sidebar.** Gate en vivo: navegador contra el dashboard real, `docs/done/evidence/USO.3-live.json`: un cambio Chat→Dev bajó de ~40 a 28 llamadas `/api`; Dev quieto, de 20 a 4 en 20 s; los selectores ya no muestran `GPT-Reserve` ni el grupo `OLDER`; los bordes del sidebar y del inspector llegan hasta arriba. (reportado por Carlos 2026-11-13)
  Causas: `scripts/build-app.ts` no definía `NODE_ENV` y se servía React de desarrollo, cuyo StrictMode duplica cada
  carga; la línea de tiempo de Dev se pedía cada 1 s aunque estuviera quieta (ahora 5 s, 300 ms con turno en curso)
  y las tareas cada 1 s aunque ninguna corriera (ahora 5 s); nada se sondea con la pestaña oculta. Codex marca
  `gpt-reserve` con `visibility: "hide"` y el parser lo ignoraba; Claude sumaba un grupo `Older` y modelos del
  historial que Claude Code ya no ofrece (decisión de Carlos: una sola lista del catálogo). Tests en
  `chat-cli-models.test.ts`; `bun test src/dashboard` 737/737.
  Ejecutado por: claude-opus-5-5 (fix chico) · revisión qa: sin defectos
- [x] **USO.4 — Divisor bajo la barra superior en vez de bordes hasta arriba.** Gate en vivo: navegador contra el dashboard real, `docs/done/evidence/USO.4-live.json`. (pedido de Carlos 2026-11-13: los bordes hasta arriba de USO.3 se veían mal)
  `ShellHeader.tsx` lleva `border-b border-app`; se retira la prolongación con `--shell-aside-*` de USO.3.
  Ejecutado por: claude-opus-5-5 (fix chico)
- [x] **USO.5 — El hilo se desvanece arriba al desplazarse, en Chat y Dev.** Gate en vivo: navegador contra el dashboard real, `docs/done/evidence/USO.5-live.json`. (pedido de Carlos 2026-11-13: el texto chocaba con el divisor de la barra)
  `OrchestChatView.tsx` y `OrchestDevWorkspace.tsx`: `mask-image` de transparente a opaco en 32 px.
  Ejecutado por: claude-opus-5-5 (fix chico)
- [x] **USO.6 — "Thought" en Dev repetía la respuesta.** Gate en vivo: navegador contra el dashboard real, `docs/done/evidence/USO.6-live.json`. (reportado por Carlos 2026-11-13)
  `OrchestDevWorkspace.tsx` tomaba el primer paso `text` (la respuesta) como pensamiento; ahora junta los pasos
  `reasoning`, como el Chat, y sin ellos no hay fila Thought.
  Ejecutado por: claude-opus-5-5 (fix chico)
- [x] **USO.8 — Al cargar, el dashboard pide la línea de tiempo de ~36 sesiones a la vez.** (visto 2026-11-13 en el
  gate de ACT.1: `performance` lista `/api/chat/sessions/<id>/timeline` para cada chat del historial) Medir quién lo
  dispara y pedirla solo para el hilo abierto. Gate en vivo: navegador contra el dashboard real, `docs/done/evidence/USO.8-live.json`.
  `reloadHistory` (31 archivadas) y la hidratación de hilos visibles leían mensajes + timeline + tareas por sesión;
  ahora leen solo mensajes (`loadThreadMessagesLight`, `detailsLoaded: false`) y el hilo abierto se completa al
  activarse. Al cargar: timeline 38 → 2, tasks 39 → 3. De paso, `data-tool-step` vuelve a `TurnActivity` (ACT.1).
  Ejecutado por: claude-opus-5-5 · revisión qa: 3 P2 corregidos
  Sin delegación: fix chico del cerebro
- [x] **USO.9 — El dashboard se cae si un transcript se borra mientras lee el estado de sesión.** (visto 2026-11-13
  verificando USO.8: `ENOENT stat …jsonl` en `scripts/session-status.ts:415`, rechazo sin `catch` en
  `handlers/session-status.ts`, el proceso sale con código 1) Gate en vivo: navegador, el dashboard real se cayó
  así; evidencia y tests en `docs/done/evidence/USO.9-live.json`. mtime tolerante (`transcriptMtime`) y
  `void refresh().catch`. Tests nuevos en `session-status.test.ts`.
  Ejecutado por: gpt-6-luna · Spec: docs/specs/USO.9.md
- [x] **USO.10 — El Chat no tiene proyecto: conversa, no toca Dev.** (Carlos 2026-11-13: escribió un pedido de cambios
  en el Chat y casi creó tareas sobre OrchestOS; GO al plan) New chat ligaba cada chat al proyecto activo en modo
  `code`. Hecho: chats del Chat sin proyecto (cwd aislado, config global, sin tareas), botón "Open in Dev" (tool
  `open_in_dev`, solo CLI), Dev pinta tarjetas de tarea; los 7 ui-gates de tareas migrados a Dev y verdes; arreglos
  hallados por gates (carrera de envío tras Launch Agent, modo de permisos en el composer de Dev). Evidencia:
  `docs/done/evidence/USO.10-live.json`. qa (gpt-6.1-sol): 3 pasadas, la última sin defectos.
  Gate en vivo: navegador y Playwright (7 ui-gates) — `docs/done/evidence/USO.10-live.json`.
  Texto visible: "Open in Dev" (botón de acción bajo la respuesta: un ícono solo no dice adónde lleva)
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.10.md
- [x] **USO.11 — El Chat investiga en la web y entrega documentos, como Claude Desktop.** (Carlos 2026-11-13, GO) Carpeta
  propia por chat que se conserva y tarjeta de archivo en el hilo; búsqueda web en los CLI que la soporten. Va
  después de USO.10. Hecho: `~/.orchestos/chats/<id>/` como cwd del chat general (se borra con la sesión);
  Claude con Write/Edit/WebSearch/WebFetch confinados por `--restricted`; Codex `workspace-write` en esa carpeta y
  `web_search: live`; tarjetas de archivo con Download; sin la fila "Orchestrator unassigned". qa (gpt-6.1-sol): 2
  pasadas, la última sin defectos.
  Gate en vivo: navegador (Claude y Codex reales) — `docs/done/evidence/USO.11-live.json`.
  Texto visible: "Download" (botón de la tarjeta de archivo: un ícono solo no dice que descarga)
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.11.md
- [x] **USO.12 — El borrador del composer se pierde al cambiar de pestaña.** (lo propuso el chat de Carlos como tarea,
  2026-11-13; sacada de `tasks.yaml` por USO.10) Hecho: borrador por hilo en `lib/composer-drafts.ts` (memoria +
  sessionStorage), sobrevive a cambiar de vista/pestaña y a recargar; lo escrito en "new" durante Launch Agent pasa
  a la sesión creada. Límite anotado: varias pestañas "new" del mismo proyecto comparten borrador. qa (gpt-6.1-sol).
  Gate en vivo: navegador y Playwright (`chat-roles`) — `docs/done/evidence/USO.12-live.json`.
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.12.md
- [x] **USO.13 — Menús y tooltips flotantes no siguen el tema elegido.** (Carlos 2026-11-14, captura del menú "New
  session agent" en azul `#0e1320` con tema oscuro) Causa: `data-theme` solo va en el `<div>` de `App.tsx:1979`; lo
  montado en `body` por portal cae en `:root` = `orchestos` (`index.css:51-53`). Hecho: el efecto que guarda el tema
  también lo pone en `document.documentElement`; el menú sale `#121215` con `carbon`. qa (gpt-6.1-sol): sin defectos.
  Gate en vivo: navegador — `docs/done/evidence/USO.13-live.json`.
  Sin delegación: fix chico de dos líneas en `App.tsx`, revisado por qa de otro proveedor
- [x] **USO.14 — Tooltips con look de shadcn en toda la app.** (Carlos 2026-11-14, GO a migrar todos) Hecho: los
  `title=` nativos de `src/dashboard/app/src` pasan al `Tooltip` de `components/ui/tooltip.tsx` (Radix) bajo un solo
  `TooltipProvider`; `aria-label` solo en controles de ícono (qa: en botones con texto cambiaba su nombre accesible);
  quedan como `title` solo las props de encabezado de componentes. Gates al día: selectores por `aria-label`,
  `[data-theme]` → `div[data-theme]` (dos elementos desde USO.13), divisor de USO.4 en `shell-look`.
  qa (gpt-6.1-sol): 2 pasadas, hallazgos corregidos. 11 ui-gates rojos fallan igual sin USO.14 (`089e9ba7`): USO.15.
  Gate en vivo: navegador y Playwright (`thread-states` 311/311, 4 temas) — `docs/done/evidence/USO.14-live.json`.
  Texto visible: "Stop this agent?", "(diff)", "Unsaved", "Files", "Diff", "History", "Aa", "Approval", "Terminal", "Plan" (textos existentes que solo cambiaron de línea al envolverlos en Tooltip)
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.14.md
- [x] **USO.15 — 11 ui-gates rojos previos a USO.14.** (visto 2026-11-14 al verificar USO.14; fallan igual en
  `089e9ba7`) `shell-look` (logos de filas de Chat), `chat-context`, `chat-continuity`, `chat-readonly-shell`,
  `chat-settings`, `chat-stop`, `chat-streaming`, `composer-picker`, `notifications`, `text-sweep`, `usage-bar`.
  Hecho: 9 gates desfasados por USO.10 (Chat sin proyecto: scope `?project=none`, lo de proyecto se prueba en Dev),
  `usage-bar` acepta `no-store` (USO.2) y abre tooltips Radix con `focus()`. Dos productos rotos por USO.10: en Chat
  las notificaciones nunca se activaban (`ready` comparaba `null` con el proyecto) y al cambiar de modo se perdían los
  hilos del otro scope (`lib/attention-threads.ts`, el hook sondea Chat general y proyecto); el Chat general no
  guardaba ni reanudaba la sesión nativa de Claude y reenviaba el transcript cada turno (`decideClaudeResume`).
  Gate en vivo: Playwright (11 ui-gates, `gate:evidence`, todos PASS) — `docs/done/evidence/USO.15-live.json`.
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.15.md
- [x] **USO.17 — Hora y copia completa de las respuestas en Chat y Dev.** (Carlos, 2026-11-16)
  El navegador confirmó que el hover del asistente omite la hora. En Dev el botón puede copiar el texto persistido
  aunque la respuesta visible provenga de otra fuente o esté más completa. Mostrar la hora real cuando exista y copiar
  todo el Markdown de la respuesta visible. Verificar hora, hover y portapapeles en ambos modos.
  Texto visible: hora de la respuesta al pasar el cursor, con el formato que ya usa el mensaje del usuario.
  Hecho: `ChatMessage` muestra `time` también en el asistente; Chat y Dev copian el Markdown visible
  (`assistantCopyTarget` ya no prefiere el texto persistido) y ocultan Copy sin respuesta. Revisión: el cerebro.
  Gate en vivo: navegador interno en dashboard aislado (`gate:evidence uso17-uso18-final`), hora y portapapeles exacto en Chat y Dev — `docs/done/evidence/USO.17-live.json`.
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.17.md
- [x] **USO.18 — Mostrar fallos de los modelos en Chat y Dev.** (Carlos, 2026-11-16)
  Claude devolvió `rate_limit` con `is_error: true` y texto de límite de cinco horas. Dev omite los avisos del turno
  y descarta errores de envío. Las excepciones de Ollama y API salen sin aviso estructurado. Mostrar el fallo real,
  persistirlo con el turno cuando exista y conservar el detalle redactado. Verificar cuota de Claude y fallo local/API.
  Texto visible: el aviso existente de límite o fallo del proveedor y sus detalles. Un icono no explica cómo proceder.
  Hecho: `claudeFailureKind` usa el texto del resultado (límite de 5 h → cuota); Chat API/Ollama persiste el
  fallo como aviso del turno con detalle redactado (`finishModelFailure`, `handlers/chat.ts`); Dev muestra los avisos
  del turno y el error de envío. Revisión: el cerebro.
  Gate en vivo: navegador interno en dashboard aislado (`gate:evidence uso17-uso18-final`), fallo de Ollama real, fallo previo a la ejecución de Claude y fixture de cuota con salida real del CLI — `docs/done/evidence/USO.18-live.json`.
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.18.md
- [x] **USO.40 — Un solo selector para lanzar agentes, con búsqueda y colores del tema.** (Carlos, 2026-11-23)
  El modal "Launch Agent" del proyecto y el menú "+" de pestañas de Dev eran dos caminos; el modal fijaba colores
  fuera del tema (`bg-black/70`, `text-zinc-950`). Ahora ambos abren `components/common/AgentLauncher.tsx`: búsqueda
  con foco al abrir, lista con logo y nombre, no instalados atenuados con `Not installed`/`Setup required`,
  flechas/Enter/Esc y "Agent settings…" (Settings › Providers). La lista sale de `/api/system/executor-modes` +
  `/api/chat/cli-models` (`agent-launcher.ts`), sin listas fijas; solo tokens del tema. El arranque no cambia
  (`onCreateAgentInProject`, `devSessionAction`). El modal de nuevo chat sigue igual, con los dos colores pasados a
  tokens. 20 flujos `ui:gate` adaptados al clic en la opción; flujo nuevo `agent-launcher`.
  Gates del cerebro: typecheck 0, lint 0, `agent-launcher.test.ts` 4/0, `test:coverage` 3194/0;
  `ui:gate read-boundary` 7/7 y `composer-picker` 11/11. `dev-session-tabs` y `project-isolation` ya fallaban en
  `HEAD` cb5620de sin estos cambios (comprobado en worktree temporal): no son de este ítem.
  Texto visible: `Search agents…` (placeholder: dice qué filtra el campo), `Agent settings…` (destino del acceso;
  un engranaje solo se confunde con los Settings generales), `Not installed` y `Setup required` (por qué la fila
  está atenuada; un ícono no explica cómo proceder).
  Gate en vivo: navegador Playwright contra el dashboard real, `docs/done/evidence/USO.40-live.json` (`ui:gate agent-launcher` 21/21 bajo `gate:evidence`).
  Comprueba filtrado, teclado, fila no instalada inerte, Settings y fondo = `--app-surface` en `orchestos` y `light`,
  desde pestañas y sidebar. Capturas miradas.
  Ejecutado por: gpt-6.1-sol (criterio, 2 rondas) · Spec: docs/specs/USO.40.md
- [x] **USO.42 — En el selector de agentes, los instalados primero.** (Carlos, 2026-11-23, al aprobar USO.40)
  `buildLaunchOptions` (`components/common/agent-launcher.ts`) ordena instalados (incluye `Setup required`) antes que
  `Not installed`, con un segundo `sort` estable: se conservan el orden y el último usado dentro de cada grupo; un no
  instalado usado por última vez no sube. Test de orden en `agent-launcher.test.ts` (5/0). El flujo leía el
  placeholder del composer aún en `Loading models…` (medido en vivo) y ahora espera `Message <agente>`.
  Gates del cerebro: typecheck 0, `test:coverage` 3194/1 (`aud22-processes` por carga en paralelo; solo 10/0),
  revisión `qa`: sin defectos.
  Gate en vivo: navegador Playwright contra el dashboard real, `docs/done/evidence/USO.42-live.json` (`ui:gate agent-launcher` 21/21 bajo `gate:evidence`).
  Ejecutado por: claude-opus-5-5 (fix chico) + gpt-6-luna (mecanico, tests y flujo) · Spec: docs/specs/USO.42.md
- [x] **USO.43 — El dashboard sirve un bundle de UI viejo tras `git pull`.** (Carlos, 2026-11-23)
  `bun run src/dashboard/server.ts` servía `src/dashboard/app/dist` sin mirar si correspondía al código (bundle del
  21-11 tras traer USO.40/42); `orchestos dashboard` solo construía si faltaba. Al arrancar, ambos entrypoints
  reconstruyen si el bundle falta o es más viejo que `src/dashboard/app` o `scripts/build-app.ts`; si el build falla,
  aviso en terminal y banner en la página con el comando. `ui:gate` ya construye antes: no cambia.
  Hecho: `src/dashboard/ui-bundle.ts` (`ensureFreshUiBundle` compara mtimes de `dist/main.js` contra las fuentes,
  `withUiBundleWarning` inyecta el banner tras `<body>`), llamado desde `server.ts` (`import.meta.main`) y
  `cli.ts dashboard`. Tests con build inyectado: ausente, viejo, al día, `dist/` ignorado, fallo + banner (10/0).
  Gates del cerebro: typecheck 0, lint 0, `test:coverage` 3205/0.
  Gate en vivo: `bun run src/dashboard/server.ts` con fuente tocada, con build roto y al día — `docs/done/evidence/USO.43-live.log`.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.43.md
- [x] **USO.49 — Una tarea rechazada por QA queda `pending` sin reintentarse ni botón.** (Carlos, 2026-11-23, uso real
  en `Agro`, `chat-88da5540` retry 1/3) Causa: el chat lanza `task run <root> --id <id>` (`tasks.ts:393`) y la rama
  `--id` de `src/cli.ts:1414` ejecuta un solo intento; el loop de reintentos solo existe en `--all` y en
  `graph-runner.ts:442`. La tarjeta muestra "attempt 1/3" pero el botón solo aparece si `interrupted`
  (`TaskCard.tsx:519`). Alcance: `--id` reintenta hasta `MAX_RETRIES`; botón Retry en tarjetas `failed` no
  interrumpidas; reintento manual de una tarea agotada reinicia `retry_count`.
  Hecho: `--id` repite `executeTask` mientras devuelva `retry` (tope `MAX_RETRIES + 1`); `launchTask` pone
  `retry_count: 0` si la tarea estaba `failed` o `failed_permanent`; TaskCard muestra `Retry` en tarjetas `failed` no
  interrumpidas (`Resume` sigue para las interrumpidas).
  Gates: tsc 0, lint 0, `aud21-task-execution` + `handlers/tasks` 26/0 (test nuevo: QA falla, reintenta y pasa en una
  sola invocación). Revisión `qa`: 1 P2 (`failed_permanent` no reiniciaba el contador), corregido.
  Gate en vivo: navegador (Playwright) `docs/done/evidence/USO.49-live.json` — `chat-retry-report` 30/30: agota
  3/3 solo, Retry reinicia el contador y termina done. Una corrida previa cayó en Commit & Run por
  `SQLITE_IOERR_VNODE` (no reproducido; anotado en NEXT.md).
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.49.md
- [x] **USO.50 — QA rechaza un dato "no verificado" honesto.** (Carlos, 2026-11-23) Causa: `qa.ts:120-132` y
  `254-278` solo admiten pass/fail con evidencia literal. Alcance: criterio `unverified` con motivo, aceptado solo
  si depende de algo fuera de los archivos escritos; veredicto falla solo si un criterio queda contradicho; aprobado
  con aviso visible "N sin verificar".
  Hecho: criterio `unverified` (solo con `pass:true` y evidencia literal real; nunca salva un fallo); el juez lo usa
  para hechos externos marcados "no verificado" con motivo; reason `(N unverified)`, QA Assertions `Unverified — …`,
  titular del reporte `· N unverified`. Gate `qa-negative` actualizado al reintento automático de USO.49.
  Gates: tsc 0, biome 0, qa-core/projects/runs/task-report 77/0.
  Gate en vivo: navegador (Playwright) `docs/done/evidence/USO.50-live.json` — `qa-negative` 26/26; el caso
  `unverified` en vivo no se ejercitó (cubierto por unitarios).
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.50.md
- [x] **USO.51 — El chat no puede leer una ruta que el usuario le da fuera del proyecto.** (Carlos, 2026-11-23, Agro
  no leyó `~/Projects/MemoriesMD`; aclarado 2026-11-27) Si el usuario escribe una ruta en el chat del proyecto, el
  agente la puede leer, nunca escribir; sin Settings ni lista de carpetas (en Orca funciona). Causa: Claude va con
  `--restricted` y un solo `--add-dir` (`external.ts:487-545`); el prompt aislado prohíbe "private vaults"
  (`cli-registry.ts:89`). Alcance: rutas del mensaje e historial → `--add-dir` (el chat solo tiene Read/Glob/Grep) y
  línea en el prompt; no en `/cut` ni sesión general. Gate: extender `ui:gate read-boundary` (la ruta nombrada se lee,
  otra no nombrada sigue bloqueada). Antes (2026-11-26): lista por proyecto en Settings + botón "Autorizar carpeta",
  descartado por Carlos.
  Hecho: `userReadDirsForTurn` (`src/run/user-read-paths.ts`) toma solo lo tecleado por el usuario (mensaje +
  historial; nunca adjuntos), carpeta del archivo, sin `/`, home ni el propio proyecto, máx. 10 → `--add-dir` en
  Claude (no `/cut` ni sesión general) y línea en el prompt; `cli-registry.ts:89` permite rutas nombradas, nunca
  modificarlas. Runner de ui:gate: escribe `result.json` aunque una espera huérfana rechace; 28 flujos usan el
  compositor visible. Gates: tsc 0, 55/0, biome 0.
  Gate en vivo: navegador (Playwright) `docs/done/evidence/USO.51-live.json` — Claude 7/7; turno de Codex no
  verificado (compositor vacío en pestaña nueva → USO.41).
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.51.md
- [x] **USO.48 — En Dev, el effort elegido en el composer vuelve a `medium`.** (Carlos, 2026-11-23, uso real)
  Esperado: cambio el effort en una sesión, me voy a otra vista/sesión, regreso y sigue donde lo dejé.
  Causa: USO.44 hace que `defaultEffort` sea siempre el de routing y el `useEffect` de defaults
  (`AgentComposer.tsx`) lo reaplica en cada recarga de sesiones o remontaje; la elección manual no se guardaba.
  Hecho: effort manual por hilo en localStorage (`composer-drafts.ts` `read/write/moveComposerEffort`); el composer
  lo prefiere sobre el default y reacciona al cambio de hilo; la pestaña nueva lo pasa a la sesión que crea (lanzar
  agente o enviar directo, hallazgo de `qa`) y vuelve a routing. Sin elección manual, sigue el routing (USO.44 intacto).
  Gates: tsc 0, lint 0, tests composer/projects 45/0. Revisión `qa`: 1 P1 (envío directo desde pestaña nueva), corregido.
  Gate en vivo: navegador Playwright, `ui:gate dev-routing-effort` 9/9 — `docs/done/evidence/USO.48-live.json`
  (high se mantiene al ir a Chat y volver y tras recargar; pestaña nueva con high → sesión creada en high; la
  siguiente pestaña nueva vuelve a medium).
  Ejecutado por: claude-opus-5-5 (fix chico) + gpt-6-luna (mecanico, gate)
- [x] **USO.47 — Pedir una tarea desde el chat de un proyecto nuevo no arranca nada, sin aviso útil.** (Carlos,
  2026-11-23, uso real en `Agro`, proyecto sin git) Causa en la base: el turno de las 10:35 llamó `create_task`, el
  servidor MCP respondió "propuesta recibida" y al cerrar el turno `buildNaturalDraft` lanzó `RoleUnassignedError`
  (el proyecto no tiene `orchestos.config.yaml` ni hay config global: ningún rol asignado). El único rastro fue la
  línea `⚠ Could not auto-create the task…` al final del mensaje; el agente no la vio (el CLI reanuda su propio
  historial) y le dijo a Carlos que la tarea arrancaría. Segunda causa, vista en el gate en vivo con roles asignados:
  sin `.git` el run cae a `cwd` (`sandbox-policy.ts:95`) y los motores CLI se niegan a correr ahí (`codex engine
  requires worktree sandbox mode…`), así que la tarea se crea y falla al instante. Alcance: `create_task` falla en la
  llamada con el error real y qué hacer (roles faltantes; proyecto sin git con ejecutor CLI); aviso "Initialize git"
  en el chat de un proyecto sin git (`POST /api/projects/:id/git-init`, sin tocar `git config`); herramientas
  `list_tasks` y `get_task_status` de solo lectura (IDEAS `#77`); el prompt las nombra.
  Hecho: `taskCreationBlocker` (`src/config/load.ts`; roles, regla efectiva y git según el agente que correría la
  tarea) usado por `create_task` MCP/API y por `settleTaskIntent`; `src/mcp/task-status.ts` (runs solo del proyecto
  registrado); `POST /api/projects/:id/git-init` (sin `git config`; secretos a `.git/info/exclude` e informados; 422
  si ya hay secretos preparados); `ProjectGitNotice` en Chat y en el composer de Dev; flujo
  `scripts/ui-gate/flows/chat-task-roles.mjs`; `#77` sale de `IDEAS.md`.
  Gates del cerebro: typecheck 0, lint 0 errores, 565/0 en `src/mcp src/chat src/dashboard/__tests__` y componentes.
  Revisión `qa` (Sol), 4 rondas: runs de otros proyectos, Executor con reglas, regla `api` sin modelo y secretos en
  git-init — todos cerrados; la ronda 4 no deja defectos tras el último arreglo (revisado por el cerebro).
  Texto visible: "This folder is not a git repository. Agents need git to run tasks.", "Initialize git", "Git initialized. Not committed (may contain secrets):" (aviso y acción que ningún ícono explica: qué falta, qué hace el botón y qué archivos quedaron fuera del commit)
  Gate en vivo: navegador Playwright contra el dashboard real, `docs/done/evidence/USO.47-live.json`
  (`ui:gate chat-task-roles` bajo `gate:evidence`): sin roles → error real en el chat y sin tarea; oferta "Initialize git"
  visible; sin git → error real; tras inicializar, la tarea arranca, termina `done` y existe el archivo; el agente
  respondió con el estado real y el turno registró `get_task_status`. Dos aserciones del flujo (texto "Run requested"
  y el id en la respuesta) se relajaron después y no se re-corrió: por orden de Carlos, la prueba visual final la hace
  él. `chat-followup-task` pasó 9/9 en la primera corrida y luego falló 2 veces antes de enviar (hidratación de la
  pestaña, flujo existente, sin cambios de este ítem).
  Ejecutado por: gpt-6-luna (mecanico: herramientas, tests, flujo y arreglos) + gpt-6.1-sol (criterio: git) +
  claude-opus-5-5 (`taskCreationBlocker` inicial y montaje en Dev, fixes chicos) · Specs: docs/specs/USO.47*.md (borrados al cerrar)
- [x] **USO.44 — El composer de Dev no respeta el effort de Model routing.** (Carlos, 2026-11-23, uso real)
  Aclarado por Carlos: en Dev el effort vuelve a (o arranca en) `high` con `medium` en Model routing; no es el clic.
  Causa: sesión real de Agro con 4 turnos `effort: high`; el routing `medium` se guardó después. Sin routing el
  composer caía al `'high'` fijo (`AgentComposer.tsx`); con routing, `mapSessionToAgent` (`api/projects.ts`) solo lo
  aplicaba a sesiones sin `lastModel` y luego repetía `lastEffort`. Hecho: el effort de routing gana siempre para el
  agente del orquestador (el modelo conserva su regla); sin effort conocido el composer no envía ninguno y el
  servidor usa el de routing. Tests: `projects.test.ts`, `AgentComposer.test.ts`, `chat-queue.test.ts` (continuación
  con el effort de routing). `test:coverage` 3203/5: los 5 son timeouts por carga, sus archivos solos 34/0.
  Revisión: `qa` sin defectos; el cerebro leyó el diff de `criterio`.
  Gate en vivo: navegador Playwright, `ui:gate dev-routing-effort` 5/5 — `docs/done/evidence/USO.44-live.json`
  (sesión existente con turno `high` → composer `· medium`, clics fuera, POST y spawn `medium`, pestaña nueva `medium`).
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico, test) · Spec: docs/specs/USO.44.md
- [x] **USO.45 — Copiar una respuesta no copia el markdown completo.** (Carlos, 2026-11-23, uso real)
  Causa: Copy copiaba `answerText` (solo lo posterior a la última herramienta). Mensaje real 735 (informe con
  títulos y listas → `propose_lesson` → cierre): 3084 chars guardados, Copy daba 639. Hecho: `answerCopyText`
  (`thread/activity.ts`) entrega el turno entero en Chat y Dev (lo visible si lo persistido es más corto; las
  tarjetas de tarea siguen copiando su texto). Test en `activity.test.ts`. Revisión `qa`: sin defectos.
  Gate en vivo: navegador Playwright, `ui:gate chat-answer-actions` 6/6 — `docs/done/evidence/USO.45-live.json`
  (bajo `gate:evidence uso45-uso46`; antes del fix: Copy 79/1242 chars).
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.45.md
- [x] **USO.46 — El texto de las respuestas del chat no se puede seleccionar con el mouse.** (Carlos, 2026-11-23, uso real)
  Causa: en Dev, `TurnActivity` (texto intermedio del turno, p. ej. el informe del 735) cuelga de
  `main.select-none` sin `select-text`; la respuesta en vivo sin pasos del Chat tampoco. Hecho: `select-text`
  en la raíz de `TurnActivity` y en la respuesta en vivo. Test `TurnActivity.test.ts`. Revisión `qa`: sin defectos.
  Gate en vivo: navegador Playwright, `chat-answer-actions` — `docs/done/evidence/USO.45-live.json`
  (arrastre título → lista en Chat y Dev; antes del fix Dev seleccionaba `""`).
  Ejecutado por: gpt-6-luna (mecanico) + gpt-6.1-sol (criterio, test) · Spec: docs/specs/USO.45.md
- [x] **USO.41 — `ui:gate dev-session-tabs` y `project-isolation` rojos en `HEAD`.** (visto en USO.40, 2026-11-23)
  Ambos fallan en cb5620de sin cambios: `dev-session-tabs` espera `[data-thread-id]` en Chat (`reloadChat`,
  `flows/dev-session-tabs.mjs:149-153`) y desde USO.10 el Chat no lista sesiones de proyecto; `project-isolation`
  muere con `page.waitForResponse: Target page … closed`. Las nocturnas están en pausa (CI.85), por eso nadie lo vio.
  2026-11-27: el runner ya no pierde el error por la espera huérfana (USO.51) y los flujos usan el compositor
  visible. Nuevo síntoma en `read-boundary`: en la pestaña nueva de Codex el compositor visible queda vacío tras
  `fill` y Send sigue disabled (`ui-gate-81922/read-boundary/failure.png`) — ¿borrador que se resetea al crear la
  sesión (`composer-drafts.ts`, USO.48)? Diagnosticar si es producto antes de tocar el flujo.
  Hecho: era producto. Al lanzar una sesión, `App.tsx` activaba la pestaña antes de `listProjects()`; en ese hueco
  `activeAgent` era null y el compositor escribía en `new:<proyecto>`, y lo escrito se perdía. Ahora la lista llega
  antes de activar la pestaña (`handleCreateAgentInProject` y `handleDevSendMessage`). Gates: esperan la pestaña
  activa antes de escribir (8 flujos; los que no tienen el id de sesión quedan para la nocturna);
  `dev-session-tabs` ya no espera `[data-thread-id]` en Chat y espera el spinner por sondeo. Sin test unitario: no
  hay arnés de `App.tsx`. Revisión `qa`: sin defectos.
  Gate en vivo: navegador Playwright, `read-boundary` 9/9, `project-isolation` 14/14, `dev-session-tabs` 50/50 — `docs/done/evidence/USO.41-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico) · Spec: docs/specs/USO.41.md
- [x] **USO.52 — Una salida declarada faltante no revierte lo que el ejecutor sí escribió.** (propuesto 2026-11-23;
  entra 2026-11-27 por el criterio de Carlos "un control guía y verifica, no bloquea sin salida", `NEXT.md` § Pausa)
  Hoy el fallo descarta el trabajo hecho; debe quedar visible como parcial y reintentable.
  Hecho: con Orca como vara (no revierte), `output_missing` conserva lo escrito (`harness.ts` ~664): con worktree lo
  integra como commit parcial con `commit_sha`/`commit_base_sha` (Revert funciona); sin worktree no restaura. El
  reintento cuenta lo conservado por intentos anteriores si sigue en disco; un output preexistente sin tocar sigue
  faltando. Los demás fallos siguen revirtiendo. Tests en `harness-evidence.test.ts`; `test:coverage` 3284/0.
  Revisión qa (Codex) encontró P1/P2 en el primer diff; corregidos por `criterio`. Sin gate en vivo (harness, sin UI).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (fix inicial) · Spec: docs/specs/USO.52.md
- [x] **USO.55 — QA rechaza "Commit & Run" sin evidencia del conjunto real de rutas.** (ui-gate `chat-retry-report`,
  2026-11-28, Mac despierto, 2 intentos) QA recibe contenidos pero no la lista mecánica de rutas modificadas
  (`src/run/qa.ts:107`) y rechaza justo esa exclusividad; también hay un rechazo por línea vacía. Criterio de Carlos:
  QA rechaza solo lo que la evidencia contradice → darle la comprobación mecánica de scope (`qa.ts:151`).
  Hecho: dos causas de presentación. (1) `filesBlock` sumaba `\n` a un contenido que ya terminaba en salto: QA veía
  una línea vacía falsa; ya no. (2) Con worktree, el harness pasa a QA las rutas cambiadas según git, ya validadas
  contra los outputs (`qaChangedPaths`, `harness.ts`); QA las recibe como bloque "Mechanical scope check" citable con
  `file: "<scope-check>"` (`qa.ts`). Revisión qa (Codex): P2 colisión con un archivo real `scope-check` → nombre no
  válido como ruta y sin pisar un archivo escrito. Test en `qa-core.test.ts`.
  Gate en vivo: navegador Playwright: ui:gate chat-retry-report 34/34 — `docs/done/evidence/USO.55-live.json`
  Ejecutado por: claude-opus-5-5 + gpt-6.1 (mecanico, test) · Spec: docs/specs/USO.55.md
- [x] **USO.56 — Buscar archivo (Go to file) da 404 y descarta toda la búsqueda.** (ui-gate `keybindings`,
  2026-11-28) La captura muestra 404; `src/dashboard/app/src/api/explorer.ts:106` descarta todo ante una lectura
  fallida. Diagnóstico pendiente: instrumentar URL/proyecto/cuerpo (`explorer.ts:25`) y luego arreglar.
  Hecho: intermitente (instrumentado, pasó 2/2 en vivo); el recorrido entraba en carpetas ignoradas por git que
  aparecen y desaparecen, y un solo 404 tiraba la búsqueda. Ahora, como Quick Open, no entra en carpetas ignoradas; una
  subcarpeta con 404 se salta (raíz, abort y otros códigos siguen fallando); el error muestra motivo del servidor y
  ruta (`explorer.ts`). Revisión qa (Codex): P2 tragaba 500/401 → solo 404. Tests en `AgentComposer.test.ts`.
  Gate en vivo: navegador Playwright: ui:gate keybindings 43/43 — `docs/done/evidence/USO.56-live.json`
  Ejecutado por: claude-opus-5-5 + gpt-6.1 (mecanico, test) · Spec: docs/specs/USO.56.md
- [x] **USO.57 — La X para cerrar una sesión de Dev queda tapada por el tooltip del nombre.** (ui-gate
  `chat-settings`, 2026-11-28) Al pasar el mouse por la fila, el tooltip del nombre cubría la X de "Close agent".
  Hecho: el tooltip envuelve la fila entera (`ShellSidebar.tsx`) y su contenido no captura el puntero
  (`components/ui/tooltip.tsx`, `pointer-events-none`; los 91 tooltips son solo texto). Captura `close-agent-hover`:
  X visible y tooltip fuera de la barra.
  Gate en vivo: navegador Playwright: ui:gate chat-settings 19/19 — `docs/done/evidence/USO.57-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 · Spec: docs/specs/RUN.3.4-gates.md
- [x] **USO.58 — Remember desapareció de las respuestas al mover los chats con proyecto a Dev.** (ui-gate `lessons`,
  2026-11-28; regresión de USO.10 `8537462f`: Chat quedó sin proyecto y Dev no tenía la acción)
  Hecho: botón Remember junto a Copy en las respuestas de Dev con proyecto (`OrchestDevWorkspace.tsx`), reutiliza
  `RememberDialog`; mismo estilo que Copy. Captura no revisada a mano (la carpeta del run se limpió).
  Gate en vivo: navegador Playwright: ui:gate lessons 18/18 — `docs/done/evidence/USO.58-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/RUN.3.4-gates.md
- [x] **USO.61 — El contrato de outputs mata trabajo correcto; OrchestOS debe guiar, no descartar.** (Carlos,
  2026-11-30; espera GO al mapa) Tarea `chat-a61973a1…` en Demo Agro, 2 intentos: (1) `ccc81b34` `output_missing`: el
  chat declaró 15 archivos y el agente no tocó 7 que ya estaban bien (README, NotFound, Despiece3D…) → fallo
  (`harness.ts:670-718`); (2) `eeea58d6` `contract`: build y 4 tests verdes según el ejecutor, pero `npm run build` dejó
  `dist/` (el proyecto no tiene `.gitignore`) → `CONTRACT VIOLATION` (`harness.ts:585-598`). Causa raíz: los outputs son
  una lista blanca exacta fijada antes de codificar, que exige tocar cada archivo y mata cualquier escritura extra; cada
  arreglo previo fue una excepción más (node_modules Mes 26, host tooling BB.5, lockfile USO.60) y `dist/` es la
  siguiente. Un ADE (Orca, Cursor, Claude Code) no tiene esa lista: el agente edita, corre build/tests, itera con el
  error en la misma sesión y el humano revisa el diff. Mapa propuesto en el chat del 2026-11-30: outputs pasan a zona
  esperada (aviso, no veto), límite duro solo en rutas protegidas, `.gitignore` por stack al inicializar, checks del
  proyecto como verificación mecánica, fallo → corrección en la misma sesión, el trabajo nunca se descarta.
  Contraste con referencias (2026-11-30, `gh api`): Orca (`docs/site/.../review/annotate-ai-diff.mdx`) = worktree libre
  + revisión del diff con notas que vuelven al agente; T3 (`skills/t3-workflows/SKILL.md`) = flujo durable, el agente
  entrega `returns` con esquema, si no cumple se le pide corregir 2 veces en el mismo hilo y luego se pausa para una
  persona (nunca se descarta); Claude Code = permisos por acción (PreToolUse) y hook Stop que devuelve el error al
  agente. Ninguno usa lista blanca de archivos. MonoCode sin fuente pública verificada.
  **Fase A hecha (2026-11-30):** outputs efectivos = declarados ∪ cambiados (`src/run/effective-outputs.ts`); solo
  `.git/`, `.orchestos/`, `orchestos.config.yaml` bloquean; artefactos de build fuera; declarado sin tocar no falla
  (QA lo ve como dato); `no changes` sí falla; merge acepta commits del agente (`reset --soft` al fork point); prompt
  CLI = guía + correr build/tests (`taskScopeLines`). qa: 4 defectos (binarios corrompidos, "antes" en modo cwd,
  ocultos descartados, borrados ignorados) corregidos. Tests: 3314/0. Falta: fase B (`docs/specs/USO.61-B.md`) y
  gate en vivo en Demo Agro.
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico) · revisión qa: 4 defectos, corregidos
  **Fase B hecha (2026-11-30):** fallo de checks/QA conserva worktree y rama (`task.resume`); el reintento reabre el
  worktree y reanuda la sesión (`codex exec resume`, `claude --resume`) con un mensaje corto de corrección
  (`retry-prompt.ts`); si no puede, sesión nueva sobre los archivos conservados. `failed_permanent` conserva el
  trabajo; botón **Apply** en la tarjeta de tarea del chat (`POST /tasks/:id/apply`). qa: 3 defectos (Apply en rama
  equivocada, bloqueo por contexto borraba `resume`, borrar tarea dejaba worktree) corregidos, con test cada uno (el
  primer ejecutor se colgó 30 min; B3 cerró tests + `parseJson` en `codex.ts`). Tests: tsc ×2 + 99/99 afectados; suite completa 3322/0 antes
  de B2. Límite: opencode/generic-cli/app-server con aprobaciones abren sesión nueva. Falta: gate en vivo en Demo Agro.
  Ejecutado por: gpt-6.1-sol (criterio) · revisión qa: 3 defectos, corregidos
  Cierre (2026-12-01): hijos USO.61.1, .2 y .3 hechos; en Demo Agro la tarea `chat-2a2daa02` terminó `done` y `main`
  compila y pasa sus tests.
  Sin delegación: cierre del padre, el código vive en los hijos.
- [x] **USO.61.1 — Botón Apply de una tarea con el trabajo conservado.** (fase B de USO.61, 2026-11-30) La tarjeta de
  tarea del chat muestra **Apply** junto a **Retry** cuando la tarea agotó intentos con worktree conservado; aplica el
  trabajo en la rama base y desaparece tras recargar.
  Gate en vivo: navegador real (Chromium, Playwright) sobre el dashboard, `POST /api/tasks/:id/apply`, persistencia y
  recarga revisadas con captura — `docs/done/evidence/USO.61-live.json`.
  Texto visible: `Apply` — acción con consecuencia (mergea trabajo que QA reprobó); un ícono solo junto a Retry no
  distingue las dos acciones.
  Ejecutado por: gpt-6.1-sol (criterio)
- [x] **USO.61.2 — Los checks por defecto usan los scripts del proyecto.** (2026-12-01, gate en vivo de USO.61) El
  Retry de `chat-2a2daa02…` reanudó la sesión de Codex (`exec resume`) y corrigió `src/main.tsx`; `npm run build` y
  `npm test` pasan a mano, pero la tarea falló: los checks por defecto son `bunx tsc` y `bun test`
  (`src/run/checks.ts:80`), no los scripts del proyecto, y el juez QA no los acepta como prueba.
  Hecho: `projectScriptChecksFor` (`checks.ts`) usa `build`/`test` de `package.json` con el gestor del lockfile
  (bun/pnpm/yarn/npm) en vez de `bunx tsc`/`bun test`; sin scripts, lo de antes; los checks corren con `CI=1`. Diff de
  Sol leído por el cerebro. Tests: 48 del ítem, suite 3359/0. En vivo, el Retry pasó checks y QA y llegó al merge, que
  chocó con otra tarea ya mergeada → USO.61.3.
  Gate en vivo: dashboard de Carlos (4242) con el código nuevo, Retry de la tarea real chat-2a2daa02 en Demo Agro por el
  endpoint del botón: checks npm run build/test y juez QA pasan; no es cambio de UI, no aplica navegador
  — `docs/done/evidence/USO.61.2-live.json`
  Ejecutado por: gpt-6-sol (criterio) · Spec: docs/specs/USO.61.2.md
- [x] **USO.61.3 — Un conflicto al mergear deja el worktree a mitad de rebase.** (2026-12-01, gate de USO.61.2) Si
  `merge --ff-only` y `rebase` fallan (`src/run/sandbox.ts:410-418`; también el rebase previo al squash, `:396`), el
  worktree queda en "rebase in progress" y el error sale como `unexpected` con "Resolve in …" para un humano; el
  siguiente Retry parte de un worktree roto. Caso real: `chat-2a2daa02` vs `chat-113ba5dd` (ya en `main`, `404c4e3`)
  en `.gitignore`, `src/lib/pedido.test.ts`, `src/main.tsx`; rebase abortado a mano. Antes: falta decidir cómo
  vuelve el conflicto al agente. Decidido (Carlos, 2026-12-01): vuelve al agente con marcadores de conflicto en los
  archivos; spec `docs/specs/USO.61.3.md`.
  Hecho: si el rebase choca, se aborta y la base se mezcla en el worktree; con conflictos → `MergeConflictError`
  (`failure_kind: merge_conflict`, etiqueta "Merge conflict") con los archivos y la sesión conservados, y el reintento
  le pide al agente resolver los marcadores sin git; marcadores pendientes fallan antes de checks; merge limpio se
  commitea y sigue (evita el bucle cuando `main` avanza por `tasks.yaml`). Diff de Sol leído por el cerebro (2
  vueltas: textos de etiqueta y bucle del merge limpio). Tests 31/31; en vivo, la tarea de Demo Agro terminó `done`.
  Gate en vivo: dashboard de Carlos (4242), Retry real de chat-2a2daa02 en Demo Agro por el endpoint del botón:
  conflicto vuelve al agente, lo resuelve, merge a main y tarea done; no es cambio de UI salvo la etiqueta, no aplica
  navegador — `docs/done/evidence/USO.61.3-live.json`
  Ejecutado por: gpt-6-sol (criterio) · Spec: docs/specs/USO.61.3.md
  Gate en vivo: navegador (Playwright headless) sobre el dashboard de Carlos (4242): Settings › Demo Agro › Runs muestra
  'Merge conflict'; Retry real de chat-2a2daa02: conflicto vuelve al agente, lo resuelve, merge a main y tarea done
  — `docs/done/evidence/USO.61.3-live.json`
- [x] **USO.62 — El worktree conservado bloquea su propio reintento.** (Carlos, 2026-11-30, Demo Agro) Tras USO.61-B la
  tarea `chat-2a2daa02…` falló un check (real: `src/main.tsx:2` usa `React.StrictMode` sin import), conservó su
  worktree, y el reintento se negó a arrancar: `uncommitted changes: .orchestos/` (`git status`: `?? .orchestos/`).
  `.orchestos/` es estado de OrchestOS: `listDirtyFiles` lo ignora y `git-exclude.ts` excluye `/.orchestos/worktrees/`.
  Hecho: `isOrchestosRuntimePath` en `sandbox-policy.ts` (ambos caminos de árbol sucio) + `/.orchestos/worktrees/` en
  `git-exclude.ts`. Tests: 21/21 en `sandbox-policy`/`git-exclude`. Falta: Retry en vivo de `chat-2a2daa02…`.
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.62.md · revisión: diff leído por el cerebro
- [x] **USO.63 — Nadie arranca el servidor de la app: el chat le pide a Carlos `npm install` / `npm run dev`.**
  (Carlos, 2026-11-30, Demo Agro) La tarea pasó, pero para verla el chat respondió que no puede ejecutar nada y le dio
  los comandos. Es fiel al diseño: el chat es solo lectura (`chat-context.ts:268`), las tareas corren en un worktree
  que se cierra, y USO.20 dejó "Fuera: servidor" — `preview_*` (`src/mcp/preview.ts:14`) solo abre una URL que ya
  exista. Choca con "back sin front no existe" y con Orca como vara. Orca (docs 2026-11-30, `orca.dev/docs/cli/reference`)
  no tiene botón ni detección de puerto: el agente abre una terminal persistente del worktree con
  `orca terminal split --command "npm run dev"` y luego `orca goto --url http://localhost:3000`. Propuesta (espera GO),
  igual que Orca: herramienta MCP que corre un comando en una terminal de Dev que sobrevive al turno y Carlos ve, y
  después `preview_navigate`. Botón Run con detección de puerto: aparte, si hace falta tras usarlo.
  2026-11-30: GO de Carlos. Spec: `docs/specs/USO.63.md`.
  Hecho: `run_in_terminal` (MCP → `POST /api/dev-processes` con el token del dashboard), `dev-processes.ts` (proceso
  gestionado, búfer 256 KB, tope 3, sin duplicar), WS `kind=process` que adjunta sin matar, pestaña de Dev con
  `Stop`/`Restart`/`Exited (<code>)` restaurada al recargar, `preview_navigate` reintenta 60 s y guarda la URL.
  Revisión del cerebro: 3 correcciones (token por `loadOrCreateDashboardToken`, oferta API condicionada, prompt por
  agente). Tests: 3332/0.
  Gate en vivo: navegador (Playwright headless), dashboard 4242 con Demo Agro — `docs/done/evidence/USO.63-live.json`. No probado: Restart,
  Windows, chat por API, Codex como agente del chat.
  Texto visible: `Stop`, `Restart`, `Exited (<code>)`; etiqueta de pestaña = comando.
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico, correcciones) · revisión: diff leído por el cerebro
- [x] **USO.63.1 — Gates del pre-commit bloquean el commit de USO.63.** (2026-11-30) `security:secrets --staged`
  marcaba la variable local del token en `src/mcp/run-in-terminal.ts` (falso positivo: el valor es una llamada a
  `loadOrCreateDashboardToken`, no un literal), y `boundary-budget` subió por `await req.json()` sin validar en
  `POST /api/dev-processes`. Hecho: variable renombrada a `dashboardToken`, como `server.ts`; el cuerpo se lee con
  `readBody` + schema estricto.
  Ejecutado por: gpt-6-luna (mecanico)
- [x] **USO.64 — Settings › Storage: ver y liberar el disco que acumulan los CLIs.** (Carlos, 2026-11-30; GO) Al volver
  al CLI Carlos notó que los chats cerrados siguen ocupando disco sin saber dónde. Medido 2026-11-30: `~/.codex` 3,9 GB
  (878 MB de una versión vieja), `~/.claude` 1,5 GB, `~/.orchestos` 634 MB; borrar un chat solo borra la fila
  (`src/db/chat-sessions.ts:374`) y su transcript del CLI queda. Limpieza manual hecha ese día (~1,5 GB). Investigación:
  Claude Code ya caduca solo (`cleanupPeriodDays`, `claude purge`); Codex y OpenCode no; lo profesional es desglose +
  vista previa + confirmar + retención opcional apagada (Docker `system df/prune`, macOS Storage, Orca "Space" PR
  #29513). Alcance: sección Storage con desglose y Free up, retención de sesiones opcional, borrar un chat borra su
  transcript. Estilo de las vecinas de Settings, verificado con captura. Spec: `docs/specs/USO.64.md`.
  Hecho: `src/storage/` (escáner por `lstat` sin seguir symlinks, protegidos: `auth.json`, `*.sqlite*`, `settings*.json`,
  `config.toml`, `memory/`, versión `current`, `nightly/worktree`, `.jsonl` vivo <10 min; el borrado recalcula en el
  servidor y re-verifica ino/dev/mtime), `GET /api/storage`, `POST /api/storage/clean`, retención opcional apagada,
  borrar un chat borra su transcript, Settings › Observe › Storage con barra, filas, `Free up` y confirmación.
  Revisión del cerebro en vivo con el HOME real: escaneo = `du` (5,1 GB; 178 MB liberables); corregidos botón `Delete`
  invisible y "1 files". Tests: 3343/0.
  Gate en vivo: navegador (Playwright headless), dashboard 4343 con el HOME real, sin borrar — `docs/done/evidence/USO.64-live.json`.
  No probado: `Delete` sobre el disco real (lo decide Carlos desde la UI) ni borrar un chat real (cubiertos con fixtures).
  Texto visible: `Storage`, `Sessions`, `Free up <n>`, `Older than`, `Auto-clean`, `Off`, `Delete`, `Cancel`, `Auto-clean after N days` (etiquetas de fila y acciones con consecuencia: un ícono no dice qué se borra ni desde cuándo).
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico, correcciones) · revisión: diff y capturas leídos por el cerebro
- [x] **USO.64.1 — `boundary-budget` bloquea el commit de USO.64.** (2026-11-30) `json-parse 57 > 55`:
  `src/storage/retention.ts:11` y `src/storage/scan.ts:182` leían JSON a mano. Hecho: `parseJson` de `src/boundary`
  con el mismo valor por defecto. Ejecutado por: gpt-6-luna (mecanico)
- [x] **USO.64.2 — CI rojo en `78f2871`: `lint/a11y/useButtonType` sin tope.** (2026-11-30) El botón Delete de
  Storage (`StorageSettings.tsx:307`) no tenía `type`. Hecho: `type="button"` y topes de `lint-budget.json` a la baja
  (12/12/134). Gate en vivo: navegador (Playwright headless), dashboard en 4377 con HOME temporal: Free up → Delete
  borra `~/.codex/cache/blob.bin` y muestra "Freed 2 MB" — `docs/done/evidence/USO.64.2-live.json`. Ejecutado por:
  claude-opus-5-5 (fix chico)
- [x] **USO.65 — Servidores visibles y un navegador compartido con el agente.** (Carlos, 2026-11-30, tras USO.63)
  El servidor que lanza el chat solo se ve y se para desde su pestaña; cerrada, no hay dónde encontrarlo ("me falta
  intuición para parar las cosas"). Y Preview (iframe) y `preview_*` (Playwright headless) son dos navegadores
  distintos. Investigación (`investigar`, 2026-11-30): Claude Desktop tiene menú Dev servers + panel Background tasks
  con Stop por servidor y `+` para Terminal/Browser (code.claude.com/docs/en/desktop); Orca, "Live Ports" en la
  tarjeta del workspace con abrir/parar y navegador Chromium por worktree que el agente maneja sobre las mismas
  pestañas (orca.dev/docs/browser/overview); Superset/Paradev, puertos vivos por workspace con stop; Conductor, Run/Stop
  con SIGTERM→SIGKILL al grupo; VS Code, navegador integrado con "Share with Agent". Propuesta (espera GO):
  1. Indicador de una línea en la barra de estado de Dev ("1 server · :5173") con Open, Logs y Stop, alimentado por
     `dev-processes.ts`; puerto detectado de la salida; Stop verifica que el puerto quedó libre.
  2. `+` de pestañas de Dev con menú Terminal / Browser (Preview), como Claude Desktop y Orca.
  3. Navegador compartido: la página de Playwright del agente se ve en Preview (screencast CDP con entrada del usuario;
     viabilidad por probar). Si no es viable, Chromium visible. Sin MCP de navegador adicional (Playwright MCP, Chrome
     DevTools MCP, Claude in Chrome: este último exige extensión y plan Anthropic, no sirve multi-LLM).
  GO de Carlos 2026-11-30 a 1 y 2 ("botones visualmente elegantes, la misma visión"); el 3 pasa a USO.66.
  Hecho: `dev-processes.ts` detecta la URL del servidor en su salida y `stop` responde `portFree` tras sondear el
  puerto 3 s; `DevServersEntry` en la barra de Dev ("1 server · :5173") con panel Open/Logs/Stop y aviso
  "still busy"; el `+` de pestañas suma Terminal y Browser (`aria-label` "New tab"). Fixes del cerebro tras el gate:
  Open/Logs cierran el panel; el lado derecho de la barra va en un contenedor `ml-auto` (el indicador quedaba
  centrado). Revisión `qa` (Codex): sin defectos.
  Texto visible: "server", "servers", "busy", "still busy", "Terminal", "Browser" (estado con cuenta y puerto, y filas
  de un menú junto a nombres de agentes: un ícono no dice cuántos servidores, qué puerto sigue ocupado ni qué abre)
  Gate en vivo: navegador (Playwright headless), dashboard en 4378 con HOME temporal y python3 -m http.server:
  indicador, Open carga Preview, Logs, Stop libera el puerto, + Terminal/Browser, tema claro; ui:gate agent-launcher
  21/21 y dev-session-tabs 50/50 — `docs/done/evidence/USO.65-live.json`
  Ejecutado por: gpt-6-sol (criterio) + claude-opus-5-5 (fixes de layout y cierre de panel) · Spec: docs/specs/USO.65.md
- [x] **USO.68 — Ctrl+C no detiene el proceso en las terminales de Dev.** (Carlos, 2026-12-01) zsh lanzado directo
  sobre la PTY de Bun queda sin terminal de control (TPGID 0): el `^C` se ve y nadie recibe SIGINT. Arreglo:
  `/bin/sh -c 'exec "$0" "$@"'` delante (`src/dashboard/terminal.ts`).
  Hecho: `withControllingTty` en `createTerminalSession` (todas las terminales: proceso, shell, OpenCode); test con
  zsh que comprueba que Ctrl+C detiene el comando (28/28 en los tests de terminal).
  Gate en vivo: navegador (Playwright headless), dashboard en 4379 con HOME temporal y SHELL=/bin/zsh: python3 -m
  http.server lanzado como proceso de Dev, Ctrl+C con el teclado en su pestaña libera el puerto
  — `docs/done/evidence/USO.68-live.json`
  Ejecutado por: claude-opus-5-5 (fix) + gpt-6-luna (mecanico, tests) · Spec: docs/specs/USO.68.md
- [x] **USO.70.1 — El trabajo del agente nunca se pierde.** (grupo A, filas 1–3) Todo fallo conserva el worktree, no
  solo las rutas que hoy ponen `retained` (`harness.ts:589`, `:1277`; el `finally` de `:1340` descarta el resto); sin
  worktree, un fallo de checks/QA no revierte (`harness.ts:909`, `:1098`): el agente corrige en la misma sesión;
  antes de `reset --hard`/`clean` del merge (`sandbox.ts:402-405`) queda copia recuperable. Retención con límite y
  botón de descartar (no acumular sin fin).
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.70.1.md
- [x] **USO.70.2 — Fuera los bloqueos sin daño real.** (grupo B, filas 4–10, 16, 21) Modelo de Codex sin precio →
  aviso "costo desconocido" (`codex.ts:727`); error del juez QA ≠ fallo del trabajo, queda "revisión pendiente"
  (`harness.ts:1062`); crear tarea sin Revisor y pedirlo al lanzar (`config/load.ts:225`); motor API sin listas
  cerradas de inputs/outputs (`executors/agentic.ts:114`, `:141`), igual que USO.61 en los CLI; toolchain faltante
  y veto fijo a subagentes en tareas pasan a aviso/permitido (`roadmaps/context.ts:117`, `external.ts:782-786`).
  Hallazgo del cerebro fuera del mapa: en modo sin aprobaciones Claude corre tareas sin Bash
  (`external.ts:43`, `:244`), no puede correr build/tests → se añade. Se quedan: árbol sucio (fila 6, salida
  "Commit & Run") y `requireSpec` (fila 8, opt-in del usuario con salida `spec approve`). El prompt de tarea
  (`task-prompt.ts:3-10`) transmite la esencia: trabaja libre hasta terminar, todo es reversible, verifica con
  build/tests, di lo que no verificaste; git de lectura permitido, solo lo que escribe historia queda al harness.
  Spec: `docs/specs/USO.70.2.md`.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.70.2.md
- [x] **USO.70.5 — Crear tarea no exige Revisor.** (sale de USO.70.2, fila 7; el pre-commit exige gate en vivo para
  `src/config/`) `taskCreationBlocker` (`src/config/load.ts:220-240`) incluye `'reviewer'`; quitarlo, `launchTask`
  lo sigue exigiendo. Parche hecho y probado por Sol: `docs/specs/USO.70.5.patch` (load.ts + 2 asserts de
  `model-roles-config.test.ts`). Falta: aplicarlo y gate en vivo en navegador (proyecto sin Revisor: el chat crea la
  tarea; al lanzar, pide el Revisor).
  Gate en vivo: navegador (Playwright) con dashboard real y home temporal: proyecto sin Revisor, el chat crea la tarea y
  lanzarla devuelve `role_unassigned`; capturas revisadas. — `docs/done/evidence/USO.70.5-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.70.5.md
  Gate en vivo: navegador (Playwright), dashboard real con home temporal — `docs/done/evidence/USO.70.5-live.json`
- [x] **USO.70.3 — Una interrupción es pausa, no fin.** (grupo C, filas 17, 18, 22) Tope de rondas, timeout, margen
  de contexto y 3 intentos agotados dejan la tarea en pausa con el trabajo conservado y botón para seguir
  (`harness.ts:370`, `:417`; `qa.ts:332`; `graph-runner.ts:589`, `:637`); hoy matan o dejan `failed_permanent`.
  Al tocar el harness, podar los comentarios históricos que justifican controles viejos ("Mes 22/E.6", "BB.6 —…"):
  la historia vive en git y `docs/done/` (práctica 3 de Grok Bot, `IDEAS.md`).
  Texto visible: "Resume" (la misma acción de la tarjeta, ahora en el detalle; un ícono se confunde con repetir).
  Texto visible: "View evidence" (etiqueta que ya existía en la tarjeta fallida, ahora también en pausa).
  Gate en vivo: navegador (Playwright) con Claude real: timeout de 60 s y SIGKILL del runner quedan Paused con el
  trabajo, y Resume termina en el mismo worktree — `docs/done/evidence/USO.70.3-live.json`
  Ejecutado por: gpt-6.1-sol (criterio, 2 rondas) + gpt-6-luna (mecanico) · Spec: docs/specs/USO.70.3.md
- [x] **USO.72 — Una tarea a medias puede quedar como `Done`.** (hallazgo de USO.70.3, 2026-12-02) Sin checks ni
  criterios, si el agente se detiene antes de acabar, la tarea queda `done` aunque falte un archivo declarado (visto:
  1 de 2 archivos, Claude salió a los 12 s). Encaja con la esencia: resultado verificado. Incluir el motivo de timeout
  sin evento final, que muestra texto técnico (`external.ts`, "with no result event — cost unknown").
  Decisión (Carlos, 2026-12-02): sin `paused`; el agente siempre entrega. Un archivo declarado que no existe gana UN
  reintento con el nombre exacto y, si sigue faltando, la tarea termina `done` con el aviso. Matiza a propósito USO.61
  ("declarado sin tocar no falla"). Causa: el chequeo de `output_missing` solo actuaba con 0 escrituras (`harness.ts`).
  Gate en vivo: navegador (Playwright) con ejecutor simulado (sin CLI real): reintento y tarjeta `done` con el aviso;
  capturas revisadas. Sin prueba con un agente real. — `docs/done/evidence/USO.72-live.json`
  Texto visible: "incompleto: falta <archivo>" (resumen de una tarea `done` con archivos declarados ausentes)
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.72.md
  Gate en vivo: navegador (Playwright), ejecutor simulado — `docs/done/evidence/USO.72-live.json`
- [x] **USO.71 — Logo nuevo en la cabecera y el favicon.** (Carlos, 2026-12-02) Dibujo de Carlos con la geometría
  corregida: `assets/brand/orchestos.svg` (`63f1de15`). Reemplaza el anterior en `BrandMark.tsx` e `index.html`;
  en la cabecera sube de 16 a 22 px para que se distingan las dos O.
  Gate en vivo: navegador (Playwright) sobre el dashboard en 4242: cabecera y favicon con el dibujo nuevo a 1x y 2x;
  capturas revisadas. — `docs/done/evidence/USO.71-live.json`
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (tamaño en ShellHeader, title del SVG) · Spec: docs/specs/USO.71.md
- [x] **USO.73 — Botón Stop para una tarea en marcha.** (Carlos, 2026-12-02; NEXT.md "posible ítem") Hoy una tarea
  lanzada no se detiene desde la UI (solo hay Stop de servidores en Dev). Stop = pausa con el trabajo conservado y
  `Resume`, como USO.70.3; mata el árbol del PID de `task_launches` (`tasks.ts:408-455`). Spec: `docs/specs/USO.73.md`.
  Texto visible: "Stop" (botón de la tarjeta en marcha, igual que el Stop de servidores)
  Gate en vivo: navegador (Playwright) con ejecutor simulado (sin CLI real): Stop pausa la tarea y Resume termina en
  el mismo worktree; capturas revisadas. Sin prueba con un agente real. — `docs/done/evidence/USO.73-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.73.md
  Gate en vivo: navegador (Playwright), ejecutor simulado — `docs/done/evidence/USO.73-live.json`
- [x] **USO.74 — Editar un mensaje del usuario (rewind desde cualquiera).** (Carlos, 2026-12-02: "todos los ADE lo tienen";
  primero dijo solo el último, luego pidió copiar T3/Orca: cualquier mensaje) No existe edición ni rewind en el chat (`IDEAS.md:1053` lo tenía pendiente). Como T3 (`Edit from here`) y
  Orca (`Rewind to here?`): descarta ese mensaje y lo posterior, lo devuelve al composer, conserva archivos y tareas;
  invalida la sesión del CLI para que no recuerde lo borrado. Spec: `docs/specs/USO.74.md`.
  Texto visible: "Edit" (acción bajo cada mensaje del usuario: un ícono solo no dice que reescribe el mensaje)
  Texto visible: "Edit message?" (título de la confirmación: un ícono solo no avisa que descarta lo posterior)
  Texto visible: "Discards later messages." (línea de la confirmación: dice qué se pierde antes de confirmar)
  Gate en vivo: navegador (Playwright) con adaptador de chat simulado (sin Claude/Codex reales): `Edit` en cada mensaje
  del usuario, el texto vuelve al composer con foco y la transcripción queda sin lo descartado; capturas revisadas.
  Sin prueba con un agente real; los adjuntos no se restauran (solo el texto). — `docs/done/evidence/USO.74-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.74.md
  Gate en vivo: navegador (Playwright), adaptador simulado — `docs/done/evidence/USO.74-live.json`
- [x] **USO.75 — El panel de archivos queda vacío o con error al cambiar de proyecto.** (Carlos, 2026-12-03) Tras borrar
  Demo Agro (Finder y luego OrchestOS) y otro proyecto, al hacer clic en otro proyecto no se ven los archivos y la consola
  da `Project path no longer exists (410 /api/explorer/tree)`. Dos causas: `OrcaRightInspector` conserva árbol y carpetas
  abiertas al cambiar de proyecto y el error de una carpeta hija oculta todo el árbol (`OrcaRightInspector.tsx:178-228,642`,
  reproducido con Playwright); y una pestaña con la lista vieja sigue usando ids eliminados. Spec: `docs/specs/USO.75.md`.
  Texto visible: "Folder not found" (línea del panel de archivos cuando la carpeta del proyecto ya no existe: un ícono solo no dice qué falló)
  Texto visible: "Loading…" (ya existía; solo se movió de línea: dice que la carpeta abierta aún carga)
  Gate en vivo: navegador (Playwright), 2 proyectos en home temporal: cambiar de proyecto, carpeta borrada, proyecto
  borrado y volver; rojo sin no-store; capturas revisadas — `docs/done/evidence/USO.75-live.json`
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.75.md
- [x] **USO.76 — Corregir Stop y los textos en español de USO.72/USO.73.** (verificación de Opus, 2026-12-03)
  (1) Stop espera 2 s y escribe `paused` sin releer el estado (`tasks.ts:64-99`): puede pisar una tarea que terminó `done`
  en ese margen; visto leyendo, sin reproducir: primero un test en rojo. (2) Textos en español en una UI en inglés:
  "detenida por ti" (`tasks.ts:91`), "incompleto: falta" (`harness.ts:1387`), "el agente se detuvo sin terminar"
  (`external.ts:700,853`), "Causa en el producto" (`propose.ts:69`). (3) `external.ts:853` conserva "cost unknown, not
  reported as $0", que USO.72 debía quitar.
  Spec: `docs/specs/USO.76.md`. Hermanos hallados al leer: `contract.ts:159` y "Respuesta detenida" (`StoppedResponse.tsx:2`).
  Texto visible: "Response stopped" (marca bajo una respuesta cortada: reemplaza "Respuesta detenida"; un ícono no dice que se cortó)
  Sin chequeo de intento: no hace falta, Stop solo actúa con un lanzamiento activo y bloquea los demás (`stoppingLaunches`, `tasks.ts:56`).
  Texto visible: "stopped by you" (motivo de una tarea pausada por Stop: distingue la pausa del usuario de las automáticas)
  INS-2026-036 (2026-12-03): comprobar y escribir dentro de `mutateTasks`; Stop solo pausa si sigue vigente el mismo
  intento y la tarea no terminó. Relanzar a pedido del usuario una tarea terminada sigue permitido.
  Gate en vivo: navegador (Playwright): task-stop 4/4; chat-stop muestra Response stopped en Chat y Dev, captura
  revisada — `docs/done/evidence/USO.76-live.json`
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.76.md
- [x] **USO.78 — Roles opcionales: sin config, el agente del chat hace todo; el Revisor, otro CLI si hay.** (Carlos,
  2026-12-04, GO: "esta herramienta debe ayudarte a fluir") La prueba La Cosecha se bloqueó: proyecto nuevo sin roles → la
  tarea no se crea (`taskCreationBlocker`, `src/config/load.ts:218-245`; `loadOrcheConfig` solo mira proyecto y
  `~/.orchestos/config.yaml`, que no existe). Un rol sin asignar se resuelve: proyecto → global → CLI/modelo del composer →
  default del propio CLI (sin lista de modelos en el código). Sin config, el agente del chat orquesta y ejecuta en el mismo
  hilo y worktree; el Revisor es otro CLI instalado si lo hay (se ofrece con un clic, no se impone), si no el mismo y la
  tarjeta dice "Reviewed by the same model". Model routing: una línea "All roles: <agente · modelo> — Customize".
  Junto con los bloqueos de la misma prueba (`NEXT.md` § Prueba La Cosecha, d-g): el orquestador lanza y relanza tareas
  desde el chat; un archivo sin commit no impide arrancar; la tarjeta siempre ofrece Run. Spec con evidencia y GO antes
  de código.
  Texto visible: "All roles: chat agent", "Customize", "Use", "for unassigned roles", "Unassigned" (Model routing plegado: dice quién hace los roles sin config)
  Texto visible: "detected", "Solo", "Team —", "writes ·", "reviews" (tarjeta Solo/Team: la elección nombra los CLIs)
  Texto visible: "Reviewer set", "uncommitted", "not included", "Run", "Commit & Run" (tarjeta de tarea: quién revisó, qué quedó fuera, acciones)
  Texto visible: "Filter models...", "No models match", "Same agent and model as Executor: errors may correlate." (líneas movidas por reindentación)
  Gate en vivo: Playwright en el navegador contra el dashboard 4242, proyecto nuevo sin config: Model routing "All
  roles: chat agent", tarea del chat creada y done con Claude, "Reviewed by the same model · Use Codex", tarjeta
  Solo/Team visible; test:coverage 3461/0 — `docs/done/evidence/USO.78-live.log`
  Ejecutado por: claude-sonnet (criterio-alt); qa: gpt-6.1-sol · Spec: docs/specs/USO.78.md
- [x] **USO.19 — En Chat, el primer mensaje de un chat nuevo se pierde.** (encontrado al verificar CMD.1, 2026-11-17)
  "New chat" → escribir → Enter: la sesión se crea con el título del mensaje pero con 0 mensajes y la vista queda
  vacía; en un chat que ya existe el envío funciona. Se reprodujo con texto normal y con el código de `master` sin
  CMD.1 (`git stash`), así que es previo. Evidencia: `docs/done/evidence/CMD.1-live.json` (`found_unrelated`).
  Causa: el diálogo New chat enfocaba su único campo ("Conversation Topic or Title", placeholder "ask a question");
  lo escrito era el título. Arreglo: en Chat el campo es el primer mensaje; `handleNewChat` lo deja en la cola del
  composer del hilo nuevo y el composer lo envía con su CLI, modelo y esfuerzo (un mensaje encolado sin `cli` toma
  la selección del composer). Enviarlo desde `App` sin modelo daba 400 "Orchestrator role is unassigned". Dev igual.
  qa (claude-sonnet, Codex sin cupo; excepción de Carlos solo esta vez): el composer no se remonta al cambiar de
  hilo y el drenaje usaba el CLI y modelo del hilo anterior; ahora un mensaje sin `cli` espera a que `activeCli` sea
  `lockedCli ?? defaultCli`. En vivo desde un chat Claude: New chat con Codex → POST con `agent: codex`.
  Gate en vivo: navegador (browser pane), dashboard 4242 — New chat → "USO19 prueba: di solo ok" → Enter → user + "ok", título del mensaje; campo vacío → chat sin mensajes; `docs/done/evidence/USO.19-live.json`
  Texto visible: "First message (optional)", "Ask anything" (etiqueta y placeholder del campo de New chat en Chat)
  Ejecutado por: claude-opus-5-5
  Sin delegación: fix chico con el contexto ya leído; el spec solo sirvió para la revisión qa.
- [x] **USO.20 — Dev no tiene navegador integrado para ver lo que construye el agente.** (Carlos, 2026-11-17, al
  empezar un e-commerce de demo para un cliente) Hoy no existe nada parecido: no hay iframe ni panel de vista previa
  en `src/dashboard/app/src/components/dev/` y el ítem no está en `PLAN.md` ni en `IDEAS.md`. Orca y los ADE de
  referencia lo traen. F1: panel "Preview" en Dev con barra de URL, recargar y abrir fuera, apuntando a
  `localhost:<puerto>` del proyecto (iframe; detectar el puerto del dev server desde la terminal o pedirlo). F2: que
  el agente lo lea (captura, consola, errores) con Playwright, para verificar sin pedirle nada a Carlos. Plan corto y
  GO de Carlos antes de código; F2 solo tras usar F1.
  2026-11-17: GO de Carlos para F1 ("hagamos de esta herramienta una maravilla"). Plan: pestaña Preview en Dev
  (como la terminal: una sola, sigue montada al cambiar de pestaña), URL por proyecto en localStorage, solo
  http/https, botón "Preview" en la barra de estado junto a Terminal. Fuera: servidor, MCP, Playwright y detección
  del puerto. Spec: `docs/specs/USO.20.md`.
  Texto visible: "Preview", "Reload", "Open in browser", "Enter an http:// or https:// URL", "Run your dev server in the terminal and enter its URL above"
  Hecho F1: `session-tabs.ts` (`preview`, `openPreviewTab`, no se persiste), `preview-url.ts` (solo http/https),
  `DevPreviewPanel.tsx`, pestaña con `Globe` en `DevSessionTabs.tsx`, botón en `ShellStatusBar.tsx`, montaje en
  `App.tsx`. Tests: `session-tabs.test.ts`, `preview-url.test.ts` (fallan sin el cambio). Diff de Sol leído por el
  cerebro (otro proveedor): acotado al spec, sin defectos. F2 pasa a USO.21. No probado: "Open in browser".
  Gate en vivo: navegador (browser pane), dashboard 4242 con servidor de prueba en 5199 — carga, URL inválida, estado al cambiar de pestaña, Reload y URL guardada; `docs/done/evidence/USO.20-live.json`
  Texto visible: "Preview" (pestaña y botón de la barra de estado, como "Terminal" al lado: un globo solo no dice que es la vista de la app), "http://localhost:3000" (placeholder: muestra el formato esperado), "Enter an http:// or https:// URL" y "Run your dev server in the terminal and enter its URL above" (error y estado vacío: un ícono no explica qué hacer)
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/USO.20.md
- [x] **USO.21 — El agente ve la app que construye (F2 de USO.20).** (Carlos, 2026-11-17) Herramientas Playwright
  en el MCP de OrchestOS (`src/mcp/server.ts`): captura, consola y clic sobre la URL de la pestaña Preview, con las
  capturas visibles en el hilo; funciona con cualquier CLI que hable MCP. Primero en la versión web: Playwright
  pasa a dependencia y descarga Chromium al primer uso para abrir la URL en una sesión local separada. En la etapa
  Electron se podrá evaluar el control de la vista embebida. Después de usar F1 en la demo; plan corto y GO antes de código.
  2026-11-19: GO de Carlos ("GO, en ese orden": USO.21 y luego CMD.3), antes de la demo para que el agente vea AgroTienda.
  Plan: herramientas MCP `preview_screenshot`, `preview_console`, `preview_click`, `preview_navigate` con Playwright y un
  Chromium headless que vive lo que la sesión del CLI; URL por defecto = la de la pestaña Preview, guardada también en el
  servidor por proyecto; solo `localhost`/`127.0.0.1`; capturas en la carpeta del chat y visibles en el hilo (tarjeta
  de imagen nueva). Fuera: control de la vista embebida (Electron) y URLs remotas. Spec: `docs/specs/USO.21.md`.
  Hecho: `src/mcp/preview.ts` (Playwright, Chromium headless por proceso MCP, `context.route`: la cadena de
  redirecciones se recorre entera y una pestaña nueva se cierra; nada no local se carga), `src/preview/` (regla de URL
  local y carpeta por proyecto), `PUT/GET /api/projects/:id/preview-url` y `GET …/previews/<png>`
  (`handlers/previews.ts`), oferta en Dev con Claude y Codex, instrucción en `buildChatSystemPrompt`. El resultado MCP
  ahora llega al paso en Codex (`codex-app-server.ts`, `step-event.ts`) y en Claude sin el base64
  (`toolResultText`). Captura visible bajo el grupo de herramientas. qa (gpt-6.1-sol) en tres pasadas: 3 P1 de fuga a
  hosts no locales (redirección, pestaña nueva, cadena de redirecciones) y 2 P2, todos corregidos; Chromium real:
  `docs/done/evidence/USO.21-chromium-check.txt` (sin peticiones al destino no local).
  Gate en vivo: navegador del panel, dashboard 4299, erp-piloto, Dev Claude y Codex → preview_screenshot/console/click sobre localhost:5199 con miniatura en el hilo; `docs/done/evidence/USO.21-live.json`
  Texto visible: "The agent can only open localhost URLs", "Preview screenshot"
  Ejecutado por: gpt-6.1-sol (criterio) y claude-opus-5-5 (fixes chicos tras qa) · Spec: docs/specs/USO.21.md
- [x] **USO.22 — El tooltip del menú `/` es oscuro como el menú.** (Carlos, 2026-11-19: "Oscuro") El tooltip de
  cada comando usaba los colores invertidos del `Tooltip` común (`bg-foreground`): blanco junto al menú oscuro. Ahora
  usa la superficie del menú (`bg-app-elevated text-app border border-app`, `AgentComposer.tsx:1107`): oscuro en los
  tres temas oscuros, claro solo en `light`. Los demás tooltips de la app no cambian.
  Gate en vivo: navegador del panel, Chat → `/` → tooltip de `/rename` con fondo rgb(21, 29, 48); `docs/done/evidence/USO.22-live.json`
  Texto visible: "Rename this conversation"
  Sin delegación: una línea de className, spec más largo que el diff.
- [x] **USO.23 — Dev con el contraste de Chat y el centro más ancho.** (Carlos, 2026-11-19) En Chat los laterales son
  oscuros y el centro claro; en Dev todo era `bg-app-bg`. Hecho: el centro de Dev, su compositor y la terminal usan la
  superficie clara (`OrchestDevWorkspace.tsx`, `OpenCodeTerminal.tsx` con `--app-surface`); el panel derecho arranca en
  300 px (antes 384) y el ancho solo se guarda si el usuario lo cambia (clave `-v2`: antes cada primera carga guardaba el
  valor por defecto y un `initial` nuevo nunca llegaba); el árbol de Files ya no muestra el peso de cada archivo.
  Gates: `shell-look` al día (ancho 300; la fila hora + Copy de USO.17 se mide por su borde, estaba rojo desde el 16-11)
  y `opencode-terminal` con los colores de superficie.
  Gate en vivo: navegador del panel, Dev en temas orchestos y carbon; `docs/done/evidence/USO.23-live.json`
  Texto visible: "Files"
  Sin delegación: cambios de className y una constante, verificados en vivo y con `shell-look` 75/75.
- [x] **USO.24 — OpenCode no crece al ensanchar la ventana.** (Carlos, 2026-11-19, probando OpenCode en Dev) xterm
  tenía 119 columnas y OpenCode dibujaba 80. `Bun.Terminal.resize` cambia el tamaño del PTY pero el proceso no recibía
  SIGWINCH: no tenía la PTY como terminal de control (corría en el grupo del dashboard) y `opencode --standalone` además
  se desprende de ella. Hecho (`src/dashboard/terminal.ts`): el proceso arranca en sesión propia (`treeSpawnOptions`,
  así `killTree` mata el grupo entero al cerrar) y `resize` le manda SIGWINCH directo. Test nuevo en
  `terminal.test.ts` (falla sin el arreglo). Gate `opencode-terminal` 13/13: además de los colores de USO.23, hace
  hover antes de "Launch new agent" y solo cuenta los OpenCode hijos de su propio dashboard (`ctx.dashboardPid`); antes
  contaba los de un dashboard abierto en paralelo.
  Gate en vivo: navegador del panel, OpenCode a 1500/1600/1000 px redibuja a 117/130 columnas y angosto; `docs/done/evidence/USO.24-live.json`
  Texto visible: "OpenCode"
  Sin delegación: diagnóstico en vivo y fix de pocas líneas con test que lo prueba.
- [x] **USO.25 — La pestaña de OpenCode es negra entera.** (Carlos, 2026-11-19) OpenCode pinta sus celdas con
  `#0a0a0a`; alrededor quedaba el marco y el fondo de xterm con el tono del tema. Ahora la sección y xterm de la pestaña
  OpenCode usan ese mismo negro en cualquier tema (`OPENCODE_BLACK`, `OpenCodeTerminal.tsx`); la terminal de shell
  sigue en la superficie del centro (USO.23).
  Gate en vivo: navegador del panel, pestaña OpenCode con sección y xterm en rgb(10, 10, 10); `docs/done/evidence/USO.25-live.json`
  Texto visible: "OpenCode"
  Sin delegación: una constante y dos estilos, verificados en vivo y con `opencode-terminal` 13/13.
- [x] **USO.26 — Browser y Terminal del pie solo como iconos; botón del panel derecho sin fondo.** (Carlos,
  2026-11-19) Los botones del pie dejan el texto: icono con `aria-label` y tooltip "Browser" / "Terminal (Ctrl+`)"
  (`ShellStatusBar.tsx`). Al probarlo en vivo, pasar de uno al otro dejaba abierto el primer tooltip y el segundo no
  salía: la zona de gracia de Radix (contenido "hoverable") entre botones contiguos. Los tooltips de la app son solo
  texto: `disableHoverableContent` en los dos Provider (`tooltip.tsx`). El botón "Toggle Right Workspace Panel" ya no
  pinta fondo cuando el panel está abierto: igual que los demás del header, estado en `aria-pressed`
  (`ShellHeader.tsx`). Gate `dev-terminal` con el paso nuevo (ambos órdenes de hover).
  Gate en vivo: navegador Chromium de ui-gate y navegador del panel, `dev-terminal` 18/18 y `shell-look` 75/75; `docs/done/evidence/USO.26-live.json`
  Texto visible: "Browser"
  Sin delegación: cambios de className y una prop, con el paso de gate que los prueba.
- [x] **USO.27 — Panel de uso tipo agentlytics en Settings → Usage.** (Carlos, 2026-11-21, GO a las 3 fases) El
  tooltip del heatmap solo decía "N runs". Parte A (datos): `/api/usage` suma `byHour` (día×hora×agente×modelo, con
  turnos y tiempo de agente: `elapsed_ms` en OrchestOS, deltas ≤ 5 min en transcripts de CLI); `byDayModel` se deriva
  de ahí y los runs de CLI cuentan sesiones por día (antes, 1 por día y por modelo). Parte B (UI):
  `UsageDashboard.tsx` + `lib/usage-stats.ts` (con test): rango 7/30/90/todo, 5 KPIs con variación, tokens por día,
  mapa día×hora, heatmap anual con tooltip de gasto/runs/tokens/modelos, tablas de modelos (franja por vendor) y de
  agentes con filtro por clic. Fuera: buscador de sesiones, relay y suscripciones de agentlytics; transcripts de
  OpenCode.
  Gate en vivo: navegador del panel contra el dashboard real y `shell-look` (pasos del heatmap) — `docs/done/evidence/USO.27-live.json`
  Texto visible: "Usage & Spend", "Input", "Output", "runs ·", "tokens" (etiquetas de datos y leyendas de gráfico: un número o una barra sin nombre no dice qué mide)
  Ejecutado por: gpt-6.1-sol (criterio, partes A y B) + claude-opus-5-5 (3 ajustes tras el gate en vivo) · Spec: docs/specs/USO.27-A.md, docs/specs/USO.27-B.md
- [x] **USO.28 — El aro de contexto del composer muestra "1.1M" para una ventana de 1M.** (visto 2026-11-21 en
  `shell-look` al cerrar USO.27: `context.window` 1000000, tooltip "15K / 1.1M"; el gate espera "15K / 1M 1%")
  `ContextRing.tsx:19` formatea `maxTokens`, que no es el `window` de `/context`. Diagnosticar de dónde sale ese
  valor (¿catálogo de Codex actualizado hoy?) antes de tocar. Va después de CLI.1.
  Causa (2026-11-21): el composer pide `/context?model=<selector>`; si difiere del run, la ventana sale del catálogo.
  GO de Carlos (a)+(b): ventana medida más reciente del mismo provider+modelo antes del catálogo
  (`getLatestMeasuredContextWindow`, `src/db/runs.ts`); `shell-look` compara el tooltip con la respuesta que recibió el
  composer.
  Gate en vivo: `shell-look` contra dashboard real con home temporal (pasos del aro) — `docs/done/evidence/USO.28-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/USO.28.md
- [x] **USO.29 — Color propio por CLI en el panel de uso.** (Carlos, 2026-11-21: no distinguía a los agentes, todo
  usaba el acento) Solo en Settings → Usage: `agentColor`/`vendorColor` en `lib/usage-stats.ts` (Claude Code
  naranja #D97757, Codex con el color de texto del tema, DeepSeek morado, OpenRouter índigo, OpenCode turquesa,
  Gemini azul); barras de tokens por día apiladas por agente con leyenda; tablas y franja de vendors con color de
  marca. Los heatmaps siguen con el acento (miden intensidad).
  Gate en vivo: navegador del panel contra el dashboard real — `docs/done/evidence/USO.29-live.json`
  Texto visible: "▲ input · ▼ output" (leyenda del gráfico: sin ella no se sabe qué mitad es input y cuál output)
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/USO.29.md
- [x] **USO.30 — El panel de uso no se acopla al tema (carbon).** (Carlos, 2026-11-21, con el tema carbon) Visto en
  vivo: el hover card de los gráficos sale con fondo blanco sobre el tema oscuro, y los heatmaps/minigráficos usan
  `--app-accent` (#38bdf8 en carbon) que no casa con ese tema. Hacer que superficie del tooltip, intensidades y
  barras salgan de los tokens del tema activo (`--app-surface-elevated`, `--app-text`, acento del tema) y revisar
  los colores de marca de USO.29 contra cada tema (en temas claros Codex ya usa el color de texto). Verificar en
  vivo en todos los temas de Appearance.
  Causa: tooltip con `bg-foreground text-background` (invertido) y gráficos con `app-accent`. Arreglo: heatmaps y
  minigráficos con `in-data-[theme=carbon]:bg-zinc-300/*` (index.css no crece), y
  tooltip con `bg-app-elevated text-app-text border-app-border`. Colores de marca de USO.29 legibles en los 4 temas.
  Gate en vivo: navegador del panel contra el dashboard real, colores computados en los 4 temas — `docs/done/evidence/USO.30-live.json`
  Revisión: gpt-6.1-sol (qa) "sin defectos".
  Sin delegación: fix chico (1 archivo, 7 líneas), lo hizo el cerebro.
  Ejecutado por: claude-opus-5-5
- [x] **USO.31 — Icono del proveedor antes de cada modelo en Settings → Usage.** (Carlos, 2026-11-21, señalando
  la tabla Models) Cada fila de la tabla de modelos lleva el logo de su proveedor (`ProviderLogo` con
  `vendorOf(model)`) antes del nombre.
  Gate en vivo: navegador del panel contra el dashboard real (logo Claude/OpenAI por fila) — `docs/done/evidence/USO.31-live.json`
  Ejecutado por: gpt-6-luna (mecanico) · revisión: claude-opus-5-5 · Spec: docs/specs/USO.31.md (nunca commiteado, borrado)
- [x] **USO.32 — El mapa "When they work" no crece sin tope.** (Carlos, 2026-11-21: en pantallas anchas los
  cuadros quedaban demasiado grandes) Grilla y leyenda con `max-w-[640px]`: responsive hacia abajo, tope de ~22 px por
  cuadro hacia arriba.
  Gate en vivo: navegador del panel contra el dashboard real a 1800 px — `docs/done/evidence/USO.32-live.json`
  Sin delegación: fix chico (2 clases), lo hizo el cerebro.
  Ejecutado por: claude-opus-5-5
- [x] **USO.33 — La tabla Models muestra etiquetas y placeholders como modelos.** (Carlos, 2026-11-21: "<synthetic>",
  "default", "codex (cli default model) via Codex CLI") Runs viejos guardan etiquetas en `model`. La tabla normaliza
  "X via … CLI …" a X y descarta placeholders (`modelIdOf` en `lib/usage-stats.ts`). Mismo commit: el mapa "When
  they work" baja a `max-w-[480px]` centrado (Carlos: seguía grande y debía ir al centro; ~15 px por cuadro).
  Gate en vivo: navegador del panel contra el dashboard real (tabla Models expandida y mapa a 1800 px) — `docs/done/evidence/USO.33-live.json`
  Ejecutado por: gpt-6-luna (mecanico, normalización y test) + claude-opus-5-5 (mapa) · Spec: docs/specs/USO.33.md (nunca commiteado, borrado)
- [x] **USO.34 — Settings → Usage: gráficos que dicen lo que miden.** (Carlos, 2026-11-21) (1) Tokens per day: input y
  output tenían escalas distintas por mitad (50 M y 213 K del mismo alto) → selector Input/Cache/Output, una escala,
  eje Y rotulado; input sin caché aparte. (2) Las tres series de días mostraban el mismo tooltip completo → cada
  gráfico muestra solo lo suyo. (3) Yearly activity con tope de ancho centrado, como el mapa día×hora. (4) `shell-look`
  "settings usage no palette" en rojo por `zinc-300` de USO.30 → `app-text`. Spec: `docs/specs/USO.34.md`.
  Texto visible: "Input", "Cache", "Caché", "Output", "Total", "Token metric", "Métrica de tokens" (selector y tooltip de un gráfico de datos: sin nombre la barra no dice qué mide)
  Gate en vivo: `shell-look` (paso nuevo "heatmap capped and centered") + navegador del panel contra el dashboard real — `docs/done/evidence/USO.34-live.json`
  Ejecutado por: gpt-6.1-sol (criterio, partes 1-4) + mecanico (gate) · Spec: docs/specs/USO.34.md
- [x] **USO.35 — El ejecutor recibe los criterios de aceptación.** (Carlos, 2026-11-22, de IDEAS.md #76) QA los
  recibe (`src/run/harness.ts:913`) pero el prompt del ejecutor no (`src/run/prompt.ts:42`,
  `src/run/executors/task-prompt.ts:11`): un requisito que solo está en `acceptance_criteria` falla en QA sin que el
  ejecutor lo haya visto. Bloque numerado en `userContent`, antes de los inputs. Spec: `docs/specs/USO.35.md`.
  Gate en vivo: proyecto temporal, Codex gpt-6-luna escribe `note.txt` con los dos requisitos que solo estaban en
  `acceptance_criteria` y el juez QA (claude-sonnet-5-5) pasa; prompt real leído del rollout de Codex —
  `docs/done/evidence/USO.35-live.json`
  Revisión qa (gpt-6.1-sol): sin hallazgos en USO.35.
  Ejecutado por: claude-sonnet-5-5 (criterio-alt) · Spec: docs/specs/USO.35.md
- [x] **USO.36 — El chat ve el diagnóstico de la tarea fallida.** (Carlos, 2026-11-22, de IDEAS.md #76) La tarjeta lleva
  `taskReport.diagnosis` (`src/dashboard/handlers/task-report.ts:75`), pero el historial que va al modelo es solo
  role+content (`src/dashboard/handlers/chat.ts:1354`): el modelo ve un resumen de 300 caracteres. Formateador puro que
  agrega el diagnóstico acotado al contenido del mensaje, marcado como evidencia no confiable. Spec:
  `docs/specs/USO.36.md`.
  `src/chat/task-diagnosis-context.ts`: diagnóstico redactado, tope 6000 caracteres y envuelto en
  `<untrusted-data source="task-report:diagnosis">`; la historia sigue saliendo solo de la sesión actual.
  Gate en vivo: dashboard aislado, dos proyectos con una tarea que falla en un check (marcas QUASAR-5521 y
  NEBULA-8842, fuera del resumen de 300); el chat de A (Codex gpt-6-luna) cita `QUASAR-5521` y `vault/ledger.bin`,
  no menciona la de B ni crea tarea; contraprueba con `HEAD` sin el arreglo: no la cita —
  `docs/done/evidence/USO.36-live.json`
  Revisión qa (gpt-6.1-sol): 1 hallazgo bajo (el sufijo de truncado pasaba el tope por 13 caracteres), corregido.
  Ejecutado por: claude-sonnet-5-5 (criterio-alt) + claude-opus-5-5 (fix del tope) · Spec: docs/specs/USO.36.md
- [x] **USO.37 — Un timeout del app-server de Codex ya no borra el cupo.** (Carlos, 2026-11-22: `[rate-limits] codex
  app-server sin respuesta … tras 8004 ms (tope 8000 ms)` en la terminal del dashboard) Medido (codex-cli 0.171.0, spawn
  en frío, 68 corridas, con el `CODEX_HOME` del dashboard y sin él, hasta 10 en paralelo, 0 fallos): spawn+`initialize`
  40–90 ms, `account/rateLimits/read` ~400–800 ms; total p50 516 ms, p95 685 ms, máx 893 ms (30 secuenciales). El tope
  de 8 s está a más de 9× el p95: lo que se ve es un atasco esporádico, no un tope corto, y subirlo no aporta (el
  handler ya corta la espera del usuario a 3 s, `src/dashboard/handlers/session-status.ts:17`). Arreglo:
  `rememberCodexLimits` (`scripts/session-status.ts`) conserva la última lectura buena hasta 15 min cuando la lectura
  en vivo vuelve vacía, con su `observedAt` original por ventana (la UI no la toma por posterior a un reset).
  Gate en vivo: dashboard del worktree en :4343 vía `gate:evidence`, proyecto sin transcripts, `/api/session/status`
  cada 11 s (API, sin navegador): 6/6 lecturas normales con el % de Codex y 0 avisos; con `app-server` colgado a
  propósito, 4/4 respuestas conservan 2 %/73 % con `observedAt` de la última lectura buena (antes: tarjeta sin cupo) —
  `docs/done/evidence/USO.37-live.json`
  Revisión qa (gpt-6.1-sol): 1 hallazgo medio (la lectura retenida sin fecha podía pasar por posterior al reset),
  corregido en r1; segunda revisión sin defectos.
  Ejecutado por: claude-opus-5-5 (fix chico) + mecanico (test, r1, r2) · Spec: docs/specs/USO.37.md
- [x] **USO.38 — Ctrl+C no detiene el dashboard.** (Carlos, 2026-11-23: `bun run src/dashboard/server.ts` en una
  terminal y Ctrl+C no lo para) Reproducido en una pty: tras arrancar, el grupo en primer plano de la terminal ya no es
  el del dashboard. Causa: `systemCliDiscoveryProbe.loginPath` (`src/run/executors/cli-discovery.ts:19`) lanza
  `$SHELL -lic` heredando la terminal; el shell interactivo se queda el primer plano y al salir lo deja en un grupo
  muerto, así que `^C` no llega a bun (`kill -INT` directo sí lo cierra). Arreglo: el shell corre en su propia sesión
  (`detached`); `src/dashboard/shutdown-signals.ts` hace la limpieza de SES.1c, sale con 130/143 con tope de 3 s y una
  segunda señal sale al instante; `CodexAppServer.kill()` usa `terminateTree` (grupo entero, espera pendiente
  compartida, resuelve si el arranque falló) y el apagado la espera.
  Gate en vivo: pty real vía `gate:evidence`, `bun run src/dashboard/server.ts` y `orchestos dashboard`, cada uno con
  un turno de chat de Claude en curso: una `^C` → sale en 0,1 s con 130, 0 descendientes vivos, turno `interrupted`;
  contraprueba en `HEAD` sin el arreglo: sigue vivo a los 10 s con el puerto escuchando —
  `docs/done/evidence/USO.38-live.json`
  Revisión qa (gpt-6.1-sol): r0 alto (el exit cortaba el SIGKILL de los app-servers), r1 dos altos (nietos del grupo,
  segunda llamada a `kill()`), r2 medio (`kill()` pendiente si el arranque falló); todos corregidos, r3 sin defectos.
  Ejecutado por: gpt-6-luna (mecanico, spec base) + gpt-6.1-sol (criterio, r1 y r2) + claude-opus-5-5 (fix chico r3) · Spec: docs/specs/USO.38.md
- [x] **USO.39 — El prompt del chat dice solo las herramientas que la sesión tiene.** (Carlos, 2026-11-23, GO; captura
  del gate de CLI.2) En un chat sin proyecto, Claude dijo que sus instrucciones nombran `create_task` (no lo tiene),
  reglas de `curl`/Python sin shell, un "Project state:" vacío y preguntas de tareas/runs sin forma de leerlas.
  Confirmado con el prompt real de `buildChatSystemPrompt` (`src/chat/chat-context.ts:267-297`) por caso: la frase
  de `create_task` va en todos los casos, también sin proyecto y en modo chat; las instrucciones de herramientas
  (`open_in_dev`, `propose_lesson`) se imprimen bajo "Project state:"; sin proyecto el rol promete proyecto, tareas y
  runs; las reglas de `curl`/Python las inyecta Claude Code 2.1.330 en su bloque de entorno aun con `--restricted` y
  con `--system-prompt` (probado en vivo), así que solo se pueden neutralizar desde nuestro texto. OpenCode no corre
  chat (`chat: false`, `src/run/executors/chat-adapters.ts:282`). No se suman herramientas (ideas en IDEAS.md).
  Arreglo (`src/chat/chat-context.ts`): `hasProject` explícito desde `chat.ts`; sin proyecto el rol dice que no ve
  archivos, tareas ni runs; `create_task` (guía de respuesta, destino de salida, reintento de rechazadas, entrevista del
  perfil) solo si se ofrece; las instrucciones de herramientas salen de "Project state:", que solo aparece con estado
  real; Claude recibe "las reglas de shell/curl/Python del host no aplican: no hay shell"; API sin `create_task` no
  menciona Tasks; `Read tasks.yaml` solo con tareas. Ideas aparte: `#77` (lectura de tareas/runs) y `#78` (conectores
  de Codex en modo chat).
  Gate en vivo: navegador Playwright, dashboard del worktree con `gate:evidence`, flujo temporal `uso38-live` 9/9 (nombre previo al renumerado): la
  misma pregunta en chat sin proyecto (Claude sonnet-5-5, Codex gpt-6.2-sol) y con proyecto (Claude modo code, Codex
  modo chat); el prompt capturado cumple cada caso y ningún modelo reporta ya `create_task` ausente, estado vacío ni
  tareas/runs sin datos; lo que citan es del prompt propio del CLI — `docs/done/evidence/USO.39-live.json`
  Revisión qa (gpt-6.1-sol): 1 hallazgo P2 (entrevista del perfil nombraba `create_task` sin ofrecerlo), corregido;
  segunda revisión sin defectos.
  Ejecutado por: mecanico (código, tests, flujo temporal, r2) + claude-opus-5-5 (fixes chicos) · Spec: docs/specs/USO.39.md

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **USO.89 — Señalamientos de Carlos sobre el dashboard (12-08).** (a) Browser y terminal de la barra de estado
  → arriba a la derecha, sobre el inspector (estándar de ADE); (b) sin la línea inferior de la fila de pestañas de
  Dev; (c) el proyecto activo se marca en la barra lateral (hecho 12-08, captura `docs/done/evidence/VIS.2.1/split.png`). Después de VIS.2.1 (mismos archivos). Hecho 12-08: a y b en `ShellHeader.tsx` (Browser/Terminal antes del
  inspector) y `DevSessionTabs.tsx`; captura `docs/done/evidence/USO.89/dev-browser.png`. También: el aviso de versión
  nueva es una notificación arriba a la derecha (`fe6ba769`). Graphite y Carbon usan el acento que promete
  Settings (gris, blanco), no azul: foco y notificaciones lo siguen (`--info`/`--focus-ring` = `--app-accent`).
  Modelo y esfuerzo en selectores separados en el composer (Chat y Dev; esfuerzo = pastilla con menú, como
  Auto-edit); flows `ui:gate` ajustados. Captura `docs/done/evidence/UI-effort-pill/`.
  Editar un mensaje: sin diálogo; editor dentro del mensaje, y solo al enviar se descarta lo posterior (como los
  ADE); sale por el Send del composer con su modelo y esfuerzo. `ui:gate chat-rewind` 6/6. Dev igual (no tenía
  Edit): retrocede solo la conversación, los archivos quedan; `ui:gate dev-rewind` 3/3 con turno real de Haiku.
  Pestañas de Dev en la barra superior, a la altura del logo; la activa se funde con el panel (como un navegador);
  sin líneas bajo la cabecera ni junto al sidebar. `ui:gate` shell-look 75/75, dev-session-tabs 50/50, dev-terminal 18/18.
  Alertas (borrar proyecto, confirmar, descartar, Settings) con borde neutro; rojo solo el título y el botón.
  Sin delegación: fixes de una a cinco líneas, hechos por el cerebro con captura.
- [x] **USO.83 — OrchestOS escribe sus archivos internos en el repo del usuario.** (prueba La Cosecha, 2026-12-04,
  fallo c) En `la-cosecha-orchestos` quedaron versionados `.orchestos/agent-home/claude/CLAUDE.md` y `settings.json`
  (commit `04e635b`). Causa: el agent-home se crea al abrir el chat, antes de que el proyecto sea repo; la exclusión
  vive en `.git/info/exclude` (`git-exclude.ts`) y no se puede escribir sin `.git`, así que el `git init && git add -A`
  posterior lo versionó. Arreglo: `ignoreSelf` deja un `.gitignore` con `*` dentro de `.orchestos/agent-home/`
  (`cli-registry.ts`) y `.orchestos/worktrees/` (`sandbox.ts`): quedan fuera aunque git llegue después. Test nuevo en
  `cli-registry.test.ts` (rojo sin el arreglo, verde con él); 4 asserts de "worktrees vacío" ajustados a
  `['.gitignore']`. `bun run test:coverage` 3462/0; `tsc` 0. Los commits `chore(tasks)` de `tasks.yaml` en la historia
  del usuario pasan a USO.83.1.
  Ejecutado por: claude-opus-5-5 (fix chico) + gpt-6-luna (mecanico, 4 asserts) · revisión qa (gpt-6.1-sol): sin defectos · Spec: docs/specs/USO.83.md
- [x] **USO.83.1 — Las tareas de OrchestOS salen del repo y de la historia del usuario.** (Carlos, 2026-12-04: "hagamos
  lo correcto") Hoy cada cambio de estado de una tarea escribe `tasks.yaml` en la raíz del proyecto del usuario y lo
  commitea (`chore(tasks): add …`, `… pending`; `commitTasksYaml` en `src/dashboard/handlers/tasks.ts:444,481,804,839`
  y `src/run/commit-tasks-yaml.ts:50`); en La Cosecha, 2 commits y un archivo de 177 líneas que el usuario no pidió.
  Lo correcto: el estado de las tareas vive en `.orchestos/` (excluido) o en la DB, y el árbol limpio no depende de
  commitearlo. Toca 22 archivos que leen `tasks.yaml`: plan corto (dónde vive, cómo lo ve el worktree, migración de
  proyectos existentes) y GO antes de código.
  Hecho 2026-12-05 (GO de Carlos): tareas en `.orchestos/tasks.yaml` (info/exclude), `tasksPath()` única ruta y
  resuelve el repo principal desde un worktree (memoizado por raíz); sin `commitTasksYaml`/`commitFinalTaskState`; el
  `tasks.yaml` de la raíz se copia una vez y no se toca. Flujo ui-gate `tasks.mjs` al día. `test:coverage` 3409/0.
  En vivo (`docs/done/evidence/USO.83.1-live.log`): legado copiado, crear y borrar sin commits, árbol limpio. Lanzar y
  cerrar con agente real: sin probar en vivo (NORTE.1 lo cubre).
  Ejecutado por: gpt-6.2-sol (criterio) y gpt-6-luna (mecanico, ui-gate); verificó Opus 5.5 · Spec: docs/specs/USO.83.1.md
- [x] **USO.88 — Un servidor en segundo plano deja la tarea colgada hasta el timeout.** (NORTE.1 corrida 8) El
  agente dejó `vite preview` en un Bash de segundo plano; `claude -p` emite `result` pero no sale mientras ese hijo
  viva (probado: `result` a los 3 s, salida a los 50 s con un `sleep 45`; luego hace un 2.º turno). OrchestOS
  esperó 20 min sin salida → `timedOut` → `paused`, y descartó una web terminada. Arreglo: tras `result`, 60 s sin
  salida nueva → se cierra el árbol y la respuesta vale (`startRunTimers().settle`, `external.ts`); salida nueva
  (2.º turno) lo cancela. Codex/OpenCode: sin verificar si un hijo en segundo plano los retiene igual.
  Hecho 2026-12-07: tests nuevos de `run-timers` 2 rojos sin el arreglo, verdes con él; `test:coverage` 3427/0;
  `tsc` 0. qa (Codex) halló que un 2.º turno pegado al `result` en el mismo chunk no cancelaba el settle → `touch`
  por línea; su repro, verde. En vivo: **sin probar** (la corrida 9 murió por cupo antes del `result`).
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **USO.87 — En Auto-edit, cada comando del agente espera aprobación.** (NORTE.1 corrida 2) `decideApproval`
  (`src/run/approvals.ts:39-53`) aprueba solo ediciones y comandos `readOnly`; cualquier otro comando dentro del
  proyecto (`npm install`, build, tests) pide aprobación y el agente queda inmóvil hasta que alguien la da. Choca con
  la esencia (`AGENTS.md:11`: "corre build/tests e itera"); el mapa USO.70 fila 25 dejó la aprobación con "pausa
  visible", sin decidir qué pide el modo por defecto. GO de Carlos (2026-12-05) a la recomendación: Auto-edit aprueba también los
  comandos dentro del worktree de la tarea (el trabajo se mergea tras QA y es reversible); fuera del proyecto,
  `git push`/publicar y rutas protegidas siguen pidiendo aprobación. Spec listo: `docs/specs/USO.87.md`.
  Hecho 2026-12-05: `isIrreversibleCommand` (push, publish, `gh pr merge`/release/repo delete, deploy `--prod`) y
  Auto-edit aprueba el resto de comandos dentro del proyecto; texto del modo "Edits and runs commands; asks before
  publishing". `tsc` 0; `test:coverage` 3426/0. Gate en vivo: NORTE.1 corrida 3.
  Ejecutado por: gpt-6-luna (mecanico); qa (gpt-6.1-sol): sin defectos; verificó Opus 5.5 · Spec: docs/specs/USO.87.md
- [x] **USO.85 — Un tope de 20 min de reloj corta a un agente que sigue trabajando.** (NORTE.1, línea base 1) El
  ejecutor de Claude (`src/run/executors/external.ts:87`, igual Codex `codex.ts:68`) mata el proceso a los 20 min
  aunque emita salida; la tarea queda `paused` y el trabajo, en el worktree. Una web completa no cabe. GO de Carlos
  (2026-12-05): `external.timeoutMs` (20 min) cuenta minutos sin salida; techo fijo de 2 h de reloj
  (`docs/specs/USO.85.md`).
  Hecho 2026-12-05: `src/run/executors/run-timers.ts` (cada chunk de stdout reinicia el tope; `MAX_RUN_MS` 2 h) en
  Claude, Codex y OpenCode; mensaje "no output for …" o "… total". Tests 77/0; `test:coverage` 3425/0. En vivo: próxima
  `bun run norte`. Ejecutado por: mecanico; revisó qa (Codex: sin defectos); verificó Opus 5.5
- [x] **USO.86 — La tarea creada desde el chat queda `pending` y pide "Approve & Run".** (NORTE.1, línea base 1; ya
  visto el 12-04) Diagnosticar si el agente no llamó `run_task` o si la política de aprobación la retuvo
  (`chat.ts:1555-1572`, `tasks.ts:624-687`) y arreglar la causa: con Auto-edit, pedir el run basta.
  Hecho 2026-12-05: causa = la tarea tenía `AGENTS.md` (ya existente) en `output` y `chat.ts` retenía toda tarea que
  tocara un archivo existente (decisión del 2026-09-04, superada por "libertad con verificación" del 12-01: el run va
  en worktree y se mergea tras QA). Ahora solo retiene `permissionMode: manual`, en la creación y en `run_task`; el
  prompt del chat ya no anuncia esa espera (hallazgo de qa). Tests 40/0, rojo sin el fix. En vivo: próxima `bun run norte`.
  Ejecutado por: mecanico (3 rondas, 1 por spec incompleto); revisó qa (Codex); verificó Opus 5.5
- [x] **USO.86.1 — CI rojo tras USO.86.** (CI `47548387601`) 5 tests de `chat-r5-reliability.test.ts` contaban con la
  retención por archivo existente; ahora lanzan un run real y su stdout rompe el JSON. Fixture a `permissionMode: manual`.
  Hecho 2026-12-05: `test:coverage` local 3425/0 (antes 3420/5, mismos 5 que CI). Causa del hueco: USO.86 se subió
  corriendo solo los tests de los archivos tocados. Ejecutado por: mecanico; verificó Opus 5.5
- [x] **USO.89 — Un CLI roto se muestra como `ENOEXEC` crudo.** (Carlos, 12-10, Design Feedback) `~/.local/bin/claude`
  apunta a un `claude.exe` que es un script de una línea sin shebang ("claude native binary not installed": el
  postinstall de npm no corrió) → `posix_spawn` da `ENOEXEC` y la UI lo muestra tal cual. La sonda de proveedores
  debe ejecutar el binario y, si no arranca, mostrar "Claude CLI no instalado correctamente" con la acción para
  repararlo (reinstalar), para cualquier CLI.
  Hecho 13-12: la sonda `--version` distingue "no arranca" (`ENOEXEC`/`EACCES` al lanzar) de un fallo cualquiera y
  marca `broken`; Settings → Providers muestra "Not installed correctly" + "Reinstall" (mismo endpoint de update:
  npm reinstala y corre el postinstall). `spawnCli` (ejecutores Claude/Codex/OpenCode), el catálogo de modelos y
  `codex-app-server` traducen el error a "<cli> is not installed correctly… Reinstall it in Settings → Providers";
  `spawnTree` queda neutro (un script del proyecto sin permiso conserva su error). En vivo: dashboard aislado con un
  `claude` sin shebang primero en PATH → `/api/providers` broken y fila capturada
  (`docs/done/evidence/USO.89-live.json`). Tests con spawn real; `test:fast` 3662/3662. QA Opus
  5.5: 3 hallazgos (traducción global, catálogo y app-server crudos) corregidos. Sin probar: Windows.
- [x] **USO.90 — Proyectos muertos de tests: no crearlos y mostrarlos en Storage (macOS y Windows).** (Carlos,
  12-11, GO) Medido 12-11: `$TMPDIR` con 16 775 entradas (2,5 GB, 7 473 con más de 7 días); los mayores son
  `writer-lock-*` (5 753, `scripts/writer-lock.test.ts:11`) y `orchestos-plan-gate-*` (3 729,
  `scripts/plan-gate.test.ts:29`). T3/Paseo los ofrecen como proyectos porque leen el historial de los CLI:
  1 070 carpetas `~/.claude/projects/-private-var-folders-*` (124 MB) y 124 sesiones de Codex con `cwd` en
  `/var/folders`. Todo con `os.tmpdir()` y `path` (en Windows `%TEMP%`, rutas sin distinguir mayúsculas,
  `rmSync` con reintentos; lo bloqueado se reporta "en uso").
  - [x] **USO.90.1 — Los tests no dejan restos.** Arreglar cada test que deja carpetas (medido con la suite en un
    `TMPDIR` vacío) y un check en `test:coverage`: corre la suite con `TMPDIR`/`TEMP`/`TMP` propio y falla si queda
    algo. Probado en rojo y verde; corre también en `windows-smoke`.
    Hecho 12-11: 10 tests limpian sus temporales; el preload de tests borraba su home con `process.on('exit')`,
    que Bun no dispara → `afterAll` global; `test:coverage` corre la suite con `TMPDIR`/`TEMP`/`TMP` propio y falla
    si queda algo (excepto cachés de Bun `.bun-<uid>-<hash>.*`, `node-compile-cache`, `opencode`, `xcrun_db`).
    Rojo: test sonda `leak-*` → `temp leak: … leak-0VT6oT`, exit 1. Verde: `test:coverage` 3584/0, sin restos,
    351 s; lint ok. Windows: `plan-gate.test.ts` sale del directorio antes de borrarlo; `windows-smoke` corre
    `bun test` sin el check (pendiente correrlo allá con `test:coverage`).
    Ejecutado por: mecanico (tests y check); Opus 5.5 (preload, allowlist, chdir); revisó qa (4 hallazgos, 3
    corregidos; el 4.º, fallo de gpg en un fixture, descartado por borde).
  - [x] **USO.90.2 — Storage: "Proyectos huérfanos".** Sesiones de Claude/Codex cuyo `cwd` (leído del `.jsonl`, no
    del nombre de la carpeta) ya no existe o cae dentro de `os.tmpdir()`, y restos de OrchestOS en `os.tmpdir()`;
    preseleccionados. Gate en vivo: dashboard real, captura.
    Hecho 12-11: Claude y Codex separan "Test projects" (`cwd` en `os.tmpdir()`, `/tmp` o `/private/tmp`;
    preseleccionado) de "Missing folders" (`cwd` inexistente fuera de temp: historial real de proyectos movidos,
    p. ej. `~/Documents/projects/orchestos`; no preseleccionado). Temp: "OrchestOS leftovers" por prefijo, más de 1 día,
    carpetas vacías incluidas. Borrado: chmod + reintento, `EBUSY` → "N in use"; nombres protegidos sin distinguir
    mayúsculas (Windows). Tests `src/storage` 16/0; `test:fast` 3591/0; lint ok. qa: 5 hallazgos, 3 corregidos
    (mayúsculas, `/tmp` enlazado, padre que no se puede borrar aborta el lote); 2 descartados (cwd mixto en una
    carpeta de Claude, que no ocurre porque la carpeta sale del cwd; carrera de rename con rmdir de carpeta vacía).
    Gate en vivo: navegador (Playwright), Settings → Storage antes y después; capturas locales `docs/done/evidence/USO.90/`.
    Ejecutado por: criterio (escáner) + Opus 5.5 (separación test/missing, carpetas vacías, fixes de qa).
  - [x] **USO.90.3 — Los gates en vivo borran sus sesiones.** Al terminar, `gate:evidence` y `scripts/norte/run.mjs`
    borran las sesiones de CLI con `cwd` dentro de su temporal (mismo escáner que USO.90.2). HOME temporal
    descartado: Claude y Codex perderían la sesión iniciada.
    Hecho 12-11: `removeSessionsUnder(dir)` (`src/storage/transcripts.ts`) borra las sesiones de Claude/Codex con
    `cwd` dentro del temporal del gate, incluidas las recién escritas (sus CLI ya terminaron); la memoria y los
    nombres protegidos se conservan. Lo llaman `gate:evidence` y `scripts/norte/run.mjs` antes de borrar su temporal
    (best effort). Tests 53/0; `test:fast` 3593/0; lint ok. Sin corrida en vivo de un gate con CLI real (cuesta un
    turno de agente): queda para la próxima corrida de NORTE, que lo deja visible en Storage → Test projects.
    Ejecutado por: mecanico + Opus 5.5 (sesiones recientes del propio gate).
  - [x] **USO.90.4 — Limpieza única de lo existente** con el botón de USO.90.2; solo restos de OrchestOS.
    Hecho 12-11 vía `POST /api/storage/clean` (`claude-orphans`, `codex-orphans`, `temp-orchestos`): 1,68 GB y 165 135
    archivos; `$TMPDIR` 16 168 → 2 588 entradas; `~/.claude/projects` 962 → 45 carpetas; `memory/*.md` 315 → 315.
- [x] **USO.94 — Editor y diff como VS Code: archivo completo, todos los lenguajes, colores de VS Code.** (Carlos,
  12-11, GO; va antes de USO.93) Hoy: `DevDiffPanel.tsx` pinta el `git diff` crudo (solo bloques de cambios, texto
  en rojo/verde, sin sintaxis); `CodeEditor.tsx:26` conoce 7 lenguajes (HTML y el resto, sin resaltado);
  `CodeEditor.tsx:72` colorea todo con 4 colores de la app. Hacer: (1) diff con `@codemirror/merge`
  (`unifiedMergeView`; lado a lado → `MergeView`): archivo completo con sintaxis, fondo verde/rojo tenue por línea,
  sin cambiar el color de las letras, zonas sin cambios plegadas y expandibles; (2) `@codemirror/language-data`:
  ~100 lenguajes a demanda por extensión; (3) paleta de tokens de VS Code Dark Modern (Light Modern en tema claro):
  keyword, función, tipo, variable, propiedad, string, número, etiqueta/atributo HTML; (4) bracket pair colorization
  con los 3 colores de VS Code. Sin CSS nuevo (tema dentro de CodeMirror). Cierre: capturas lado a lado con VS Code
  (`.ts`, `.html`, `.py` y un diff) en el dashboard real; spec en `docs/specs/USO.94.md` antes de delegar.
  Cerrado 12-11: `code-theme.ts` (language-data a demanda, paleta Dark/Light Modern, brackets por profundidad,
  claves JSON), diff de archivo completo con `@codemirror/merge` (unified/split, plegado, fondo por línea, paleta
  colorblind, ignore whitespace propio), `/api/git/diff` devuelve `original`/`modified` (binario o > 1 MB → patch).
  Bundle con `splitting`: `main.js` 1,9 → 1,08 MB. QA cruzado: 5 hallazgos corregidos con test. Evidencia:
  `ui:gate diff-view appearance dev-session-tabs editor-languages` 99/99 (`docs/done/evidence/USO.94/`, capturas
  lado a lado con VS Code `vscode-*.png`). Pendiente menor: selector CSS dentro de `<style>` y resaltado por
  carácter del cambio (VS Code los tiene).
  Gate en vivo: Playwright en dashboard real con home temporal, `docs/done/evidence/USO.94/ui-gate-result.json`.
- [x] **USO.95 — El prompt del chat dice las herramientas que el agente tiene de verdad.** (Carlos, 12-12, crítica
  de un agente corrido desde OrchestOS.) Auto-edit da a Claude `Read,Glob,Grep,Edit,Write` sin Bash
  (`external.ts:600-602`), pero el prompt le dice "run one-off commands with your own shell; never ask the user"
  (`chat-context.ts:270`). Las herramientas cambian por modo y vista (`chat.ts:1097`) sin que el prompt lo diga.
  `create_task` "solo si lo pide" se repite en `:270`, `:300` y `:316`. Hecho = texto derivado de las herramientas
  ofrecidas, sin repetición, con test que cruza cada modo × agente contra su lista de herramientas.
  Hecho: `ownShell` (Codex al editar; Claude solo en Full access, `chat.ts`) decide el texto; sin shell → comandos
  por run_in_terminal; con shell → build/test propios e installs por run_in_terminal (el sandbox de Codex no tiene red,
  `codex-app-server.ts:924`); `run_readonly` ya no dice "not your own shell / tests not available" al editar;
  create_task una sola vez. 25 tests de `chat-context`, typecheck, lint. QA Opus 5.5: 3 hallazgos corregidos.
  Sin delegación: fix chico del cerebro.
  12-13: quedaba la nota "for task executors… not this chat" en la línea `Commands:` del perfil
  (`chat-context.ts:97`), contraria a la instrucción de correr tests; retirada.
- [x] **USO.81 — Dev abre la sesión de un proyecto borrado.** (La Cosecha, fallo a) En un navegador nuevo, Dev abre la
  sesión `85b8440f` de Demo Agro (proyecto borrado): `GET …/messages` 410. Debe abrir la del proyecto actual o
  ninguna. El prompt largo de la prueba cayó además en la sesión "hola" activa (fallo h): ver si es el mismo origen.
  Causa (12-10): el historial global (`GET /api/chat/sessions?archived=1` → `listChatSessions(undefined)`) traía
  sesiones de proyectos quitados (`removed_at`) y el cliente pedía sus mensajes → 410. Arreglo: la consulta excluye
  proyectos quitados (`src/db/chat-sessions.ts`); restaurar el proyecto las devuelve. Test `USO.81` en
  `chat-sessions.test.ts` (rojo sin el arreglo). En vivo: perfil limpio sin petición a la sesión. El fallo h no se reprodujo.
  Sin delegación: fix chico del cerebro (un archivo + test).
  Ejecutado por: claude-opus-5-5 (fix chico) · revisión qa (gpt-6.1-sol): sin defectos · Gate en vivo: docs/done/evidence/USO.81/live.log
- [x] **USO.84 — "I write code" decide si se ven el diff, el editor y la terminal.** (Carlos, 2026-12-04: "si yo pongo
  sí, se ve todo; si pongo no, no se muestra"; quien programa quiere ver el diff, como en otros ADE) El ajuste ya existe
  (Settings › General, `OrchestSettingsView.tsx:2057-2066`, `PUT /api/profile`) pero hoy solo entra al contexto del
  chat (`chat.ts:1746`). Con "sí": todo visible, como hoy. Con "no": chat, preview, capturas y criterios con evidencia;
  diff, editor y terminal ocultos, sin borrar nada. Auditoría de Settings del 2026-12-04 (`leer`, solo código): 88
  controles, todos guardan y se leen; sin maquetas; sin confirmar el consumidor de API keys y URL de Ollama.
  Hecho 2026-12-05: con "no" se ocultan inspector Files/Diff/History, pestañas de diff y archivo, Go to File,
  terminal (barra, atajo, pestañas) y "View diff" del hilo; sesiones y Preview siguen; `null` = todo visible.
  `test:coverage` 3410/0. Gate en vivo: Playwright sobre el dashboard real, ambos valores
  (`docs/done/evidence/USO.84-live.log`).
  Ejecutado por: gpt-6.2-sol (criterio); verificó Opus 5.5 · Spec: docs/specs/USO.84.md

- [x] **USO.93.5 — Deslizar la navegación y el inspector sin deformar el contenido.**
  Hecho: navegación e inspector se desplazan 16 px al alternar por botón o atajo. Conservan ancho, sin escala.
  Gate en vivo: navegador Playwright, shell-look 75/75 y dev-session-tabs 65/65. `docs/done/evidence/USO.93.5-live.json`
  Ejecutado por: claude-sonnet-5-5 · Spec: docs/specs/USO.93.5.md

- [x] **USO.93 — Micro-interacciones: el estado del agente se ve en todas partes.** (Carlos, 12-11, después de
  USO.90; referentes Orca y Claude Desktop) Hoy: solo un spinner en la pestaña de Dev (`DevSessionTabs.tsx:194`),
  `shimmer` al pensar y 95 `transition-colors`; "reducir movimiento" solo en 3 componentes. Primero: grabar Orca y
  Claude Desktop con un agente trabajando, lado a lado con OrchestOS. Primer lote: (1) estado del agente en
  sidebar y pestaña (trabajando / espera aprobación / listo / falló), (2) entrada de bloques en el hilo. Después:
  composer (Send→Stop, mensaje que viaja), feedback de acciones (copiar, guardar, update de CLI), paneles con
  ancho animado, skeletons. Reglas: 2–3 duraciones y una curva comunes, solo `opacity`/`transform`,
  `prefers-reduced-motion` en todo, sin CSS nuevo (Tailwind + `motion`); cada pieza se cierra con grabación.
  Referencia vista por Carlos (12-11): en Orca, al terminar el agente la pestaña se tiñe de amarillo translúcido
  (aviso "listo, mira esto") y aparece un icono pequeño a la izquierda del logo del agente. Bundles de Orca: entrada
  de tarjeta 240 ms `cubic-bezier(.2,0,0,1)`, salida 180 ms `cubic-bezier(.4,0,1,1)`, bloques del chat fade 300 ms
  `ease-out`, todo anulado con reduced-motion. Hoy en OrchestOS "listo" no avisa: la pestaña solo tiene spinner
  mientras corre (`DevSessionTabs.tsx:191`) y la sidebar un check gris, sin estado de fallo (`ShellSidebar.tsx:402`).
  Lote 1a hecho 12-11 (GO de Carlos: mismo mensaje que Orca sin copiarlo): estado en el
  icono del agente (`AgentStatusIcon.tsx`) en pestaña, hilos y agentes de la sidebar: anillo que gira = trabajando,
  punto 6 px = listo sin ver (acento) / aprobación (ámbar, pulso 4 s) / falló (rojo); se limpia al abrir; sin ver
  persiste en `localStorage`. Gates: tsc, lint, 5 tests, `ui:gate dev-session-tabs` 50/50,
  `dev-tab-close-running` 10/10, `notifications` 10/10, `appearance` 23/23. Ejecutado por: gpt-6.2-sol (criterio).
  Lote 1b hecho 12-11: "delegando" (Carlos: Orca usa lucide `activity`; aquí el anillo se parte en dos arcos).
  Servidor: `delegating` en la lista de sesiones, del turno en memoria (`chat-turn-registry.ts`, `Agent`/`Task`
  pendientes). Solo Claude: en `~/.codex/sessions` no hay ninguna llamada real a `spawn_agent` → Codex `false`
  hasta tener captura. Gates: tsc, lint, 60 tests, `ui:gate dev-session-tabs` 50/50, `dev-tab-close-running`
  10/10, `notifications` 10/10. Ejecutado por: gpt-6.2-sol (criterio; 2 paradas por spec incompleto).
  Lote 1c hecho 12-11 (Carlos: "si estoy en otro tab y termina, ¿me entero?"): `GET /api/chat/activity` (turnos
  activos de todos los proyectos, en memoria) y la fila del proyecto muestra el estado agregado aunque esté plegada.
  Aprobación de otros proyectos fuera (la calcula la UI con `tasks.yaml`). Gate: `dev-session-tabs` 53/53 con
  capturas de "listo sin ver" (`docs/done/evidence/USO.93-1c-live.json`), `dev-tab-close-running` 10/10,
  `notifications` 10/10, 62 tests. Ejecutado por: gpt-6.2-sol (criterio; 1 parada por spec).
  Visto en captura: la señal de "listo sin ver" es muy discreta (punto de 6 px, línea de 2 px); Carlos decide si
  sube. Lote 1d (13-12): ver USO.93.1.
  Lote 2 hecho 13-12 (entrada de bloques): cada bloque que crece el turno en vivo (razonamiento, texto, grupo de
  herramientas) entra con fundido 300 ms ease-out (`blockEnter`, `springs.ts`); lo ya presente al abrir un turno
  retomado no anima; reduced-motion → opacidad 1. Causa hallada: `<AnimatePresence initial={false}>` del turno en
  vivo dejaba `initial:false` memorizado en el contexto de Motion y anulaba toda entrada debajo (también la burbuja).
  Gate nuevo `ui:gate turn-blocks` 2/2 (Claude haiku, real); `chat-streaming` 26/27 (rojo previo: anillo de
  contexto con ventanas de 1M, mismo origen que `shell-look`). QA Opus 5.5: 2 defectos corregidos (bloques con
  clave por `seq` del primer paso, no por índice; bloque en vivo remontado por sesión); efecto declarado: al abrir un
  chat que ya trabaja, el bloque en vivo entra con fundido de 150 ms. tsc, lint, `test:fast` 3655/3655.
  Ejecutado por: claude-opus-5-5 (fix chico del cerebro).
  Lote 3a hecho 13-12 (composer Send→Stop): la flecha y el cuadrado se cruzan (opacidad + escala, `spring.fast`);
  reduced-motion → instantáneo; tooltip "Detener" → "Stop" (UI en inglés). Gate `chat-stop` 26/26 con paso nuevo
  (un solo icono en Stop). `test:fast` 3655/3655. QA Opus 5.5: sin defectos. Entrada del mensaje en USO.93.3.
  Lote 3b hecho 13-12 (feedback de copiar): `IconSwap` (`components/ui/icon-swap.tsx`) cruza iconos en la misma
  celda de grid; lo usan Send/Stop y los 6 botones Copy→Check de Chat y Dev. Gates `chat-stop` 26/26 y
  `chat-answer-actions` 8/8 (paso nuevo en Chat y Dev). QA Opus 5.5: sin defectos. Copy URL del Preview cierra su
  menú al copiar: sin check a propósito. Update de CLI en USO.93.4.
  Lote 3c hecho 13-12 (reduced-motion en todo): skeleton `pulse` y punto `ping` → `motion-safe:`; el shimmer de
  "Thinking…" lleva `motion-reduce:animate-none!` en sus 5 usos (`!`: `.shimmer-text` va sin capa y gana a la
  utilidad; medido en Chromium). Spinners se quedan (progreso). Test `lib/reduced-motion.test.ts` (rojo verificado con
  `hover:`, `.ts` y shimmer sin freno). QA Opus 5.5: 2 escapes del test, corregidos. El lint impide crecer el CSS.
  Hecho: estado del agente, bloques, acciones, movimiento reducido, actualizaciones y paneles. Detalle en docs/done/bloque-USO.md.
  Gate en vivo: navegador Playwright, paneles con y sin movimiento. `docs/done/evidence/USO.93.5-live.json`
  Ejecutado por: claude-sonnet-5-5 y gpt-6-luna · Spec: docs/specs/USO.93.md

- [x] **USO.78.1 — Tarjeta Solo/Team: etiqueta del modelo y oferta única.**
  Hecho: código en `c618f177`. «Solo Opus 5.5» coincide con el composer. «Use Codex» reaparece al guardar Solo.
  Gate en vivo: navegador Playwright, tarea terminada con revisión, recarga y GET de config. `docs/done/evidence/USO.78.1-live.json`

- [x] **USO.100 — Detener, cerrar pestaña y archivar por separado.** GO de Carlos, 14-12.
  En Dev, Stop interrumpe únicamente el turno de esa sesión y deja pestaña, historial y cambios disponibles.
  La X de la pestaña conserva Ask / Stop it / Keep running. En la barra lateral se archiva solo desde el menú.
  Texto visible: «Stop» identifica el turno que se interrumpe. «Archive» distingue enviar a History de cerrar una
  pestaña. El menú necesita un nombre accesible. Sin borrar sesiones ni cambiar tareas o procesos independientes.
  Hecho: Stop conserva el hilo en Dev y bloquea otro envío hasta que termina la cancelación. QA Opus 5.5.
  Gate en vivo: Playwright dev-tab-close-running 18/18, chat-settings 19/19, aud25-ui 14/14. `docs/done/evidence/USO.100-live.json`
  Ejecutado por: claude-sonnet-5-5 · Spec: docs/specs/USO.100.md

Movidos desde `PLAN.md` el 2026-12-15.

- [x] **USO.94.1 — Nits del editor como VS Code: CSS y diff por carácter.** (pendiente menor de USO.94)
  Hecho 12-14: CSS, también dentro de `<style>`, con la paleta CSS de VS Code (selectores `#D7BA7D`/`#800000`,
  propiedades, valores, at-rules) vía clases `cm-css-*` con ámbito CSS (`code-theme.ts`); en archivos `.css` también
  sin ámbito, para que el diff pinte las líneas borradas. Diff unificado y dividido con resaltado por carácter encima
  del fondo de línea (`DevDiffPanel.tsx`, paleta normal y daltónica). Límite: dentro de `<style>` de un HTML, las
  líneas borradas usan la paleta general (`@codemirror/merge` las pinta sin ámbito).
  Gate en vivo: Playwright `bun run ui:gate editor-languages diff-view` 40/40 y 20/20 en dashboard real, 4 temas;
  `docs/done/evidence/USO.94.1/ui-gate-result.json` + capturas. Pasos nuevos rojos sin el cambio (selector azul).
  QA Codex 2 rondas: 2 hallazgos arreglados con paso de gate (sintaxis de líneas borradas; CSS borrado).
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: archivos ya en contexto.

- [x] **USO.92 — El update de Codex falla si el dashboard corre dentro de Orca.** Orca exporta `CODEX_HOME` de su
  cuenta (`…/orca/codex-accounts/…/home`); `provider-update.ts:84` lo hereda y `codex update` no reconoce su
  instalación standalone en `~/.codex/packages/standalone` ("Could not detect the Codex installation method").
  Arreglo: la detección standalone devuelve `CODEX_HOME=<home>/.codex` para el update. Además: guardar la salida
  del último update (hoy se pierde al recargar) y revisar que chats/tareas de Codex no usen la cuenta de Orca.
  Hecho 12-11 (update): la detección standalone devuelve `env.CODEX_HOME=<home>/.codex` y `provider-update.ts` lo
  aplica sobre el entorno heredado. Rojo/verde: sin la línea, `provider-update.test.ts` 14/1; con ella 19/0. Gate en
  vivo: dashboard reiniciado con el `CODEX_HOME` de Orca; Carlos actualizó desde el navegador → `codex-cli 0.177.1` en
  `~/.codex/packages/standalone/current`, `/api/cli-updates` sin update de Codex. Ejecutado por: Opus 5.5.
  Hecho 12-14 (cuenta de Orca): chats, tareas y sondeos de Codex ya usan `~/.codex` (`cli-registry.ts:326` enlaza
  su `auth.json`; `path-policy.ts:146` descarta un `CODEX_HOME` heredado); solo la identidad de Settings leía el de
  Orca (`providers.ts:75`). Ahora lee `~/.codex/auth.json`. Rojo/verde: `providers.test.ts` 16/1 → 17/0. En vivo,
  dashboard con el `CODEX_HOME` de Orca: `/api/providers` muestra la cuenta de `~/.codex` (aquí ambas tienen el mismo
  correo: no discrimina; discrimina el test). Ejecutado por: Opus 5.5 (fix chico); Sin delegación: fix de una línea.
  Hecho 12-14 (salida del update): el servidor guarda el último fallo por CLI (`lastFailure` en `/api/cli-updates`,
  atado a la versión desde la que falló; un éxito lo borra) y el popover lo muestra al abrirse, también tras
  recargar. La salida pierde las líneas con credenciales (`redactUpdateOutput`) y un recorte nunca deja media
  cabecera (`tailOutput`). Tests: `cli-update-status` + `provider-update` 23/0. En vivo: dashboard real, Codex de
  prueba instalado "por npm" con un `npm` que falla de verdad, recarga y captura
  (`scripts/live/uso92-update-salida.mjs`, `docs/done/evidence/USO.92/`). QA Codex 3 rondas: 8 hallazgos arreglados
  con test; 1 descartado (misma versión re-anunciada tras retirarse: el fallo sigue siendo cierto).
  Gate en vivo: Playwright en dashboard real, `docs/done/evidence/USO.92/result.json` + captura `after-reload.png`.
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: archivo ya en contexto, diff chico.

- [x] **USO.93.1 — Distinguir la pestaña seleccionada de la que terminó sin leer.**
  Hecho: subrayado en selección (incluido Browser), tinte y punto en listo sin ver. Typecheck, lint y 4 tests.
  Gate en vivo: Playwright dev-session-tabs 65/65, dev-tab-close-running 13/13 tras fallo intermitente en USO.93.2. docs/done/evidence/USO.93.1-live.json
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93-1d.md

- [x] **USO.93.2 — Impedir que el refresco de proyectos reabra la última pestaña cerrada.**
  Stop and close intermitente, cancelado en DB y pestaña visible. Evidencia en docs/done/evidence/USO.93.1-live.json.
  Hecho: el refresco respeta la lista vacía. Entrar en Dev sigue restaurando la sesión. Test de regresión, typecheck y lint.
  Gate en vivo: Playwright dev-tab-close-running 13/13, dev-session-tabs 65/65. docs/done/evidence/USO.93.2-live.json
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93.2.md

- [x] **USO.93.3 — Entrada del mensaje enviado en Chat y Dev.**
  Hecho: desplazamiento breve sin escala (240 ms), instantáneo con movimiento reducido. 12 tests, typecheck y lint.
  Gate en vivo: Playwright turn-blocks 4/4 (x final de −12 a 0 tras corrección), chat-stop 26/26. `docs/done/evidence/USO.93.3-live.json`
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93.3.md

- [x] **USO.93.4 — Mostrar una sola vez el resultado de actualizar un CLI y permitir reintentar.**
  Hecho: error desplegable sin duplicar, al reintentar se limpia y el éxito sustituye al botón. QA Opus 5.5.
  Texto visible: «Updated» confirma la acción cuando la versión tarda en llegar y el check solo sería ambiguo.
  Gate en vivo: navegador Playwright con npm aislado, fallo y reintento. `docs/done/evidence/USO.93.4-live.json`
  Ejecutado por: claude-sonnet-5-5 y gpt-6-luna · Spec: docs/specs/USO.93.md

- [x] **USO.96 — "Qué cambió desde tu último turno" en vez de repetir todo el estado.** (misma crítica.) Hoy cada
  turno reinyecta el bloque completo de tareas (`chat-context.ts:157`) y nada avisa de commits u horas pasadas.
  Propuesta: al retomar sesión, un bloque corto de diferencias (commits desde el último turno, tareas que cambiaron,
  tiempo transcurrido) y el estado completo solo en el primer turno. Plan corto y GO de Carlos antes de tocarlo.
  Confirmado 12-13 por el asistente trabajando desde dentro: el snapshot muestra demos viejas y tareas atascadas
  (`chat-4a0d…` pendiente, `chat-b9b3…` fallida) y ningún commit reciente. El plan debe decidir también qué tareas
  viejas salen del bloque (atascadas, de demos), no solo el diff.
  Análisis 12-13: el disparo es `chat-adapters.ts:160` (reinyecta `i.system` entero en `<orchestos-context-update>`
  cuando cambia el hash; la línea `Now:` ya se excluye en `codex-app-server.ts:81`). Las entradas `task/*` del bloque
  Memory repiten tareas y runs: también salen.
  Hecho 2026-12-13 (GO de Carlos: sección entera; `failed` > 3 días a contador): `src/chat/context-delta.ts`
  (`contextDelta`, sonda `GitProbe`) en Claude (`chat-adapters.ts`) y Codex (`codex-app-server.ts`); migración 48
  `last_context_*`; poda por último run; Memory sin `task/*`; lote de `NEXT.md` con `###` para que viaje entero;
  `server.ts` migra al arrancar directo (sin eso el chat fallaba con "no such column"). Tests de adaptador rojos con
  el código anterior; `tsc` 0; 293/0 en chat, executors, migraciones. En vivo: `docs/done/evidence/USO.96-live.md`
  (turno 2 = 308 bytes con el commit nuevo, frente a 7095 del system).
  QA cruzada (Codex, 12-13): 6 defectos con reproducción, corregidos con test rojo→verde: Codex marcaba el contexto
  como entregado antes de terminar el turno; HEAD que retrocede no se avisaba; líneas del lote (`Owner:`, `Now:`)
  abrían secciones o se perdían (el lote va indentado); CRLF y cercas largas en `NEXT.md`.
  Ejecutado por: Opus 5.5 (criterio, roster Claude: Codex sin cupo); verificó Opus 5.5 · Spec: borrado

- [x] **USO.97 — Verificar sin tumbar el servidor de desarrollo.** GO de Carlos, 14-12, solo comandos del perfil.
  En Dev con permiso de ejecución, ofrecer build, test y lint definidos por el proyecto. Devolver código de salida
  y salida acotada al agente. Mantener la terminal y el Preview activos. No ampliar permisos de Chat.
  Probar éxito, fallo y corrección en el mismo hilo, cancelación y timeout sin afectar al servidor.
  Revisión de seguridad independiente obligatoria (INS-2026-014).
  En `src/mcp/server.ts:444` separar la herramienta de `run_in_terminal` (`src/mcp/run-in-terminal.ts:10`).
  Entrada enumerada, sin argumentos libres. Resolver en servidor contra el perfil del proyecto activo y su
  política de ejecución. En Auto-edit autorizar solo verificaciones del perfil en el aislamiento del proyecto.
  Si no hay perfil, permiso o aislamiento, informar la causa. No ejecutar comandos arbitrarios ni heredar secretos.
  Gate en vivo con el mismo PID y URL de Preview antes y después. Probar también perfil ausente, orden manipulada
  y proyecto distinto. Revisar la frontera con otro proveedor antes de integrar.
  Hecho: herramienta `verify_project` (build/test/lint del perfil) en copia aislada con `sandbox-exec`, sin red ni
  secretos; procesos con grupo propio rastreados por sandbox. Autorización revalidada durante la ejecución.
  QA de seguridad Codex en 3 rondas (8 medios corregidos, sin altos). Límite aceptado: entre `contains` y `SIGKILL`
  un PID reutilizado (macOS asigna PID crecientes; la vía por identidad es API privada).
  Gate en vivo: `scripts/live/uso97-verificar.mjs` con Claude Sonnet, fallo → corrección en el mismo hilo, PID y URL
  de Preview estables, 403/404/400. `docs/done/evidence/USO.97-live.json`
  Ejecutado por: claude-sonnet-5-5 (r1, r2) · claude-opus-5-5 (arreglos de QA y gate)

- [x] **USO.96.1 — Cambios de Git sin commit entre turnos.** Extiende USO.96 sin reabrirlo. GO 14-12.
  Registrar el estado del árbol al preparar el turno. Tras el primero enviar solo las diferencias, incluidos
  cambios posteriores en un archivo ya modificado. Sin contenido de archivos ni estados repetidos.
  Verificar en Claude y Codex con HEAD fijo y sin perder el delta de commits.
  Extender GitProbe y contextDelta (`src/chat/context-delta.ts:13,113`), Claude (`chat-adapters.ts:171`)
  y Codex (`codex-app-server.ts:858`). Respetar el aislamiento por sesión y worktree. Acotar rutas y tamaño,
  distinguir estado desconocido de limpio y avanzar la referencia solo al entregar el turno. Pruebas con altas,
  borrados, renombres, staging, árbol limpio, sin Git, cancelación y dos turnos idénticos sin reinyectar el bloque.
  Hecho: `git status --porcelain=v2` con huella por ruta (XY + origen + tamaño/mtime, sin contenido), tope 2 000
  rutas y 20 líneas. La referencia avanza al entregar (Codex vía `afterSuccess`); sesión nativa nueva recibe solo el
  delta de Git. Diff leído por el cerebro.
  Gate en vivo: `scripts/live/uso96.1-cambios.mjs` en Claude Sonnet y Codex, HEAD fijo: turno 2 ve `added: draft.md`
  y `modified: notes.txt`, turno 3 `NONE`. `docs/done/evidence/USO.96.1-live.json`
  Ejecutado por: gpt-6.2-sol (criterio) · Spec: docs/specs/USO.96.1.md (borrado)

- [x] **USO.98.1 — Lote legible para el agente.** Extiende USO.98 sin cambiar el Markdown humano. GO 14-12.
  Separar objetivo, siguiente acción, resto del orden y decisiones. Conservar límites, tareas consultables
  y el prefijo estable (INS-2026-003). Probar el caso real de «1.» bajo «Orden» y ausencia de repeticiones
  al retomar.
  En `src/dashboard/handlers/chat.ts:1821` y `src/chat/chat-context.ts:247` transformar solo el lote del prompt.
  Mantener el paso 0 como preparación, el primer paso ejecutable como acción y las decisiones aparte. Sin
  duplicar el objetivo ni inventar una acción cuando falta. Verificar CRLF, cercas, encabezados internos,
  líneas Now/Owner, truncado explícito y un turno real que identifique la acción correcta sin preguntar.
  Hecho 2026-12-14: `chatBatch` (`src/chat/next-batch.ts`) arma Next action / Preparation (paso 0) / Then / Order
  notes / Goal / Pending decisions; sin pasos ejecutables no hay "Next action"; `batchFromNext` (`bun run next`)
  idéntico. Instrucción del bloque: hacer la acción sin preguntar; las decisiones quedan del usuario. Test del handler
  rojo sin el cambio, verde con él; `tsc` 0. En vivo Claude y Codex: `docs/done/evidence/USO.98.1-live.md`
  (`scripts/live/uso98.1-lote.mjs`). QA Codex 2 rondas: 8 hallazgos con test arreglados (cercas, sublistas, paso 0, párrafo/`###` que cierran un paso); 2 descartados: la salida de `bun run next` cambia solo con cercas sangradas o cierres con texto (ahora CommonMark), y una cerca sin cerrar dentro de un paso no se cierra con él.
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: fix chico con el archivo en contexto.

- [x] **USO.98 — El chat arranca con el lote de `NEXT.md` en contexto.** (análisis de continuidad, 2026-12-13, contra
  *Effective harnesses for long-running agents* de Anthropic) `/cut` reescribe `NEXT.md` (`src/chat/cut-prompt.ts`),
  pero el chat solo lo ofrece como "Continue. Start from NEXT.md." (`CutReportCard.tsx:6`) y su contexto ni lo nombra
  (`handlers/chat.ts:1791`): retomar depende de que el modelo decida leerlo. Mismo fallo que PROC.5 en el repo.
  Arreglo: el contexto del chat con proyecto lleva las secciones de lote de `NEXT.md` (estado, orden, decisiones
  pendientes; con tope), extraídas con el mismo parser que `bun run next`; `/cut` escribe esos encabezados.
  Hecho 2026-12-13: `src/chat/next-batch.ts` (parser común con `bun run next`, tope 4000) → bloque `## Batch in
  progress (NEXT.md)` en `buildChatSystemPrompt`; `projectNextBatch` con `resolveProjectPath` (symlink fuera → sin
  lote); `/cut` pide `## Status`/`## Next`/`## Pending decisions`, alineados por test con `BATCH_SECTIONS`. Test del
  handler rojo sin el lote, verde con él; `tsc` 0; `src/chat/` + `next.test` + `chat-cut.test` verdes. En vivo:
  `docs/done/evidence/USO.98-live.md` (dashboard real 4343, chat Claude nuevo, el bloque llega al contexto).
  Ejecutado por: Opus 5.5 (fix chico); revisó Opus 5.5 (qa, roster Claude: Codex sin cupo; no es revisión cruzada)

- [x] **USO.101 — El hilo repite "Thought" vacío y no dice cuánto trabajó el turno.** (Carlos, 12-15, prueba desde
  cero) 181 de 186 pasos `reasoning` en la DB no traen texto (el CLI lo cifra): cada uno salía como "Thought" sin nada
  al desplegar y partía los grupos de herramientas. Hecho: `buildTurnActivity` (`thread/activity.ts`) omite el
  razonamiento vacío sin partir grupos; "Worked for X" al cerrar el turno (`workedMs`, `thread/thinking.ts`) en Chat y
  Dev. En vivo (dashboard del worktree, sesión real de 238 s): de 14 "Thought" queda 1, el que tiene texto;
  "Worked for 3 m 58 s". QA Codex: 4 hallazgos corregidos (ID duplicado, Chat sin pasos, turno
  interrumpido no cuenta tiempo caído, razonamiento vacío en vivo no reabre el anterior).
  Gate en vivo: Playwright en el navegador contra el dashboard del worktree con la DB real,
  `docs/done/evidence/USO.101/live.log`. Texto visible: "Worked for" — una duración no se dice con un ícono. Tests: `activity.test.ts`, `TurnActivity.test.ts`.

- [x] **USO.102 — El agente dice que no tiene navegador hasta que Carlos abre el Browser.** (Carlos, 12-15) Primer
  mensaje "clona exosat.com": respondió que su shell no tiene red ni navegador; tras abrir el Browser interno sí lo usó
  (`preview_*`, "fetched N pages"). Diagnosticar si las herramientas del Preview solo existen con el panel abierto o si
  el prompt no las anuncia; arreglo: el agente sabe desde el primer turno que puede abrir y leer una URL.
  Diagnóstico (12-15, DB turnos `00e8ccd9`, `73f66a97`): (1) `chat-context.ts:290` le dice "your own shell has no
  network" y en el turno 1 solo corrió `ls` y se negó; en el turno 2 su Bash sí bajó `index.html` y `site.css` (200),
  así que la frase es falsa para Claude. (2) `preview_navigate` rechaza todo lo que no sea localhost
  (`mcp/preview.ts:16`): nunca vio el original, solo su copia. (3) Reescribió desde cero con marca propia ("Helion",
  CSS 8 KB contra 372 KB). Claude Code con el mismo modelo y el mismo pedido dio una copia casi literal (Carlos).
  Arreglo propuesto: la frase de red según el sandbox real del motor; Preview abre una URL externa en solo lectura
  para referencia (decisión de seguridad, GO de Carlos).
  Hecho (GO de Carlos, 12-15): Claude en Dev editable tiene WebFetch/WebSearch y el prompt dice la red real de cada
  motor (`external.ts`, `chat-context.ts`); `preview_navigate` abre sitios públicos (`referenceUrl`,
  `preview/local-url.ts`): captura y consola sí, click no; IP privadas, `.local`/`.lan`/`.internal` y redirecciones a
  ellas bloqueadas. Playwright bajo Bun rompe `route.fetch` con Set-Cookie: un documento público sin el recorrido manual
  de redirecciones (`preview.ts`). Ejecutado por Codex (spec) + Opus (fixes y gate).
  Gate en vivo: navegador Playwright real contra exosat (título, 200, captura; click e IP privada rechazados),
  `docs/done/evidence/USO.102/live.log`. Límite: DNS que resuelve a IP privada no se comprueba (sin resolver DNS).

- [x] **USO.103 — `generic-cli.test.ts` "legacy custom CLI timeout…" falla 1 de 3 veces.** (12-15, aislado: 9/0, 8/1,
  9/0) Plazos reales en un test de inactividad (NORTE.2.6a): 500 ms contra un script que imprime a los 150 ms; bajo
  carga el arranque de bun los superaba. Hecho: `genericCliEngine(cli, idleOptions)` y el test usa un reloj manual que
  dispara la inactividad solo con el script vivo (pid escrito). Rojo 3/3 si el CLI muere al arrancar (hallazgo de qa
  Codex), verde 14/14 (6 en paralelo). Ejecutado por: Opus.

- [x] **USO.104 — El cupo no refleja el uso hecho fuera de OrchestOS a tiempo.** (Carlos, 12-15: "estoy en Orca pero
  debería reflejar su cuota en OrchestOS") El cupo ya era de la cuenta (API de Anthropic, app-server de Codex); el
  retraso era de hasta ~2 min (UI cada 60 s + API de Claude 1/min). Hecho: `lastAgentActivity` (`scripts/session-status.ts`)
  fecha la última escritura de cualquier transcript de Claude (`~/.claude/projects`) o Codex (`~/.codex/sessions`), de
  cualquier programa; con uso nuevo la API de Claude se consulta cada 20 s (si no, 60 s); Codex reutiliza su lectura
  si no hubo uso y tiene < 2 min (evita un app-server por sondeo); la UI pregunta cada 15 s. Tests en rojo con 60 s.
  Gate en vivo: lectura real contra la API, `docs/done/evidence/USO.104/live.log`.

- [x] **USO.106 — Browser: levantar el servidor con un clic.** (Carlos, 12-15: "solo presionar un botón y listo",
  mejor que Orca y Claude Desktop) El Browser vacío lista "Servers" detectados sin configuración
  (`projectServerCandidates`: `.claude/launch.json`, scripts dev/start/preview, sitio estático, subcarpetas con su
  sitio); ▶ arranca y abre la página sola; corriendo: punto + puerto y ■; salida con error abre el log. Gate en vivo
  `bun run ui:gate uso106-servers` 2/2 (`docs/done/evidence/USO.106/`). Ejecutado por Codex (criterio, detenido a
  mitad por Carlos y terminado por Opus: fila sin el comando repetido, gate y evidencia).
  Texto visible: "Servers" (título que separa los servidores de los sitios recientes) y "Exited (code)" (un ícono no
  dice el código de salida).
  Ejecutado por: Codex (criterio) + Claude Opus 5.5.


- [x] **USO.105 — Cada proyecto, su propio servidor.** (Carlos, 12-15: "en cada proyecto debería correr su propia
  página pero no lo hace") El puerto lo fijaba el agente (`http-server -p 5173` en prueba3 y Prueba4, sin
  `package.json`) y nada lo comprobaba; un servidor en IPv4 y otro en IPv6 comparten número y `localhost` abría el
  ajeno. Hecho (`src/dashboard/dev-processes.ts`): puerto libre por proyecto (sonda IPv4+IPv6, excluye los de otros
  proyectos), en `PORT`; un puerto fijo ocupado se reescribe y el agente recibe `dev-port-moved.md`; sitio estático
  sin `package.json` → `npx --yes http-server . -p 5173 -c-1`; el paso del chat guarda el comando como target.
  Tests: `dev-processes.test.ts` (USO.105 ×2), `step-event.test.ts`. Gate en vivo: `docs/done/evidence/USO.105/live.log`.
- [x] **USO.105.1 — Seis defectos de USO.105 (QA Codex, 12-15, reproducidos en memoria).** En
  `src/dashboard/dev-processes.ts`: (1) dos proyectos que arrancan a la vez reciben el mismo puerto; (2) Restart reusa
  un puerto que ya tomó otro proyecto; (3) la regex reescribe lo que no es puerto (`mkdir -p 5173 && … -p 8080`);
  (4) `--port "5173"` o `--bind` en `python -m http.server`; (5) repetir el comando tras moverle el puerto reinicia;
  (6) fallo a mitad de reemplazo deja la entrada activa y la búsqueda puede sondear 65536. Hecho (12-16): elegir
  puerto y registrar la entrada en serie entre proyectos (`withPortLock`); Restart y Stop en la cola del proyecto
  (`enqueue`) y Restart vuelve a pedir puerto; el puerto se lee por palabras del comando (`commandSegments`/
  `portToken`: comillas, escapes, comentarios, `2>&1`, `|&`, `&` en segundo plano, solo el comando del servidor) y se
  reescribe en forma canónica; repetir compara también con el comando pedido; sin puerto libre la entrada queda
  cerrada; tope 65535. 3 rondas de qa Codex (14 hallazgos, todos con test). 29/29 en el archivo, suite 3898/0.
  Ejecutado por: Opus.
- [x] **USO.82 — Enter no envía el mensaje en un navegador nuevo.** (La Cosecha, fallo b) Ni "hola" sale con Enter;
  el botón sí. Sin diagnosticar; puede venir de USO.81. Es el primer contacto de quien no programa.
  2026-12-10: no se reproduce con perfil limpio en Chat ni en Dev (Enter → `POST /api/chat`; `docs/done/evidence/USO.81/live.log`).
  Enter y el botón llaman a `handleSend`; con turno en curso Enter encola en silencio y el botón está deshabilitado
  (`AgentComposer.tsx:856`): candidato si reaparece. Se vuelve a mirar en el ensayo de NORTE.2.
  Poda 12-16 (auditoría `analizar` Codex, commits verificados por Opus): Hecho: causa en NORTE.2.7 (`44d783c2`, Enter con adjunto subiendo); "hola" no se reproduce en perfil limpio (USO.81).
- [x] **USO.59 — Un proyecto nuevo y vacío no puede crear su primera tarea.** (Carlos, 2026-11-29, Demo Agro) La
  carpeta solo tenía `.orchestos/` y `orchestos.config.yaml`; la tarea falló primero por routing y luego por "not a git
  repository", y Carlos tuvo que pulsar "Initialize git". Arreglo: si el proyecto no es repo y la carpeta solo tiene
  archivos de OrchestOS, se inicializa sola al pedir la tarea; con archivos del usuario sigue el botón.
  `src/run/auto-git-init.ts` (`ensureGitForEmptyProject`) reemplaza `existsSync(.git)` en `chat.ts` (2 sitios) y
  `mcp/server.ts`; sin identidad git devuelve false y queda el botón. Tests: `auto-git-init.test.ts` 5/5;
  `bun test src/mcp src/dashboard/handlers` 241/241; sobre una copia de Demo Agro: commit `Initial commit` con
  `orchestos.config.yaml`, `.orchestos/` excluido. Falta: gate en vivo (Carlos pide la tarea en Demo Agro).
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (test MCP) · revisión qa: sin defectos
  Poda 12-16 (auditoría `analizar` Codex, commits verificados por Opus): Hecho: `92d27af9` (git al pedir la primera tarea) y NORTE.2.4 (al registrar la carpeta vacía).
- [x] **USO.60 — La primera tarea de Demo Agro no puede pasar QA.** (Carlos, 2026-11-29; GO) 3 intentos de
  `chat-4931d71d…`, `failed_permanent`: (a) Codex corre tareas sin red (`codex-app-server.ts:1120`
  `networkAccess: false`; `codex.ts` `buildCodexArgs` igual) → `npm install` bloqueado, build/test nunca corren; (b) el
  chat pidió capturas que el ejecutor no puede sacar y `public/img` fuera del contrato (outputs solo archivos exactos);
  (c) tras `output_missing` el juez QA solo ve lo escrito en ese intento (`harness.ts:953`), no los outputs preservados,
  y reprobó catálogo/pedido/tests que ya estaban.
  Hecho: tareas de Codex con red (app-server y `codex exec`; el chat sigue sin red); lockfiles no declarados no cuentan
  como escritura (`isUndeclaredLockfile`, en `readWorktreeDiff` y en la validación de worktree del harness);
  `create_task` pide outputs archivo por archivo (assets y lockfile incluidos) y criterios comprobables desde el
  proyecto, sin capturas; el juez QA recibe los outputs preservados, leídos con `resolveProjectPath` (qa: symlink fuera
  del root, corregido). Tests: `bun run test:coverage` 3296/0. Falta: gate en vivo (relanzar la tarea en Demo Agro).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (lockfile en harness, symlink) · revisión qa: 1 defecto, corregido
  Poda 12-16 (auditoría `analizar` Codex, commits verificados por Opus): Hecho: `d93a022a`; ensayo real con Codex `done` + QA pass (`docs/done/evidence/NORTE.2.1/ensayo-1.log`).

## USO.91 — hijos cerrados (movidos de PLAN 2026-12-16)

  - [x] **USO.91.1 — `--parallel`.** Probado 12-11: 62 s, pero 292 fallos `no such table` (la DB de tests del
    preload no sobrevive al aislamiento por archivo). Diagnosticar y arreglar el preload; medir en macOS y Windows.
    Hecho 12-11: Bun 1.3.14 en `--parallel` no ejecuta lo que sigue a un `await import()` de nivel superior → el
    preload carga las migraciones con `require` tras fijar `ORCHESTOS_HOME`; `plan-render.test.ts` importa
    `renderPlan` de `src/db/plan-doc.ts` (mismo bug). `bun run test:fast` (`--parallel --timeout 20000`): 3584/0 en
    69 s (serie: 361 s). `test:coverage` en serie sigue verde 3584/0 (coverage con `--parallel` no consolida LCOV en
    1.3.14: queda en serie, en CI). Regla en `AGENTS.md` § Gates y tests. Windows: pendiente medir allá.
    Ejecutado por: criterio (diagnóstico y preload); Opus 5.5 (plan-render, script, regla).
  - [x] **USO.91.2 — Flujo diario con `--changed`** (`bun run test:changed`) y la suite completa en pre-push/CI.
    Hecho 12-14: `test:changed` = `bun test --changed --parallel --timeout 20000` (grafo de imports de lo no
    commiteado). Medido: una línea en `src/chat/next-batch.ts` → 39 archivos, 405 tests, 7,7 s; árbol limpio → 0
    tests, exit 0; `--changed=HEAD~2` → 44 archivos, 8,6 s (suite: 3725 tests, 46 s). Regla en `AGENTS.md` § Gates y
    tests; pre-push y CI sin cambios (suite completa). Ejecutado por: Opus 5.5; Sin delegación: una línea de script.
  - [x] **USO.91.3 — Los 16 archivos lentos:** por archivo, ¿qué esperan (sleep, timeouts, git real)? Bajar
    esperas, mover a una capa "lenta" o borrar lo que repite otro test (con evidencia).
    Hecho 12-14: diagnóstico (Codex `analizar`, serie 393 s): 16 archivos = 240 s (61 %); 4 esperan relojes
    (A), 10 usan git/procesos reales (B), ninguno duplica a otro entero (C). Arreglados los A con plazos inyectables
    (defaults de producción iguales): `cli-updates` 10,1 → 0,16 s, `DevPreviewPanel` 17,0 → 3,3 s,
    `codex-app-server` 14,2 → 7,4 s, `aud21-task-execution` 35,2 → 15,5 s (bucle `--all` extraído a
    `runAllTasks` en `src/cli.ts`; los casos cortos siguen por el CLI). Total −50 s en serie; `test:fast` 3730/0.
    Pendiente (USO.91.4): capa lenta para los B (`worktree-contract`, `harness-worktree-resume`, `sandbox-setup`:
    65 s) fuera del ciclo rápido y dentro de CI. Ejecutado por: criterio (Codex); revisó el diff Opus 5.5.
  - [x] **USO.91.4 — Capa lenta para los tests con git/procesos reales.** Descartado 12-14 (Carlos delegó la
    decisión): `test:changed` ya corre solo lo afectado (8-17 s) y `test:fast` 50-85 s; una capa aparte añade un
    mecanismo más sin ahorro en el ciclo diario. Se reabre si `test:fast` pasa de 2 min.

- [x] **USO.70 — Auditoría de controles: libertad con verificación.** (Carlos, 2026-12-01; GO al rumbo, § "Libertad
  con verificación") Inventario de cada punto donde OrchestOS bloquea, veta, descarta o restringe al agente (chat,
  creación de tarea, harness, contrato, QA, merge, prompts, permisos de CLI, sandbox/red): `archivo:línea`, qué hace,
  si es daño real o calibración, y propuesta (quitar / aviso / corrección en sesión / se queda). Ya recalibrados:
  USO.49 (reintento), USO.50 (QA "no verificado"), USO.51 (lectura), USO.61 (outputs). Salida: mapa en
  `docs/specs/USO.70-mapa.md` (26 filas, `310d53d6`). GO de Carlos (2026-12-01) a A+B+C en ese orden; D va en
  USO.69. Se quedan (filas 11–14, 20, 23, 25, 26): rutas protegidas, symlinks, chat de solo lectura con salida a
  tarea, worktree obligatorio, checks del proyecto, topes de costo, aprobaciones. Va antes de USO.69 y LRN.3.
  Se cierra con USO.70.4 (lo único abierto, auditoría 12-16).
  Cerrado (12-16) con USO.70.4, lo único abierto según la auditoría del 12-16.
- [x] **USO.70.4 — Modelo de Codex sin precio avisa, no bloquea.** (sale de USO.70.2, fila 5) `codex.ts:726-731`
  lanza si el modelo no está en el catálogo. Pasar a aviso con costo desconocido exige `usd: number | null` de punta a
  punta (`RunRecord.usd_cost`, `ExecutorOutcome.usd`, CLI, evals, `graph-runner.ts:531`, UI `—`); la primera vuelta
  de USO.70.2 lo intentó y rompió 9 consumidores. Ítem propio; no daña hoy (solo modelos nuevos sin precio).
  Hecho (12-16): Codex con modelo fuera del catálogo corre con `usdUnknown` + aviso en log; migración 51
  `runs.usd_unknown`; "—" por run y "≥" en totales (CLI, Runs, Usage, Health, prompts de análisis/diagnóstico);
  `--max-cost` avisa y aplica al gasto medido; el grafo ya no pierde el gasto de reintentos. 2 rondas de qa Codex
  (4 hallazgos, todos con test). Suite 3932/0. Evidencia `docs/done/evidence/USO.70.4-live.json`.
  Texto visible: "—" con tooltip "Costo desconocido"/"Unknown cost" y "≥" en totales (un $0 mentiría; ningún ícono
  dice "desconocido" sin texto).
  Ejecutado por: Codex (criterio) + Opus.

- [x] **USO.108 — El aviso "Actualización disponible" ya no salta.** Compara HEAD del árbol principal
  (`src/dashboard/handlers/dashboard-build.ts:27`), que desde PROC.6 solo avanza con `git pull`. Propuesta: `git fetch`
  periódico contra `origin/master`, cuántos commits nuevos y botón Actualizar (`pull --ff-only` + reinicio del
  dashboard; si no es seguro, dice por qué). GO de Carlos 12-15, junto con UX.1 (el aviso pasa a la barra de estado).
  Texto visible: "N nuevos"/"N new" y "Reiniciar"/"Restart" (la entrada dice cuánto hay; el ícono solo no da el
  número), "Actualizar"/"Actualizando…" (acción y estado del botón) y la razón cuando no es seguro (una línea).

## Movidos desde `PLAN.md` el 2026-12-16 (poda)

- [x] **USO.99 — La tarea arranca con progreso: commits recientes y memoria de sus dependencias.** (mismo análisis; GO de Carlos 12-16)
  `buildPrompt` (`src/run/prompt.ts:17-25`) no recibe memoria, `git log` ni `NEXT.md`; la memoria `task/<id>` que
  guarda `recordTaskMemory` (`src/db/task-memory.ts:49`) nunca llega a un ejecutor. Propuesta: bloque de ~10 líneas
  con tope de tokens (últimos commits sobre el área de la tarea, memoria de sus dependencias). Plan corto antes.
  Hecho 12-16 (Sonnet): middleware `run/middlewares/progress-context.ts` deja `## Progress` (memoria de cada `depends_on`
  + `git log -5` sobre sus archivos por `GitProbe`, tope 1500); llega también a los ejecutores CLI. 5 tests nuevos,
  `test:coverage` 3973/0 (`docs/done/evidence/USO.99/`). Prueba en vivo con prompt construido, sin agente real.
  Ejecutado por: claude-sonnet-5-5 (criterio), verificado por Opus.

- [x] **USO.80 — Ver qué rol actúa: color y animación por rol.** (Carlos, 2026-12-04: "hay trabajo corriendo pero el
  usuario o incluso yo no sé quién está actuando") Fila de fases en la tarjeta: Orquestador → Ejecutor → Checks →
  Revisor; la activa se anima con el color de su rol y nombra el modelo ("Codex · reviewing"). Cada rol con color
  propio elegible en Settings › Model routing (paleta corta, tonos apagados; celeste queda como acento; sin
  degradados, regla de UI.24: color solo como estado). Vale también en modo Solo (muestra la fase). Es la base visual
  de USO.79. Spec con evidencia, prototipo y GO.
  GO de Carlos 12-16 con color por rol configurable: `docs/specs/USO.80.md`, prototipo `docs/specs/USO.80-proto.html`.
  Hecho 12-16 (`5f546c09`): paso `phase` (migración 52), fila de fases en la tarjeta, paleta `--role-*` y selector en
  Settings. `test:coverage` 4005/0; gate `uso80-phases` 7/7 en vivo (`docs/done/evidence/USO.80/`).
  Texto visible: Executor, Checks, Reviewer, Color — nombres de fase y rótulo del selector (`USO.80.md` § Cambio).
  qa Codex (gpt-6.2-sol): 7 hallazgos; corregidos con test rojo→verde: Checks sin correr salía con check (ahora
  tachado), judgment sin rol `executor_judgment` tomaba su color (ahora el de Executor), cambiar de agente borraba el
  color (se conserva; verificado leyendo el código, sin test). Sin cambio: reintento limpia pasos por diseño (la
  tarjeta acumula), carrera cosmética del revisor omitido al terminar, `fieldset` de radios nativo, gate con agente
  simulado (declarado). `test:coverage` 4008/0; `uso80-phases` 7/7.
- [x] **USO.109 — Ningún CLI queda encerrado en su proyecto** (2026-12-18). Cada CLI lee y escribe con los permisos
  del usuario, carga sus reglas globales y recibe las mismas capacidades por superficie; revierte H.9.2 y R.8.5.1
  (`fbe0234c`). Cierre: Codex en vivo en tarea Manual (nota en `~`, web, sin negarse por el candado) y el candado de
  la tarea se suelta al terminar el agente (`releaseTaskWriterLock`). Evidencia: `docs/done/evidence/USO.109-live.json`. Ejecutado por: Codex (criterio) + Claude Opus 5.5.
- [x] **Lote de arreglos antes de Prueba6** (2026-12-19/20, NEXT 1.1–1.6). Tarjeta de una tarea que falló antes de
  enrutar sin `unknown/unknown` ni aviso de Full inferido (`57652a7b`; tarjetas viejas guardan el dato anterior); Run
  reinicia `retry_count` solo al agotarse (`f9028bf7`); `create_task` le dice al orquestador si la tarea arranca sola o
  espera (`6a8934a1`); el monitor de contexto mide la última llamada, no la suma de turnos, y juez y ejecutor esperan
  60 s si el auto-update de Claude Code quita el binario (`13c3ce02`); Apply repite los checks si la base se movió
  (409 con motivo, resultado en History; `cbd38838`, `docs/done/evidence/USO.93.4-bordes/`); setup que cambia
  versionados y derivado sin seguimiento no se reproducen (tests de guarda); Apply en modo foto sin commit es la
  decisión NORTE.2.8. VER.5.3 en `bloque-VER.md`. Ejecutado por: Codex (criterio) + Claude Opus 5.5.

- [x] **USO.110 — El selector del Browser alcanza todas las capas.** (GO de Carlos 12-22, excepción al alcance; los cuatro del Browser van
  en este orden) Anular `pointer-events` al apuntar, saltar capas vacías a pantalla completa y flechas ↑/↓ para cambiar de capa
  (`src/preview/picker.ts`). Diseño: `docs/done/specs/browser-anotar-y-servidores-2026-12-22.md` § 1. Gate en vivo: seleccionar la línea dorada de
  `prueba6c`, bajo `div.grain`.
  Gate en vivo: línea dorada de prueba6c elegida bajo div.grain, en el dashboard real
  — `docs/done/evidence/USO.110-live.json`
  Sin delegación: el cerebro lo hizo con el archivo ya en contexto; qa revisó el diff

- [x] **USO.107 — El agente pasa el cursor y escribe en el navegador.** (Carlos 12-15; GO 12-22) `preview_hover` (selector o texto) y
  `preview_type` (selector, texto, `submit` pulsa Enter), solo en el preview local y por el mismo camino que `preview_click`
  (`src/mcp/preview.ts`, `interact`). El menú queda abierto para `preview_screenshot` sin argumentos; con argumentos la página se recarga y
  la descripción lo dice. Los pasos de `scroll`, `evaluate`, `hover` y `type` salen en el hilo como "Preview …", no como JSON.
  Gate en vivo: navegador Chromium real, menú que abre con hover y formulario enviado — `docs/done/evidence/USO.107-live.json`. Además,
  `claude -p` y `codex exec` reales con el servidor MCP: ambos leyeron el dato oculto del menú y el código tras enviar. La API usa las mismas
  definiciones (`previewApiTools`), sin corrida en vivo; la etiqueta del hilo, solo con test.
  Sin delegación: el cerebro lo hizo con el archivo ya en contexto; ejecutado por Claude Opus 5.6, revisión qa (Codex): 5 hallazgos, 4 corregidos
  (Enter tras salir de localhost, acción tras abort y etiqueta ajena, con test rojo→verde; texto de recarga impreciso). Sin cambio: 110 s en la
  primera llamada, que abre la página, igual que `preview_click`.

- [x] **USO.111 — El botón del pie muestra los servidores de todos los proyectos.** (GO 12-22) Agrupados por proyecto, el actual primero;
  Open, Logs y Stop por fila; Open de otro proyecto cambia a él. Solo los que lanzó OrchestOS (`listDevProcesses`,
  `DevServersEntry.tsx`). Diseño: el mismo documento § 2. Gate en vivo: dos proyectos con servidor; Stop para solo el suyo.
  Gate en vivo: dos proyectos con servidor en el dashboard real; Stop paró solo el suyo
  — `docs/done/evidence/USO.111-live.json`
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 · Spec: docs/specs/USO.111.md

- [x] **USO.112 — Dibujar sobre la página y mandarlo al agente.** (GO 12-22) Lápiz, flecha, rectángulo, elipse, texto y borrador, en tres colores, sobre la
  página viva; el agente recibe la imagen con trazos, los elementos señalados, texto, URL, ancho y scroll. Elipse y colores: recomendación
  pendiente aplicada con el GO de Carlos (12-23).
  Primer paso, medido: recargar la página en el servidor difiere 4–7 % de lo que ve el usuario (menú abierto, sesión, escena a medias); pintar una
  copia del DOM vivo (`src/preview/snapshot.ts` → `capture.ts`), 0–0,1 %. Se usa la copia; los trazos viven en el DOM y salen en ella.
  Gate en vivo, navegador real (`ui:gate browser-draw`): 17/17 con el fixture y 14/14 sobre `prueba6c`, imagen a ≤ 1,1 % de la pantalla con su
  animación en pausa — `docs/done/evidence/USO.112-live.json`
  Texto visible: `Draw` solo en el menú del panel angosto, donde cada fila lleva nombre; `What to change` es el mismo campo de la bandeja de selecciones.
  Límites: los trazos siguen el scroll de la página, no el de una lista interna; imágenes tras sesión del servidor pueden faltar en la copia;
  `snapshot.ts` solo lo prueba el gate, sin test unitario.
  Corregido 12-24 (reporte de Carlos): con el Browser ampliado, "Add to chat" dejaba el composer oculto, y con un elemento ya señalado el
  composer tapaba la barra del lápiz. `ui:gate browser-draw` 23/23, rojo sin el arreglo.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 · qa (Codex): 7 hallazgos, 5 corregidos (trazo perdido al enviar, foto grande rodeada,
  rueda en listas internas, forma del mensaje, gate), 1 intencional (un ancla no borra el dibujo), 1 no aplica.

- [x] **USO.93 — El usuario ve quién trabaja y el orquestador siempre vuelve con respuesta.** (Carlos 12-17) 93.1 a 93.4 ya estaban; faltaba una
  corrida de dos tareas encadenadas sin intervención. Hecha el 12-23 en 364 s: las dos a la primera, el orquestador volvió tras cada una y la
  web quedó bien (`docs/done/evidence/USO.93-corrida-live.json`). Las corridas previas destaparon cuatro fallos, corregidos con test:
  la tarea 1 hacía el trabajo de la 2 (`src/prompts/task/user-request.md`); Files no mostraba lo integrado (`OrcaRightInspector.tsx`, relee cada
  4 s); un criterio `! comando` pausaba la tarea (`proof-kinds.ts` lo rechaza al proponerla); las tareas recreadas en el turno automático nacían
  `supervised` y esperaban permiso (heredan el de la tarea terminada; el turno sigue `supervised`, `chat-followups.ts`).
  Gate en vivo: navegador Playwright, `explorer-project-switch` 11/11 — `docs/done/evidence/USO.93-live.json`. Sin verse en vivo: la herencia
  del permiso (solo test; la corrida final no pausó). Límite: al buscar por nombre, un archivo nuevo en una carpeta que abrió la búsqueda
  pide Refresh.
  Sin delegación: diagnóstico sobre corridas en vivo, con el código en contexto; ejecutado por Claude Opus 5.6. Revisión qa (Codex): 5 hallazgos
  en el refresco y la plantilla, 4 corregidos; permisos, sin hallazgos salvo uno bajo (ejecutable llamado `!x`), sin cambio.

- [x] **USO.66 — Preview muestra la página que maneja el agente.** (Cerrado 2026-12-23; sale de USO.65 punto 3) Con Browser abierto, el panel pasa a la página
  del agente mientras la usa y devuelve la del usuario 10 s después de su último uso, con su scroll y estado intactos. Solo mirar, sin video; no abre el panel.
  Emite solo si alguien mira, por un WebSocket con token hacia el dashboard; nada a disco y sin `--remote-debugging-port`. Las tareas no emiten.
  Evaluados y descartados: Playwright MCP (~5.460 tokens, 25 herramientas) y Chrome DevTools MCP (~9.570, 38) contra el nuestro (~815, 8); ninguno trae la vista en vivo.
  Gate en vivo: Claude real en Dev; aparece 42 ms tras abrir la página, 13 fotogramas de su scroll, scroll del usuario intacto. Con visor, navegar tarda lo mismo (7 ms)
  y capturar pasa de 11 a 14 ms de mediana — `docs/done/evidence/USO.66-live.json`
  Límites: probado en vivo solo con Claude, no con Codex, OpenCode ni motor API; Atrás, Adelante y Recargar siguen actuando sobre la página tapada del usuario.
  Texto visible: `Live`, estado de una palabra junto a la dirección: sin él no se sabría de quién es la página.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 (retorno a los 10 s, primer fotograma, teclado) · qa (Codex): 1 hallazgo, corregido

- [x] **USO.113 — Pestañas en el Browser y partes de varias páginas en un mensaje.** (Cerrado 2026-12-24; GO de Carlos 12-23, "tal cual" Claude
  Desktop) Hasta 8 pestañas por proyecto, que vuelven al recargar; cambiar no recarga ni pierde scroll ni formulario; `_blank` y `window.open`
  abren pestaña. Un servidor usa su propia pestaña y nunca cambia la URL de otra. Las partes señaladas se acumulan y van en un mensaje, cada una con su página.
  `Mod+Shift+S` señala, también con el foco dentro de la página. Tope de proxies por proyecto: de 8 a 24.
  Gate en vivo: example.com, wikipedia.org e iana.org en pestañas, una parte de cada una y un turno de Claude real que nombra las tres con su
  URL — `docs/done/evidence/USO.113-live.json`; capturas `USO.113-dark.png` y `USO.113-light.png`. `ui:gate browser-tabs` 13/13.
  Límites: 5 adjuntos por mensaje, así que con 6 partes se bloquea con aviso; sin captura de la barra de Claude Desktop, el estilo es el de las
  pestañas de sesión; servidor real con varias pestañas y "Reselect" entre pestañas, solo en tests o sin ver en vivo; `Mod+Shift+B` no se añade (en Chrome es la barra de marcadores).
  Texto visible: `New tab`, `Close tab`, `New browser tab`, `Select element`, `N pages` (en el mensaje) — nombres de controles y de una pestaña vacía; un ícono solo no los distingue.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 (fixes de qa y prueba en vivo) · qa (Codex): 9 hallazgos, 7 corregidos, 2 descartados
  Rediseño 12-24 (pedido de Carlos): las pestañas del Browser suben a la fila superior y Browser, Terminal y Archivos van al borde derecho; se gana
  una fila (40 px). Fuera el contorno azul, su animación y la sombra de la pestaña elegida, y el subrayado de
  las herramientas: la selección es solo fondo. Reglas usadas: `smmd999/product-design-rules` (7.1, 7.3, 8.1, 8.2); no se cambian iconos ni letra.
  Gate en vivo: navegador real, `ui:gate browser-tabs` 17/17 y siete flujos vecinos; tres sitios públicos y un turno de Claude real; capturas de arriba.
  Ejecutado por: claude-opus-5-6 · sin qa: solo presentación
  Corregido 12-24 (Carlos): orden pestañas · Browser, Terminal, Archivos · ampliar · icono de mostrar u ocultar el lado derecho, siempre visible y al
  final. Fuera la X, que lo había sustituido en UX.1b. Oculta todo (antes quedaba Archivos debajo) y devuelve lo último abierto sin recargar; su atajo
  sirve también con el Browser abierto. Gate en vivo: navegador real, `browser-tabs` 18/18, `ux1b-tools` 16/16, `dev-session-tabs`, `keybindings` y
  `vis6-layout` — `docs/done/evidence/USO.113-fila-abierta.png`, `USO.113-fila-oculta.png`. `shell-look` falla desde UX.1a: espera un mínimo de 200 px
  y la app usa 220. Ejecutado por: claude-opus-5-6
  Ampliado 12-24 (Carlos): Files, Diff e History suben a la misma fila, como iconos iguales a Browser y Terminal; desaparece su fila propia. Cada
  proyecto recuerda cuál estaba abierto mientras la app siga cargada. Ancho mínimo de ese panel: de 220 a 240 px, para que entren todos. Gate en vivo:
  navegador real, `browser-tabs` 23/23, `ux1b-tools` 18/18 y nueve flujos vecinos — `docs/done/evidence/USO.113-fila-diff.png`.
  Ejecutado por: claude-opus-5-6
  Corregido 12-24 (Carlos): Files, Diff e History no bajaban de 360 px si se abrían tras el Browser, y al recargar seguían así: usaban su ancho y su
  mínimo. Ahora tienen siempre los suyos (240 px), y a ese ancho sus botones no se salen. Gate en vivo: navegador real, `browser-tabs` 26/26 (sin el
  arreglo, 360 → rojo) y cinco flujos vecinos — `docs/done/evidence/USO.113-files-minimo.png`. Ejecutado por: claude-opus-5-6
  Corregido 12-24 (Carlos): Terminal ya no abre además una pestaña en el centro; vive solo a la derecha y sigue viva al cambiar de herramienta u ocultar
  ese lado. Al recargar con Terminal elegida vuelve una terminal nueva (antes, panel vacío). Se termina con `exit`. Gate en vivo: navegador real,
  `dev-terminal` 19/19 y cinco flujos vecinos — `docs/done/evidence/USO.113-terminal.png`. Ejecutado por: claude-opus-5-6

- [x] **USO.114 — Página de inicio del Browser como la de Orca.** (Cerrado 2026-12-24; GO de Carlos ese día, excepción al alcance) Una pestaña vacía muestra
  los sitios que corren en el proyecto y, plegados, los de los demás, los lance quien los lance (`lsof` + carpeta del proceso, solo proyectos registrados y sus
  worktrees), con título e icono; los servidores apagados con su Start; y hasta 8 páginas por frecuencia y recencia. No se guardan direcciones con claves.
  Una pestaña vacía junto a otras conserva su página de inicio al recargar el dashboard.
  Fuera a propósito: "Import browser data", el propio dashboard y deshacer al quitar una tarjeta.
  Gate en vivo: servidor lanzado a mano, el 4242 real como otro proyecto y cuatro sitios públicos visitados; aparece en 230 ms —
  `docs/done/evidence/USO.114-live.json`; capturas `USO.114-dark.png` y `USO.114-light.png`. `ui:gate browser-start` 6/6.
  Límites: sin `lsof` o en Windows solo salen los servidores de OrchestOS (visto solo en tests); `0.0.0.0` puede salir en Suggested.
  `scripts/ui-gate/run.mjs` ya no corre con Bun: el ejecutor lo hizo una vez y dejó 3 proyectos temporales en la base real, marcados como quitados.
  Texto visible: `This project`, `N running in other projects`, `Suggested`, `Remove <título>` — nombran las secciones; sin ellos no se sabe de quién es cada sitio.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 (diseño, fixes de qa y prueba en vivo) · qa (Codex): 9 hallazgos, 5 corregidos, 4 descartados

- [x] **USO.115 — Terminal fija abajo.** (Cerrado 2026-12-24; pedido de Carlos, excepción al alcance) Como el panel de VS Code: un botón en Terminal la
  pasa abajo, a lo ancho del chat y del lado derecho, y otro la devuelve. Sigue a la vista con Browser, Files, Diff e History; su icono la muestra u
  oculta; alto ajustable. Recuerda sitio, alto y en qué proyectos estaba abierta. Mover conserva el PTY, su salida y el foco.
  Gate en vivo: navegador real, `ui:gate dev-terminal` 30/30 y diez flujos vecinos — `docs/done/evidence/USO.115-live.json`, `docs/done/evidence/USO.115-abajo.png`.
  Límite: que la terminal de otro proyecto siga abierta al mover esta se probó solo con test, no en vivo.
  Texto visible: `Terminal`, `Move to bottom`, `Move to right` — nombran el panel y sus dos botones.
  Ejecutado por: claude-opus-5-6 · qa (Codex): 1 hallazgo, corregido · Spec: docs/specs/USO.115.md

- [x] **USO.116 — El anillo de contexto muestra la ventana real del modelo elegido.** (Cerrado 2026-12-24; Carlos: "me sigue mintiendo") En Dev usaba el
  modelo guardado de la sesión, no el del selector; un modelo de Codex sin medición propia caía al catálogo de OpenRouter (1,05M); y si el CLI no midió, sumaba
  los tokens acumulados del turno. Ahora sigue al selector, la ventana de Codex sale de su `models_cache.json` (`context_window` × 95 %) y sin medición no hay anillo.
  El popover lleva barra y, si el CLI da menos que el modelo, su máximo. Codex da 258K a `gpt-6.3-astra`: sus propias sesiones lo registran igual.
  Gate en vivo: navegador real y catálogo real de Codex, Sol 475K → Astra 258K (`scripts/live/uso116-contexto.mjs`); capturas `docs/done/evidence/USO.116-astra.png` y `USO.116-light.png`.
  Límites: `ui:gate shell-look` se corta antes del anillo por el fallo ya conocido del separador; si Codex cambia una ventana, un chat viejo la corrige en su turno siguiente.
  Texto visible: `Model max` — sin él no se sabe qué es la segunda cifra.
  Ejecutado por: claude-opus-5-6 · qa (Codex): 3 hallazgos, 1 corregido, 2 descartados (se corrigen solos con la respuesta o el turno siguiente)

- [x] **USO.117 — El chat dice qué pasa con el pedido, con menos texto y más vida.** (Cerrado 2026-12-24; GO de Carlos ese día, excepción al alcance)
  Referencias leídas en código: T3 y Orca; documentación de Claude Code Desktop; segunda opinión de Astra 6.3. Hijos USO.117.1–.5.
  Estado: una tarea sin confirmar no sale en marcha y una que espera a otra fallida dice `Blocked by`. Turno: toda la actividad en una fila que se abre;
  en vivo, verbo con conteo y la última frase. En Dev la narración salía dos veces si el turno creaba una tarea. Tarjeta: fallo en lenguaje normal, lo
  técnico en `Details`; copiar entrega el pedido o el error, no el id. Capturas: una miniatura con contador y galería. Rutas existentes y webs, enlaces.
  Movimiento: pulso solo con actividad en los últimos 10 s, ✓ o ! al terminar, apertura de 180 ms; nada con movimiento reducido.
  Gate en vivo: navegador real sobre una copia de los chats de Carlos: el texto visible de prueba6 baja de 16 590 a 3 594 caracteres; copiar, galería y
  abrir archivo comprobados — `docs/done/evidence/USO.117-antes.png`, `USO.117-despues.png`, `docs/done/evidence/USO.117-live.json`.
  `ui:gate`: thread-states 311/311, chat-turn-details 35/35, chat-streaming 27/27, dev-session-tabs 65/65, turn-blocks, chat-notices.
  Límites: el movimiento reducido no tiene test propio; un archivo nuevo tarda hasta 15 s en volverse enlace; la línea junto al compositor no se hizo porque
  `LiveAgentsStrip` ya lista las tareas en marcha.
  Texto visible: `Details`, `Activity`, `Checking…`, `Waiting for`, `Blocked by`, `Full access` y una frase por tipo de fallo — sustituyen texto más largo.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 (specs y correcciones) · qa (Codex): 9 hallazgos, 5 corregidos, 4 descartados · Spec: docs/specs/USO.117-a.md

- [x] **USO.120 — Settings dice la verdad y el permiso elegido se cumple.** (Cerrado 2026-12-28; GO de Carlos ese día, nace de sus pruebas) Dos agentes dentro de
  OrchestOS informaron fallos; comprobados en código. Toda sesión de proyecto es Code, también las viejas (migración 57, aprobada por Carlos). Health: gestor de
  paquetes real, costo y filas del proyecto activo. Executor se oculta si nada corre por API. Hallado por `qa` y ya existente: **Reset no enviaba el proyecto y
  borraba los datos del proyecto de arranque**; ahora lo envía y lo nombra al confirmar.
  Gate en vivo: navegador real, `ui:gate settings-shell` 35/35 — `docs/done/evidence/USO.120-health.png`, `USO.120-reset.png`. Suite 4403/0.
  Límites: `ui:gate shell-look` falla en "left separator" igual que en master. Una tarea suelta con `executor: openrouter` corre por API sin mostrar Executor.
  Ejecutado por: claude-opus-5-6 · qa (Codex): 6 hallazgos, 4 corregidos, 1 aprobado por Carlos (permiso de las viejas), 1 anotado como límite

- [x] **USO.74.2 — Deshacer los archivos que cambió una respuesta del chat.** (Cerrado 2026-12-28; GO y pantalla de Carlos ese día) Foto del proyecto en git antes y después de
  cada respuesta, sin tocar índice, HEAD ni ramas. Undo devuelve solo los archivos de esa respuesta y las posteriores; antes guarda una copia (30 días). Redo mientras no haya otro
  mensaje. Avisa si editaste después, se bloquea si otro chat del proyecto responde y el agente se entera en el siguiente mensaje. Al editar un mensaje: `Keep changes` o `Undo changes`.
  Gate en vivo: Claude real, Undo y Redo byte a byte con cambios previos sin commitear — `docs/done/evidence/USO.74.2-live.json`; `ui:gate chat-undo` 10/10, capturas `USO.74.2-row.png`
  y `USO.74.2-dialog.png`.
  Texto visible: `N files changed`, `N files restored`, `Undo`, `Redo`, `Undo changes from this reply?`, `edited later`, `restored`, `deleted`, `File changes`, `Keep changes`, `Undo changes` — es lo que Carlos aprobó.
  Límites: sin git no hay Undo; no cubre ignorados, tareas aparte ni efectos fuera del proyecto; lo que el usuario edita durante la respuesta cuenta como de ella. Repo con LFS y además
  `autocrlf`/`eol`: un cambio solo de fin de línea no se ve. La fila no tiene captura en la vista Chat.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 (spec, permisos y verificación) · qa (Codex), dos pasadas: 11 hallazgos, 6 corregidos, 5 descartados o anotados como límite
