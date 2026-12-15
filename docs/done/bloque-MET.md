# Cerrados de MET

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **MET.1 — OrchestOS replica el método de Carlos: sus reglas son checks, no texto.** (Carlos, 2026-12-07:
  "se suponía que OrchestOS iba a replicar nuestra manera de trabajar pero corrigiendo nuestras mismas fallas") Método:
  Opus orquesta y parte el trabajo; Sol hace QA (otro proveedor que quien escribió); Luna lo mecánico, Sonnet si pide
  más rigor de código o pensamiento. OrchestOS hoy copia los 4 roles (los recomendó Claude, GO 2026-09-24), no las
  reglas. Huecos verificados en código el 12-07:
  (a) **respaldo silencioso**: sin rol `executor`, ejecuta el agente del chat sin una línea en tarea ni hilo; el aviso
  "All roles: chat agent" vive solo en Settings › Model routing y la tarjeta Solo/Team (USO.78);
  (b) **nadie compara lo que corrió con lo configurado**: `roles_json` se guarda por run (`src/run/harness.ts:535`)
  pero ningún check lo contrasta con `orchestos.config.yaml`;
  (c) **ejecutor único**: un rol `executor` (`src/config/schema.ts:15`); `create_task` no lleva nivel ni modelo
  (`src/mcp/server.ts:145`); `taskAgentRules` elige por ruta o skill, no por dificultad;
  (d) **QA de otro proveedor no se exige**: solo avisa si el revisor es el mismo *modelo* (`reviewer-same-as-executor`,
  `src/dashboard/handlers/config.ts:93`); la config de La Cosecha tiene Sonnet de revisor, no Sol;
  (e) **el orquestador no parte el trabajo**: en NORTE 8 creó una sola tarea con toda la web.
  Principio: ningún LLM elige quién ejecuta (hoy ya es así: el harness elige); el código verifica en cada run que
  lo ejecutado coincide con lo configurado y lo dice. Antes de código: plan corto con GO de Carlos (toca orquestador,
  `create_task`, routing, revisor y UI) y decisión de § "Decisiones pendientes" (niveles). Referencias de otros ADE:
  `docs/done/specs/MET.1-referencias.md` — lo habitual sin config es heredar el modelo en silencio; tres ideas con fuente:
  rol sin modelo disponible = no arranca y el respaldo solo si se declara (Factory, Claude Code `fallbackModel`);
  recibo por paso con modelo `solicitado` y `efectivo` visible en la tarjeta (Orca `launch.requested/effective`,
  Cursor); el orquestador elige un nivel, no un modelo (Factory; Orca #19109 pasa `--model` solo si el usuario lo
  nombró). Ninguno impone QA de otro proveedor: hay que hacerlo con un check propio.
  **GO de Carlos 2026-12-08**: lo ejecutado distinto de lo configurado **avisa, no bloquea** (respeta USO.78 y
  libertad con verificación); nivel del ejecutor = **dos niveles del rol Executor** (`mecanico` → Luna, `criterio` →
  Sonnet), el orquestador elige el nivel en `create_task`, nunca el modelo. Cerrado al cerrar sus cuatro hijos.
  Sin delegación: padre, se cierra con sus hijos. Orden:
- [x] **MET.1.1 — Recibo por tarea: configurado contra ejecutado.** (a)+(b) El run guarda el modelo pedido por la
  config y el efectivo; si difieren o ejecutó el agente del chat por falta de rol, una línea en la tarjeta de la
  tarea y en el hilo. Sin bloquear.
  Código 2026-12-08: `roles_json` guarda el ejecutor efectivo con `source` (`config`/`task`/`chat-agent`/`override`)
  y `configured`; `executorNote` (`task-report.ts`) da `no-executor-role` o `mismatch`; la tarjeta pinta "No
  Executor role" o "Configured <modelo>" en cualquier estado (el modelo ejecutado ya está en la línea de estado; si
  falta, la línea lo nombra). Hallazgo en vivo del cerebro: la tarea del chat llega con `executor_model` del chat
  (`chatAgentTaskFields`, `chat.ts:233`) y se leía como `task` → cuenta como `chat-agent` si coincide con
  `chat_origin`. qa (Codex): 2 hallazgos con contraprueba (regla de proyecto marcada como respaldo; respaldo sin
  modelo no nombraba al ejecutor) → corregidos con test. Gates: `tsc` 0, lint 0, `test:coverage` 3447/0. En vivo
  (HOME temporal, proyecto sin config, tarea por chat): tarjeta "Done claude/claude-opus-5-5 · No Executor role";
  ~0,40 USD en 3 corridas.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglos); revisó gpt (qa)
- [x] **MET.1.2 — QA de otro proveedor, visible.** (d) Revisor del mismo proveedor que el ejecutor → se ve en la
  tarjeta (hoy solo avisa si es el mismo modelo).
  Código 2026-12-08: `reviewNote` agrega `sameProvider` (mismo agente CLI, distinto modelo; no `api`); la tarjeta
  dice "Reviewed by <X> · same provider". En vivo (HOME temporal, config Haiku ejecutor + Sonnet revisor): "Done
  claude/claude-haiku-5-5 · Reviewed by Claude Code · same provider" y sin aviso de ejecutor (coincide). Esa prueba
  destapó que NORTE.1.5 comparaba también el turno del chat (run sin tarea) con el executor → `roleMismatches`
  filtra runs sin `taskId`, test rojo→verde. qa (Codex): sin defectos. Gates: `tsc` 0, lint 0, `test:coverage`
  3447/0.
  Sin delegación: fix chico (4 archivos, pocas líneas, tests que lo prueban).
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **MET.1.3 — Dos niveles del Executor.** (c) `roles.executor` con `mecanico`/`criterio`; `create_task` lleva
  `level`; el harness elige el modelo por nivel; Settings › Model routing los muestra.
  Código 2026-12-08: niveles `mechanical` (= `roles.executor`) y `judgment` (rol nuevo `executor_judgment` en
  `ROLE_NAMES`); `create_task.level` → `task.executor_level`; `autoRoute` usa el rol del nivel y, sin
  `executor_judgment`, corre el mecánico con `levelFallback` → tarjeta "No Judgment level" (sin rol Executor manda
  "No Executor role"). Una regla de proyecto que fija otro CLI gana sobre el nivel (conflicto que destapó el
  ejecutor; arreglo del cerebro con test). NORTE acepta runs de cualquiera de los dos niveles. Gates: `tsc` 0, lint
  0, `test:coverage` 3461/0. En vivo (HOME temporal, Haiku mecánico + Sonnet judgment, orquestador Sonnet, ~0,3 USD):
  tarea judgment → `claude-sonnet-5-5`, `level: judgment`, sin aviso; sin `executor_judgment` → `claude-haiku-5-5`,
  `levelFallback`, tarjeta "Done claude/claude-haiku-5-5 · No Judgment level"; Model routing muestra "Executor ·
  Mechanical" y "Executor · Judgment". Evidencia: `docs/done/evidence/MET.1.3/`.
  Deuda vista (previa, no de MET.1.3): la columna Agent de Settings › Tasks resuelve con la config actual
  (`src/dashboard/handlers/tasks.ts:171`), así que una tarea `done` muestra el modelo de hoy, no el que la ejecutó.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglos y prueba en vivo); revisó el cerebro (diff de criterio)
- [x] **MET.1.4 — El orquestador parte el trabajo.** (e) Una web de La Cosecha = varias tareas con nivel, no una.
  Código 2026-12-08: las llamadas a `create_task` de un turno forman una cadena en el orden en que se llamaron (tope
  8; `chat-<turn>`, `-2`, `-3`… con `depends_on` a la anterior); se lanza la primera y `reconcileRow` lanza la
  siguiente al quedar `done` si la tarea vino de una sesión y el modo no es manual (`nextChainedTask`). El prompt pide
  partir (una tarea por sección o asunto). NORTE no cuenta como intervención una tarea que espera su dependencia y da
  por terminada una cadena cortada, también en forma transitiva (A falla → C cuenta; arreglo del cerebro, test
  rojo→verde). Gates: `tsc` 0, lint 0, `test:coverage` 3471/0. En vivo (HOME temporal, Sonnet orquestador, Haiku
  ejecutor, ~0,1 USD): 3 tareas encadenadas, lanzamientos sin solaparse (cada uno arranca 2 ms después del cierre
  del anterior), 3 commits en `main`, reporte de cada una en el hilo. Evidencia: `docs/done/evidence/MET.1.4/`.
  Visto, sin abrir ítem: el panel Files no mostraba `a/b/c.txt` en la captura (sin refrescar).
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglo NORTE); revisó Opus (diff de criterio)
