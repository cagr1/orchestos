# Cerrados de RUN

- [x] **RUN.2 — `run_steps` acepta el paso `notice` de Codex; persistir un paso nunca rompe la corrida.** (visto
  2026-11-05 en el gate de RUN.1) Desde CHAT.3 (`760982d9`) Codex emite `notice` y el CHECK de `run_steps` lo rechaza
  con `SQLITE_CONSTRAINT_CHECK` dentro del handler de `codex-app-server.ts:475`. En HEAD sin el arreglo,
  `chat-retry-report` deja la tarea "Interrupted: the task runner stopped" (el error tumba el runner).
  Hecho: migración 35 `run-step-notices` (CHECK con `notice`, filas copiadas); `insertRunStep` guarda el notice
  (`detail` = JSON del `CliNotice`); `harness.ts` registra y sigue si el insert lanza; consola de sesión pinta
  `[notice]`. Hermano `chat_turn_steps` ya lo admitía. No es la causa de CI.55 (reprodujo con el arreglo).
  Gates del cerebro: tsc, lint, `test:coverage` 2308/0, `tasks` 43/43 sin `SQLITE_CONSTRAINT` en `dashboard.log`.
  Gate en vivo: navegador real (Playwright), `docs/done/evidence/RUN.2-live.json`
  Revisión: Opus (diff de Sol leído completo).
  Ejecutado por: codex gpt-6.1-sol (criterio)

- [x] **RUN.1 — Una tarea fallida explica por qué falló en vez de reintentar a ciegas.** (pedido de Carlos
  2026-11-05) "No creo que el usuario deba hacer restart de una tarea fallida; si algo falló, es más valioso saber
  por qué que volver a intentar." Origen: `restart-mid-run` caso A ("failed · attempt 1/3" con reintento pendiente).
  Decisión (2026-11-05): el reintento automático con el motivo del fallo se mantiene; la tarjeta fallida del hilo
  muestra arriba el diagnóstico (check que falló con su salida, razones del QA, reporte del ejecutor, enlace a la
  evidencia) y se quita `Retry` (`TaskCard.tsx:432`); para seguir, se ajusta el pedido en el chat.
  Hecho: `task-report.ts` arma `diagnosis` (causa, check fallido con la cola de su salida, razones QA deduplicadas,
  reporte del ejecutor; rutas de worktree relativizadas; topes de bytes). La tarjeta lo muestra en `failed` con
  "View evidence" (abre ese run en Settings → Runs). Sin `Retry`. La interrupción (`failed` con
  `INTERRUPTED_REASON`) muestra solo "Resume". Gates del cerebro: tsc, lint, `test:coverage` 2308/0,
  `chat-retry-report` 23/23 y `restart-mid-run` 30/30. `chat-retry-report` falló 2 veces antes por timeout de 30 s
  del primer turno de Codex, que es previo a la tarea.
  Gate en vivo: navegador real (Playwright), `docs/done/evidence/RUN.1-live.json`
  Revisión: Opus (diff de Sol leído; capturas `failed-task-diagnosis.png` r1 y r2 mirados).
  Anotado: `pending` con reintento programado muestra el resumen, no el diagnóstico; "Interrupted" sale dos veces
  (en el estado y en la línea).
  Texto visible: "Interrupted — the task runner stopped before it finished" (un ícono no dice que no es un fallo)
  Texto visible: "Executor report (not verified)" (avisa que es lo que dijo el modelo, no un hecho)
  Texto visible: "Check output" (rótulo del desplegable de una salida larga) · "QA:" (de quién es la razón)
  Texto visible: "View evidence" · "Resume" (botones: una acción sin rótulo es ambigua)
  Ejecutado por: codex gpt-6.1-sol (criterio r1, r2)

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **RUN.3 — Fin de turno explícito en chat y gates.** (GO de Carlos 2026-11-27; idea de pi: `success` = aceptado,
  fin = `agent_settled`) Evidencia: flujos que esperan una respuesta HTTP y mueren con la espera huérfana
  (`chat-retry-report` 2026-11-25, `read-boundary` 2026-11-27, `project-isolation` en USO.41). Alcance: verificar si
  el chat y las tareas exponen un evento/estado terminal único y si los flujos lo usan; diagnóstico antes de cambiar.
  2026-11-27: diagnóstico en `docs/done/specs/RUN.3-diagnostico.md` — no hay contrato terminal uniforme. Se ejecuta en
  RUN.3.1 (chat), RUN.3.2 (lanzamiento de tarea), RUN.3.3 (los tres gates de los incidentes), RUN.3.4 (el resto).
  Hecho (2026-11-28): RUN.3.1–3.4 cerrados; chat y lanzamientos de tarea exponen `settled` y los gates lo esperan.
  Sin delegación: cierre de padre; hijos cerrados
- [x] **RUN.3.1 — `settled` por turno de chat.** (GO de Carlos 2026-11-27) `settled: null | {outcome, reason}` en
  `/timeline`, `/turn-status` y la respuesta de `POST /api/chat`, con `turnId`; `cancelled` deja de leerse como
  `pending`; la burbuja del asistente lleva `data-turn-id` y `data-settled`.
  Hecho: `turnSettled()` en `src/db/chat-turns.ts`; `/timeline` suma `settled` por turno; `/turn-status` trata
  `cancelled` como `none`; todo `return` de `POST /api/chat` con turno reclamado lleva `turnId` + `settled` leído de
  la DB. Burbuja en Chat y Dev: `[data-turn-id="<id>"][data-settled="<outcome>"]`; el texto vivo no lo lleva. 9
  tests nuevos; cobertura 3264 pass. Revisado por el cerebro: diff leído, tsc, 86 tests focalizados y lint verdes.
  Gate en vivo: navegador (Chromium) en Chat y Dev vía gate:evidence: selector data-settled=completed por turnId
  — `docs/done/evidence/RUN.3.1-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/RUN.3.1.md
- [x] **RUN.3.2 — `settled` por lanzamiento de tarea.** (GO de Carlos 2026-11-27) Un lanzamiento tiene ID y resultado
  durable (`completed|failed|blocked|interrupted` + motivo) escrito una vez al cerrarse; `pending` por presupuesto o
  árbol sucio sale como `blocked`, no como espera. Va después de RUN.3.1.
  Hecho: tabla `task_launches` (migración 45) y `task_run_watch.launch_id`; `spawnTaskRun` crea el lanzamiento y
  `settleTaskRun` escribe el resultado una sola vez (`taskRunSettled` mapea estado + runner vivo). `/run`,
  `/commit-run` y la auto-tarea del chat devuelven `launchId`; `TaskRow.launch`; `GET /api/tasks/launches/:id`
  (404 fuera del proyecto). Fix del cerebro en la revisión: relanzar reemplazaba la fila de watch y dejaba el
  lanzamiento anterior sin `settled` para siempre; ahora se cierra `interrupted` ("Superseded by a new launch"), con
  test. 19 tests nuevos; cobertura 3282 pass (ejecutor); cerebro: tsc, 66 tests focalizados y lint verdes.
  Gate en vivo: navegador Chromium (Playwright) contra el dashboard real: launchId en /run y settled blocked en
  /api/tasks/launches/:id — `docs/done/evidence/RUN.3.2-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/RUN.3.2.md
- [x] **RUN.3.3 — Migrar `chat-retry-report`, `read-boundary`, `project-isolation` a `settled`.** (GO de Carlos
  2026-11-27) Esperan el `settled` del turno/lanzamiento, no el POST ni la prosa visible. Va después de RUN.3.2.
  Hecho: `waitTurnSettled` y `waitLaunchSettled` en `scripts/ui-gate/lib.mjs`; los tres flujos leen la respuesta
  por `[data-turn-id][data-settled="completed"]` y aseguran el `outcome` de cada lanzamiento (`failed` al agotar,
  `completed`, `blocked` con árbol sucio). Corridas únicas: `chat-retry-report` 34/34, `read-boundary` 9/9,
  `project-isolation` 14/14. Fix del cerebro: `project-isolation` dejaba `erp2-instinct-history` (sin proyecto, el
  purge no lo borra); su cleanup lo borra y el flujo volvió a pasar 14/14. Regla de fin de turno en `AGENTS.md`.
  Gate en vivo: navegador (Playwright) con ui:gate de los tres flujos vía gate:evidence
  — `docs/done/evidence/RUN.3.3-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/RUN.3.3.md
- [x] **RUN.3.4 — Migrar el resto de flujos a `settled`.** (GO de Carlos 2026-11-27) Los que aceptan cambio de
  intento (`auto-flow`, `runs-graph`, `custom-cli`, `restart-mid-run`) y los de prosa/inactividad agregada
  (lista en el diagnóstico § 3). Va después de RUN.3.3.
  2026-11-27: flujos migrados (21 + helpers `knownTurnIds`/`completedReply` en `lib.mjs`); un rechazo previo al
  turno (4xx sin `turnId`) sigue terminando en la respuesta HTTP. En vivo: `auto-flow` 35/35, `runs-graph`,
  `custom-cli`, `chat-timeout` 10/10 (regex del motivo arreglada por el cerebro). Sin verificar: `restart-mid-run` y
  `chat-attachments` (cupo de Codex agotado a mitad de la corrida), `chat-streaming` (cae antes, en el diálogo
  "Launch new agent" de Dev sin botón Claude: código fuera de RUN.3.4) y el resto. Se cierra con la nocturna del
  2026-11-28. Evidencia parcial: `docs/done/evidence/RUN.3.4-live.json`.
  Hecho (2026-11-28): la nocturna no valió (Mac con batería, durmió 54 veces). Re-corrida de los 24 rojos con
  `caffeinate`: 10 pasan; los 14 restantes, triage de `analizar`: 11 gates desfasados por ACT.1, USO.10, USO.40,
  USO.41, USO.49, CHK.1c y CUOTA.1 (`8ad60c34`, `8032bad7`, `bf5d7f83`), 2 productos arreglados (USO.57 la X tapada,
  USO.58 Remember en Dev) y 2 abiertos aparte (USO.55 `chat-retry-report`, USO.56 `keybindings`). `chat-attachments`
  pasó al reintento. Todos los flujos tocados en vivo con `gate:evidence`.
  Gate en vivo: navegador Playwright: re-corrida de los 24 rojos con gate:evidence
  — `docs/done/evidence/RUN.3.4-rerun.json`
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/RUN.3.4.md
