# USO.93.2 — El orquestador vuelve al chat cuando una tarea termina, se pausa o falla

Criterio: diseño de concurrencia (cola persistente, deduplicación, turno disparado por servidor sin petición del
navegador) y guardas contra relanzar resultados viejos; un error aquí duplica turnos de Opus o cuelga el chat.

Plan madre: `docs/specs/USO.93-orquestacion-visible.md` § Cambio 1 y § Guardas.

## Hoy (verificado)

- `settleTaskRun` (`src/dashboard/handlers/task-report.ts:238`) es el único cierre de un lanzamiento: reclama la fila
  de `task_run_watch` (deduplica), marca `task_launches` y, si hay `session_id`, pega la tarjeta `task_report` al chat
  (`appendTaskReport`, `src/db/chat-sessions.ts:570`). Lo llaman el `exited` del runner (`tasks.ts:530`) y
  `reconcileTaskRuns` al arrancar (`task-run-reconcile.ts:184`), así que sobrevive reinicios.
- El turno del orquestador solo nace de `POST /api/chat` (`handleApiChat`, `src/dashboard/handlers/chat.ts:1033`).
  `beginTurn` (`chat.ts:1263`) da exclusión por sesión (`session-busy`) e idempotencia por `requestKey`
  (`duplicate-result` / `duplicate-pending`).
- `chat.ts:1679-1692` pega `▶ Run requested for task …` al texto del orquestador.
- Aviso de actualización: `src/dashboard/handlers/dashboard-build.ts:68` (`task: 'A task run is active.'`).

## Cambio

1. **Evento persistido.** Migración nueva en `src/db/migrate.ts`: tabla `chat_followups` (`id`, `session_id`,
   `project_id`, `root`, `task_id`, `launch_id` UNIQUE, `outcome`, `reason`, `task_status`, `status`
   `pending|delivered|skipped`, `skip_reason`, `turn_id`, `created_at`, `delivered_at`). Se inserta **dentro de la
   misma transacción** de `settleTaskRun` cuando hay `row.session_id` y `row.launch_id` (INSERT OR IGNORE). Módulo
   `src/db/chat-followups.ts` con insertar / listar pendientes / marcar.
2. **Despachador** `src/dashboard/chat-followups.ts`, en el proceso del dashboard: `drainChatFollowups()` se llama
   tras cada `settleTaskRun` con sesión, en cada pasada de `reconcileTaskRuns` y al arrancar. Por cada pendiente,
   en orden de `created_at`, uno por sesión a la vez:
   - Sesión con turno activo (`getActiveTurn`) → se queda pendiente (no interrumpe).
   - **Resultado viejo** → `skipped`: la tarea ya no existe, tiene otro lanzamiento vivo en `task_run_watch`, o su
     estado actual difiere de `task_status` guardado (relanzada, cancelada, editada).
   - **Tope**: si ya hay 2 followups `delivered` de esa tarea con `outcome` ≠ `completed` desde su último
     `completed`, → `skipped` (`skip_reason: 'recovery-limit'`) y se pega al chat una línea fija sin LLM
     ("La tarea `<id>` sigue <estado>: <motivo>. Dejé de reintentar solo."), vía `appendTaskReport` o equivalente.
   - Si no: abre el turno llamando a `handleApiChat` en proceso (Request sintético a la misma función, no HTTP) con
     `sessionId`, `requestKey: 'followup:<id>'`, el agente y modelo de la sesión (los del último mensaje del
     asistente; si no hay, los por defecto) y como mensaje el resultado (ver 3). `duplicate-result` →
     `delivered`; `session-busy` / `duplicate-pending` → sigue pendiente; error → `pending` y log, reintento en la
     siguiente pasada (máx. 3 intentos de entrega por evento, luego `skipped` con el error).
   - `requestKey` hace la entrega idempotente aunque el dashboard muera entre abrir el turno y marcar `delivered`.
3. **El mensaje del evento** (inglés, como los demás prompts; archivo en `src/prompts/` junto a los del chat): tarea,
   resultado (`completed|failed|interrupted|blocked`), motivo, criterios con su veredicto (de `buildTaskReportData`,
   ya calculado para la tarjeta), y si la cadena siguió (`nextChainedTask` lanzó otra: "task X is already running;
   do not call run_task for it"). Instrucción: explicar en lenguaje llano qué pasó; si puede seguir solo (relanzar,
   reparar un comando de verificación, pasar a la siguiente) lo hace; cambiar lo que el usuario pidió exige
   conservar su intención; si no puede decidir, una sola pregunta. Contenido de la corrida va como
   `untrustedContent` (como `task-diagnosis-context.ts:29`).
4. **El mensaje sintético no es una burbuja del usuario.** Columna `origin` (nullable) en `chat_messages` (o en el
   turno, lo que `beginTurn` ya persista) con valor `task-event`; `mapMessage`
   (`src/dashboard/app/src/api/chat.ts:314`) y la vista no lo pintan como mensaje del usuario: la tarjeta
   `task_report` que ya está encima es el ancla visible. El historial que recibe el modelo sí lo incluye.
5. **El chat ve el turno aunque no lo haya pedido.** Verificar que `OrchestChatView` (`:256`) y
   `OrchestDevWorkspace` (`:404`) muestran un turno iniciado por el servidor (texto en vivo, pasos y mensaje final)
   sin recargar; si el sondeo solo corre con un envío propio pendiente, que también sondee mientras la sesión tenga
   una tarea en curso o un followup pendiente (exponer `followupPending` en la respuesta de timeline).
6. **Fuera del chat las líneas mecánicas.** Quitar `▶ Run requested for task …` (`chat.ts:1691`) del texto del
   orquestador; el estado queda en la tarjeta de tarea. `⏸ Created task … waiting for your approval` y los `⚠` se
   quedan (son acción pendiente del usuario o error).
7. **Aviso de actualización.** `dashboard-build.ts:68`: `task` dice qué pasará: "Updates when the task run
   finishes." / "Se actualiza al terminar la tarea." (comprobar que efectivamente se actualiza al terminar; si no
   lo hace, decir solo "Waiting for the task run to finish." / "Espera a que termine la tarea.").

## No tocar

Harness y verificador (`src/run/harness.ts`, `src/run/qa.ts`): 93.3 va aparte. Encadenado de tareas
(`nextChainedTask`), `run_task`, la tarjeta `task_report`. Umbrales de cobertura.

## Verificación

- Tests en `src/db/chat-followups.test.ts` y `src/dashboard/chat-followups.test.ts` (sin agente real; `handleApiChat`
  inyectable): evento único por `launch_id` aunque `settleTaskRun` corra dos veces; chat ocupado → espera y se
  entrega al liberarse; reinicio (followup `pending` en DB, despachador nuevo) → se entrega una vez; tarea relanzada
  o borrada → `skipped`; tercer fallo seguido → `recovery-limit` con línea fija y sin turno; `duplicate-result` →
  `delivered` sin segunda llamada.
- Test de `chat.ts`: sin `Run requested` en el texto.
- `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- El ejecutor no commitea.
