# PUL.13 — Context enseña lo que el agente lee

Criterio: decidir qué contexto recibe cada agente sin duplicar lo que su CLI ya lee por sí solo.

GO de Carlos (2026-12-30). Interfaz: `docs/reference/ui-criterios.md`, en inglés. No commitear; no tocar `PLAN.md` ni `NEXT.md`.

Referencias (12-30): code.claude.com/docs/en/memory: Claude lee `CLAUDE.md` y, si no hay ninguno en la carpeta o por encima, `AGENTS.md` (desde la 2.1.277). Codex lee `AGENTS.md`. **Confirmar en la documentación de Codex y OpenCode antes de escribir la
etiqueta de cada uno.** **Contraprueba:** un proyecto con `CONTEXT.md` viejo y `AGENTS.md` nuevo: la tarea sigue recibiendo el resumen del proyecto y las reglas nuevas.

## Hallazgo que corrige el informe
Lo que las tareas reciben como "AGENTS.md" no es el archivo: es un resumen del stack generado y guardado en la DB (`src/context/load.ts`, `projects.agents_md`). `CONTEXT.md`, si existe, sustituye a ese resumen
(`src/run/middlewares/context-inject.ts:9`). Los archivos reales los lee cada CLI por su cuenta; el ejecutor por API no lee ninguno.

## Qué cambia
1. `CONTEXT.md` deja de sustituir nada: se quita `context-inject` y lo que quede sin uso. `context_source` guarda la verdad ("project summary"), sin migrar lo viejo.
2. El ejecutor por API recibe el `AGENTS.md` real del proyecto (o `CLAUDE.md` si no hay), con tope de tamaño y aviso si se recorta. A los CLI no se les repite.
3. Fuera `POST /api/project/context/regenerate` (`src/dashboard/handlers/project.ts:56`): ejecuta `src/cli.ts` del proyecto, que solo existe en este repo; nadie lo llama. `orchestos context compress` y su mención en README, fuera también si nada más los usa.
4. **Pestaña Context → "Instructions"**: una fila por archivo que un agente lee (`AGENTS.md`, `CLAUDE.md`, y el `CLAUDE.md` global como solo lectura), con quién lo lee ("Claude", "Codex", "API"). Abrir una fila muestra el contenido y "Edit" lo edita ahí
   mismo con el `PUT /api/explorer/file` que ya existe, con su control de cambios ajenos. Si no existe, "Create". `CONTEXT.md` sale solo si existe, como documento que ningún agente recibe solo.
   La etiqueta de quién lo lee sale de una función con prueba, no de texto fijo. Enlaces, búsqueda de Settings y flujos (`project-tabs`) al día.

## Pruebas
Rojas contra el código actual: `CONTEXT.md` no sustituye; API recibe `AGENTS.md`; un CLI no lo recibe dos veces; quién lee qué, con y sin `CLAUDE.md`; guardar con el archivo cambiado por fuera no pisa.
`bun run typecheck`, `bun run lint`, pruebas de lo tocado, `node scripts/ui-gate/run.mjs project-tabs`.
