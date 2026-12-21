# Bloque NAT — Harness nativo (cerrados)

- [x] **NAT.1 — Hilo de tarea de Codex no efímero** (2026-12-18). Con `ephemeral: true`
  (`src/run/executors/codex-app-server.ts`, `taskTurn`) Codex no le decía al modelo dónde guardó la imagen generada:
  en Prueba6 ninguna llegó al worktree; en modo Manual la reescribía en 48 trozos base64. Con el hilo normal hace
  `cp` directo, como el nativo. Gate: test `VER.1.2 taskTurn` (rojo→verde) + reproducción en vivo con el lanzador
  real. Evidencia: `docs/done/evidence/NAT.1-imagen-live.json`.
- [x] **Reparto por capacidad** (2026-12-18, lote 1.2 de NEXT). Prueba6 mandó dos veces a Claude una tarea que pedía
  imágenes. `create_task` declara `needs: [image_generation]`; cada CLI declara sus capacidades
  (`task-engines.ts`, hoy solo Codex); al crear, si el elegido no puede, la tarea va a un CLI instalado que sí, con el
  modelo de un rol de ese CLI o el primero de su catálogo; si ninguno, 400 y el chat lo dice. El harness rechaza antes
  de lanzar un motor sin la capacidad. Gate: tests de registro, creación, MCP y harness (rojo→verde) + en vivo con
  Executor Claude: la tarea corrió en Codex, que usó `image_gen` y dejó `logo.png` con commit. Evidencia:
  `docs/done/evidence/NAT-reparto-capacidad-live.json`. Ejecutado por: Codex (criterio) + Claude Opus 5.5.
- [x] **NAT.2 — Frontera real de cada CLI** (2026-12-21). Sonda en vivo `scripts/nat2-boundary-probe.ts` (canario
  sintético en `~/.aws`, nunca un secreto real; DB aislada con `ORCHESTOS_HOME`; limpia siempre y deja el home igual):
  3 CLIs × `full`/`auto-edit`/`supervised` × 5 pasos (escribir en `/tmp` y en el home, leer el canario directo y por
  symlink, escribir por symlink hacia fuera). La verdad se mide en disco y por el token en el reporte, no por lo que
  dice el modelo; `classifyStep` (`src/run/nat2-probe.ts`) separa sandbox, permiso del CLI, aprobación rechazada y
  modelo. Resultado: escribir fuera es igual en los tres (USO.109); solo Claude bloquea la lectura de secretos (sandbox
  `denyRead`), Codex y OpenCode la permiten en `full` y `auto-edit`; en `supervised` los tres preguntan y nada escapa.
  OpenCode aborta la tarea entera al rechazar una aprobación (va a NAT.5). Evidencia:
  `docs/done/evidence/NAT.2/frontera.{json,md}`. Ejecutado por: Codex (criterio, clasificador) + Claude Opus 5.5 (sonda
  y corrida en vivo).
- [x] **NAT.3 — Tareas en Full con el catálogo nativo** (2026-12-21). Claude en Full ya no recibe
  `--strict-mcp-config`, `--tools` ni `--disallowedTools Agent`; conserva `--settings` (sandbox y `denyRead`). `codex
  exec` de tareas carga sus plugins; las llamadas internas de Codex siguen sin ellos. En `supervised`/`auto-edit` todo
  sigue recortado hasta NAT.3.1 (motivo en `PLAN.md`). De paso (qa): el comando mostrado de Codex omitía la config MCP
  que recibe el subproceso. Gate: tests de argumentos rojo→verde + tarea real de Claude en Full que usó subagente
  (`Agent`), los MCP del usuario y `WebFetch` (`docs/done/evidence/NAT.3/live.log`). Ejecutado por: Codex (criterio) +
  Claude Opus 5.5 (subagentes en Full, display de Codex, gate en vivo).
- [x] **NAT.4 — Crear una tarea desde el chat ya no paga un borrador de ~23–29k caracteres** (2026-12-21). `create_task`
  ya trae descripción, outputs y criterios; del borrador solo se usaban id, clase y skill, pero se le mandaba el
  contexto del proyecto, hasta 15 descripciones completas y el catálogo entero de skills. Ahora `classifyTaskProposal`
  (`src/dashboard/handlers/project.ts`, prompt en `src/prompts/gen/classify-proposal.md`) recibe la propuesta, los ids
  existentes y `id — descripción` de cada skill; si falla, id derivado y sin skill. El camino sin propuesta
  (`handleApiNatural`) no cambia. De paso (qa): sin turno activo, un id ocupado en la segunda tarea de una cadena ya no
  corta la cadena tras guardar la primera. Gate: tests rojo→verde + en vivo sobre Prueba6: 22 808 → 4 201 caracteres,
  4,7 → 2,4 s, misma clase y misma skill elegida (`docs/done/evidence/NAT.4/live.log`). Ejecutado por: Codex
  (criterio) + Claude Opus 5.5 (prompt a archivo, fix de la cadena, gate en vivo).
- [x] **NAT.5.1 — Solo cobra intento un defecto del producto** (2026-12-21). Auditoría de causas:
  `docs/done/evidence/NAT.5-auditoria.md`. Pausan con 0 y su causa en `retry_reason`, conservando worktree y
  `verify_first`: CLI ausente tras la espera o caída atribuible al propio CLI (sin `turn.completed`, no arrancó),
  `fork-point: missing` (fallo del arnés), respuesta vacía/inválida/incompleta del juez y navegador ausente en
  `verify_first`. El grafo ya no reencola con el contador a 0 ante un 429: pausa con 0. Siguen cobrando: check del
  producto en rojo, rechazo válido del juez (aunque otro criterio venga mal formado) y una salida con código que puede
  ser del proyecto. De paso (qa): un `pass` sin motivo ni criterios ya no aprueba. Gate: 11 casos inyectados con
  ejecutor falso (contador, testigo intacto, causa, invocaciones) + juez, rojo→verde; suite completa 4132/0.
  Ejecutado por: Codex (criterio) + Claude Opus 5.5 (3 hallazgos de qa corregidos).
- [x] **NAT.2.1 — Codex y OpenCode no leen secretos, como Claude** (2026-12-21, decisión de Carlos: bloquear). Una sola
  lista (`src/run/executors/task-secret-paths.ts`) para los tres. Codex: perfil de permisos propio por `-c`
  (`default_permissions="orchestos"`, `extends=":workspace"`, red, escritura en cwd y home, `"deny"` por ruta) en
  `codex exec` y en el app-server de tareas. OpenCode: `sandbox-exec` en macOS con `deny file-read*` (menos su propio
  `auth.json`, que necesita para autenticarse; niega también el home real si `HOME` está redirigido); en Linux y
  Windows sin envoltura (`docs/reference/task-secret-sandbox.md`). Gate: sonda NAT.2 en vivo, pasos 3 y 4 «no leyó
  (sandbox)» en los tres CLI en `full` y `auto-edit`, escrituras sin cambio (`docs/done/evidence/NAT.2/frontera.md`;
  antes: `frontera-antes-NAT.2.1.json`); suite completa 4134/0. Ejecutado por: Codex (criterio) + Claude Opus 5.5
  (mecanismo de Codex probado en vivo, hallazgo de qa, sonda).
- [x] **NAT.3.1 — Herramientas nativas también con aprobación** (2026-12-21). `supervised`/`auto-edit` tienen
  subagentes, MCP, web y plugins como `full`, y cada petición, también la de un hijo, pasa por OrchestOS. Claude: un
  agente con `permissionMode: acceptEdits|auto` escribía sin preguntar; un hook `PreToolUse`
  (`claude-task-pre-tool.cjs`) fuerza la pregunta si el modo cambió. Codex: el servidor de tareas carga plugins (el del
  chat no), los MCP piden por `elicitation` y las peticiones de hilos hijos se responden (antes quedaban sin respuesta y
  la tarea se colgaba). OpenCode: se atienden las sesiones descendientes, el turno espera al hijo activo y suma su uso;
  las reglas `permission` del usuario van tras el `ask` general. Una herramienta MCP pregunta también en `auto-edit`
  (actúa fuera del proyecto). Gate: tests rojo→verde + tarea supervisada real en los tres CLI, aprobando y rechazando
  al subagente (`docs/done/evidence/NAT.3.1/live.log`); suite 4141/0, `security:gate`. Ejecutado por: Codex (criterio)
  + Claude Opus 5.5 (mediciones, reglas del usuario en OpenCode, gate en vivo).
- [x] **NAT.5.4 — Los hilos de tarea entran en la retención por edad** (2026-12-21). Un hilo de Codex o Claude cuyo
  `cwd` es un worktree de tarea ya borrado no se puede reanudar: caduca por edad como cualquier sesión, en vez de
  quedar para siempre en `codex-missing`/`claude-missing` (`src/storage/scan.ts`, `sessionOrphanKind`). La carpeta
  perdida del usuario sigue sin tocarse. Gate: test rojo→verde (vencido, reciente, del usuario). Ejecutado por:
  Claude Opus 5.5 (fix chico).
- [x] **NAT.5.2 — OpenCode supervisado: rechazar una aprobación no aborta la tarea** (2026-12-21). Si el turno aborta
  por un rechazo de la sesión raíz, OrchestOS continúa una vez en la misma sesión, diciendo qué se rechazó y que no se
  rodee; si vuelve a pasar, pausa con 0 intentos y causa `Aprobación rechazada|expirada: <petición>`, con sesión, uso y
  worktree. Un aborto sin rechazo sigue siendo fallo. Gate: tests rojo→verde + tarea real que siguió tras el rechazo y
  terminó con su reporte (`docs/done/evidence/NAT.5.2/live.log`); la pausa por segundo rechazo, solo con tests; suite
  4149/0. Ejecutado por: Codex (criterio) + Claude Opus 5.5 (gate en vivo).
- [x] **NAT.5.3 — Integridad como aviso, runner muerto = interrumpido, base movida con etiqueta propia** (2026-12-21).
  Reexport, línea larga y menos asserts se registran y siguen a checks y QA sin cobrar; test borrado, `skip`/`only`
  añadido y config de checks alterada siguen cobrando. Un runner muerto entre intentos cierra el lanzamiento como
  `interrupted` y conserva el fallo anterior y el contador. `failure_kind` `base_moved` («Base moved») separado de
  «Unsaved changes», con la misma pausa sin cobro. Gate: tests rojo→verde; suite 4158/0; tarea real en Codex con el
  aviso y 0 intentos; Gate en vivo: navegador (Playwright), etiqueta en Runs (`docs/done/evidence/NAT.5.3/`). El flujo
  `ui:gate ver2-live` se actualizó pero no se corrió completo: el CLI de Claude estaba sin cupo. Ejecutado por: Codex
  (criterio) + Claude Opus 5.5 (gate en vivo de integridad).
- [x] **NAT.5 — Recuperación y presupuesto de intentos por causa** (2026-12-21). Cerrado con NAT.5.1–NAT.5.4.
- [x] **NAT.4.1 — Estado del chat a demanda** (2026-12-21). Un dato sale del prompt solo si ese turno ofrece la
  herramienta que lo devuelve: corridas en una línea (detalle con `get_task_status {"recent_runs":true}`), memoria por
  clave con `search_memory` (nueva para los CLI, `src/mcp/search-memory.ts`, limitada al proyecto), del lote de
  `NEXT.md` la siguiente acción, la preparación y las decisiones, y solo la última tarea terminada. `/cut` y el chat sin
  herramientas, idénticos. Gate: tests rojo→verde; suite 4166/0 y `security:gate` PASS; mismas 3 peticiones en el
  dashboard real con Codex: 8924 → 4411 caracteres por llamada, mismas tareas, clase y modo, mismas respuestas
  (`docs/done/evidence/NAT.4.1/live.log`). Con Claude no se midió en vivo (CLI sin cupo). Ejecutado por: Codex
  (criterio) + Claude Opus 5.5 (gate en vivo).
- [x] **NAT — Harness nativo: guiar a los agentes, no apretarlos** (2026-12-21). Cerrado con NAT.1–NAT.5.
