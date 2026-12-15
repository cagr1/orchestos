# NORTE.2.3 — En Dev el agente edita, no propone tarea

GO de Carlos (2026-12-10). Ensayo 1 de NORTE.2 (`docs/done/evidence/NORTE.2.1/ensayo-1.log`): en Dev, "crea una
landing" se volvió una tarea; la vuelta señalar → cambio (< 2 min) no puede pasar por una tarea. Como en cualquier ADE,
el turno de Dev edita los archivos del proyecto según el selector de aprobación del composer.

## Hoy (verificado)

- El composer manda `approvalMode` (`full` | `auto-edit` | `supervised`) en el body (`AgentComposer.tsx:845`,
  `api/chat.ts:789`); el servidor lo lee (`handlers/chat.ts:1011`) y solo lo usa al crear tareas (`chat.ts:1540`).
- Codex chat de proyecto: `thread/start` con `sandbox: input.generalChat ? 'workspace-write' : 'read-only'`
  (`src/run/executors/codex-app-server.ts:754`). Revisar también el camino `codex exec` (`buildCodexArgs` en
  `src/run/executors/codex.ts`) si el chat de Dev puede usarlo.
- Claude chat de proyecto: `--tools` = `CLAUDE_CHAT_TOOLS` (solo lectura) salvo `cut`, que ya recibe
  `Read,Glob,Grep,Edit,Write,Bash` (`src/run/executors/external.ts:590-596`).
- Prompt: con `run_in_terminal` ofrecido dice "File changes go through create_task." (`src/chat/chat-context.ts:268`);
  `responseGuidance` (`chat-context.ts:296`) y `userProfile` (`chat-context.ts:310`, "interview them before
  create_task") empujan a tarea.
- Sesión `mode: 'code'` = Dev; `chat` es frontera de solo lectura dura (`src/db/chat-sessions.ts:567`).

## Qué cambiar

Solo para turnos de **sesión `code` con proyecto** (Dev) que no sean `/cut`. Chat (`mode: 'chat'`), chat general y
`/cut` quedan exactamente como están.

1. **Permiso según `approvalMode`** del mensaje (sin valor → `auto-edit`, el default del composer):
   - `full`: Codex `workspace-write`; Claude `Read,Glob,Grep,Edit,Write,Bash`.
   - `auto-edit`: Codex `workspace-write`; Claude `Read,Glob,Grep,Edit,Write` (sin Bash; los comandos siguen por
     `run_in_terminal`).
   - `supervised`: como hoy (solo lectura; los cambios van por `create_task`).
   Codex guarda el hilo por sesión y fija el sandbox en `thread/start`: el permiso tiene que valer por turno también en
   hilos ya creados (override por turno si el app-server lo admite, o recrear el hilo al cambiar el permiso; decidir
   leyendo el protocolo del app-server que ya usa el archivo). Los turnos de Claude con escritura conservan el resto
   de flags de frontera (`CLAUDE_CHAT_BOUNDARY_FLAGS`, `--settings`).
2. **Prompt** (`chat-context.ts`): con escritura, el texto dice que edite los archivos del proyecto directamente para
   lo que pide el usuario, que levante o reinicie el servidor con `run_in_terminal` si hace falta y revise con
   `preview_*`; que use `create_task` solo cuando el usuario pida una tarea explícitamente. La entrevista previa de
   `userProfile` aplica solo a `create_task`, no a ediciones directas. Sin escritura, el texto actual.
   Nuevo campo de entrada (p. ej. `canEdit: boolean`) derivado en el handler; el texto se deriva de él, como hoy de
   `offeredTools`.
3. `create_task` se sigue ofreciendo en Dev.

## Qué no tocar

Ejecutor de tareas, QA, worktrees, `/cut`, chat general, sesiones `mode: 'chat'`, UI del composer.

## Tests (rojo antes, verde después)

- `chat-context.test.ts`: Dev con `canEdit` → texto de edición directa y sin "File changes go through create_task";
  sin `canEdit` → texto actual.
- Args de Claude (test existente de `external.ts`): Dev `auto-edit` → tools con `Edit,Write` sin `Bash`; `full` con
  `Bash`; `supervised` y `chat` → `CLAUDE_CHAT_TOOLS`.
- Codex (`cut-chat.test.ts` o el test del app-server): Dev `auto-edit` → `workspace-write`; `supervised` y `chat` →
  `read-only`; un hilo existente creado en `read-only` recibe escritura en el turno siguiente con `auto-edit`.

## Verificación del ejecutor

`bunx tsc --noEmit`; los archivos de test tocados; `bunx biome check` de los archivos tocados. Entregar el diff y la
salida cruda. No commitear ni tocar `PLAN.md`.
