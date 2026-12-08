# MET.1.4 — El orquestador parte el trabajo

Rol: `criterio`. Escrito con `/effort medium` (2026-12-08). Mapa: `docs/specs/MET.1.4-mapa.md` (se borra con este).
GO de Carlos 2026-12-08: serial por decisión, sin paralelismo; éxito = el recorrido funciona en la entrega integrada.

## Por qué

NORTE 8 y 11: una sola tarea con toda la web; con Luna no pasa QA en 3 intentos. Hoy un turno del chat guarda una
sola propuesta (`taskProposal ??=`, `src/dashboard/handlers/chat.ts:1313` y `:2200`), `create_task` no conoce orden
y el auto-run lanza esa única tarea (`chat.ts:1542`). El harness ya integra el worktree antes de dar `done`
(`src/run/harness.ts:1418`) y `task run --id` ya marca `blocked` una tarea con dependencia sin `done`
(`src/cli.ts:1207`).

## Diseño

Las llamadas a `create_task` de un mismo turno forman una **cadena en el orden en que se llamaron**: la tarea `i`
lleva `depends_on: [id de la tarea i-1]`. El orquestador no declara dependencias (no se agrega campo al schema):
solo parte y ordena. Se lanza la primera; cuando una tarea de la cadena termina `done`, el dashboard lanza la
siguiente en la misma sesión. Nunca dos a la vez.

### 1. Varias propuestas por turno — `src/dashboard/handlers/chat.ts`

- `taskProposal: TaskProposal | null` → `taskProposals: TaskProposal[]`. En `persistChatStep` (`:1313`) se agrega
  cada propuesta de `taskProposalFromStep`; si el paso trae `toolUseId` y ya se agregó una con ese id, se ignora
  (el mismo `tool_use` puede llegar dos veces). En el camino API (`:2200`) también se agrega en vez de pisar.
- Tope `MAX_TASKS_PER_TURN = 8`. Desde la novena: no se crea, y la nota del turno lo dice.
- `settleTaskIntent` (`:1467`):
  - Si alguna propuesta es `!ok` → error como hoy (`create_task: <error>`) y no se crea ninguna.
  - `taskCreationBlocker` se evalúa por propuesta (sus `outputs`); el primero que bloquea corta todo, sin crear.
  - `buildNaturalDraft` se llama **una vez** por turno (no por propuesta); de él se usan `taskClass` y la skill
    (`pickAutoSkill`) para todas. Descripción, outputs, criterios y `level` salen de cada propuesta, como hoy.
  - `projectRule`/`chatAgentTaskFields` se resuelve por propuesta (depende de `output`).
  - Propuesta con todos sus outputs ignorados por Git → se salta (no entra en la cadena); si se saltan todas,
    `autoTaskSkipped` como hoy.
  - Ids: la primera usa `reserveTurnTask` como hoy (`chat-<turnId>`); la `n`-ésima (n ≥ 2) `chat-<turnId>-<n>` con
    `reservedId: true` (choque → 409, no se repite). Sin turno activo, `draft.id` y sufijo `-<n>`.
  - Se crean todas en orden con `createTaskRecord`; la `i` recibe `depends_on: [idDe(i-1)]`. Si una creación falla,
    no se lanza nada y la nota da el error; las ya creadas quedan `pending` (visibles en Tasks).
  - Lanzamiento: modo `manual` → todas `held` como hoy; si no → `spawnTaskRun` solo de la primera.
  - `autoTask` sigue describiendo la **primera** tarea (la tarjeta del turno no cambia). Se agrega
    `queued: string[]` con los ids siguientes al tipo de `autoTask` en sus variantes con `id`.
  - Nota: hoy `▶ Run requested for task \`A\`.`; con cadena agrega ` Then: \`B\`, \`C\`.` (una línea). En manual,
    la misma idea con `⏸`.
- `buildAutoTaskInstruction` (`:192`): reemplazar "call `create_task`" por instrucciones de partir:
  `If files must be created or modified, split the work into tasks that one executor can finish and verify on its
  own (for a website: one task per page section or concern, plus one for shared setup first), calling \`create_task\`
  once per task in execution order (at most 8). Tasks from one reply run one at a time, each starting from the
  merged result of the previous one; if one fails, the next ones wait. Each description must be self-contained and
  name the files it builds on. A single small change is one task.` El resto del texto queda.

### 2. `depends_on` al crear — `src/dashboard/handlers/tasks.ts`

- `CreateTaskParams` (`:340`) gana `depends_on?: string[]`; `createTaskRecord` lo escribe si no está vacío.
- `handleApiTasksCreate` no lo acepta (fuera de alcance).

### 3. Encadenar al terminar — `src/dashboard/handlers/task-run-reconcile.ts`

- Nueva función exportada y pura `nextChainedTask(tasks, doneId): string | null`: primera tarea en orden del archivo
  con `status === 'pending'` cuyo `depends_on` incluye `doneId` y todas sus dependencias están
  `done`. Si no hay, `null`.
- En `reconcileRow` (`:93`), tras `settleTaskRun(row, result)` con `task.status === 'done'`: si `row.session_id` no
  es nulo y `loadOrcheConfig(row.root).permissionMode !== 'manual'`, buscar `nextChainedTask` sobre
  `loadTasks(row.root).tasks` y lanzar con `spawnTaskRun(root, id, undefined, row.project_id, row.session_id)`
  (exportarla de `tasks.ts`). Error al lanzar → `console.error`, no rompe el settle. Vale para el `exited` de esta
  sesión y para el reconcile de arranque: actualizar el comentario "Nunca relanza un run" (`:153`) — no relanza;
  puede lanzar la siguiente de una cadena.
- Sin sesión (tarea lanzada desde Tasks o CLI) no se encadena: el comportamiento de `tasks.yaml` con dependencias
  escritas a mano no cambia.

### 4. NORTE — `scripts/norte/run.mjs`

- Bucle de pendientes (`:290`): una tarea `pending` cuyo `dependsOn` tiene alguna dependencia no `done` no cuenta
  como "pending without launch" (espera su turno, no es intervención).
- Fin de espera (`:270`): además de las terminales, cuenta como terminada una `pending` con alguna dependencia en
  `failed_permanent` o `paused` (la cadena se cortó). El veredicto ya la marca `status pending` → `fail`.

## Qué no tocar

- Paralelismo, grafo (`src/run/graph-runner.ts`), `--all` de `task run`, el schema de `create_task` (no se agrega
  `depends_on` ni nada), la UI del hilo (cada tarea encadenada ya deja su reporte por `settleTaskRun`, `task-report.ts:247`).
- Umbrales de cobertura.

## Tests (rojos antes del cambio)

- `src/dashboard/__tests__/chat-create-task.test.ts`: un turno con 3 `create_task` → 3 tareas `chat-<turn>`,
  `-2`, `-3` con `depends_on` encadenado; solo la primera lanzada; nota con `Then:`. Duplicado por `toolUseId` → 1
  tarea. Una propuesta inválida entre válidas → ninguna creada. 9 propuestas → 8 y nota. Modo manual → 3 `held`.
- `nextChainedTask`: casos dependencia `done`/no `done`, varias pendientes (elige la primera), sin dependientes.
- `reconcileRow`: `done` con sesión y modo automático lanza la siguiente (lanzador inyectable o `spawnTaskRun`
  mockeado según el patrón del archivo de tests existente); sin sesión, en manual o con `failed` no lanza.
- `scripts/norte/run.test.ts`: pendiente con dependencia no `done` no interviene; pendiente con dependencia
  `failed_permanent` cuenta como terminada.
- `src/chat/chat-context.test.ts` o el test de `buildAutoTaskInstruction`: el texto pide partir y nombra el orden.

## Verificación

1. `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage` en verde.
2. En vivo (lo corre el cerebro): HOME temporal, proyecto con config ejecutor Haiku, orquestador Sonnet; pedir en el
   chat "crea `a.txt`, `b.txt` y `c.txt` con una línea cada uno, una tarea por archivo". Esperado: 3 tareas
   encadenadas en `tasks.yaml`, corren de a una (timestamps de `runs` sin solaparse), 3 reportes en el hilo, los 3
   archivos en `master` al final. Captura del hilo en `docs/done/evidence/MET.1.4/`.
