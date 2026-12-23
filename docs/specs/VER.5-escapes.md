# VER.5 (b) — Escapes: una tarea `done` que el usuario reporta rota

Criterio: cuándo un reporte cuenta como escape y qué entra en el denominador.

Lee `docs/specs/VER.5.md` § (b), D2 (a) y D3 (a). Aquí, lo que cambia o se precisa.

## Qué hacer
- **Migración 55** en `src/db/migrate.ts` (patrón de la 54, `:1664`): tabla `escapes(id, project_id, task_id, run_id NULL, created_at, source, note)`, índice por proyecto. Módulo `src/db/escapes.ts`.
  Al purgar un proyecto se borran los suyos, como el resto de sus datos.
- **Herramienta `report_escape({task_id, note})`**. Plantilla exacta: `propose_lesson`. Seguir todos sus sitios: `src/prompts/tools/`, `src/mcp/server.ts` (`:113`, `:393`, `:596`), `src/mcp/adapters.ts`
  (`:84`, `:368`, `:375`), `src/dashboard/handlers/chat.ts` (`:1309`, `:1348`, `:1813`, `:2144`, `:2368`), `tool-description-equivalence.test.ts` y su snapshot. Vale para CLI y API por igual.
  La descripción (en inglés, breve) dice cuándo: el usuario afirma que algo de una tarea terminada no funciona o falta; no para pedidos nuevos ni cambios de gusto.
- Se registra solo si la tarea existe en ese proyecto y está `done`; `run_id` = su último run. Repetir la misma tarea en el mismo turno no duplica. Una tarea ya reportada cuenta **una vez** en la cifra, aunque tenga varias notas.
- **Aviso en el chat**, una línea: `Escape recorded: <título de la tarea>`, con el mecanismo que ya usan los avisos del turno, y una acción `Undo` que borra ese registro (D2: visible y reversible). Si no hay
  mecanismo para una acción en un aviso, dejar la línea y el endpoint `DELETE`, y decirlo en el reporte.
- **Cifra** en `GET /api/usage`: por proyecto `{ projectId, name, escaped, done }`. `done` = tareas `done` de su `tasks.yaml` con al menos un criterio verificable (`file`, `command`, `http`, `dom`; ver
  `src/tasks/schema.ts:84-90`). `escaped` = tareas distintas de ese conjunto con escape. Un proyecto cuya carpeta o `tasks.yaml` falta se omite, no rompe el endpoint.
- **UI** en `UsageDashboard.tsx`: tarjeta `Escapes` con el estilo de la lista de modelos vecina: una fila por proyecto con `done > 0` (`nombre · 1/40 · 2.5%`) y el total arriba. Sin texto explicativo. Sin
  proyectos, no aparece. Etiquetas en los dos idiomas, como sus vecinas. No depende de los filtros de rango ni de agente.

## No tocar
`scripts/norte/**` (otro ejecutor trabaja ahí a la vez; sus cambios sin commitear no son motivo para parar), el veredicto de las tareas, el juez, `src/instincts/**`, `src/run/proof-kinds.ts`,
`src/prompts/task/user-request.md`, `OrcaRightInspector.tsx`, `PLAN.md`, `NEXT.md`. No commitear.

## Verificación
- Tests: migración 55 sube, es idempotente y conserva datos; registrar solo en `done` y solo en su proyecto; sin duplicar; denominador sin `judgment`/`visual`; `Undo` borra; purga; tarjeta con y sin datos.
- `bunx tsc --noEmit`, `bunx biome check` de lo tocado, `bun run lint` (presupuestos), y los tests de lo tocado.
- El gate en vivo con navegador lo corre el cerebro.
