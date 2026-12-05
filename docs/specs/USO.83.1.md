# USO.83.1 — las tareas salen del repo y de la historia del usuario (GO de Carlos 2026-12-05)

Hoy: `tasks.yaml` en la raíz del proyecto, y OrchestOS lo commitea al crear, lanzar, borrar y cerrar
(`commitTasksYaml`: `src/dashboard/handlers/tasks.ts:444,481,804,839`, `src/run/graph-runner.ts:353`;
`commitFinalTaskState`: `src/cli.ts:1174,2355`). No hay tabla de tareas en la DB: el YAML es la única fuente.

## Alcance

1. **Dónde vive**: `<proyecto>/.orchestos/tasks.yaml`. `tasksPath()` (`src/tasks/loader.ts:21`) pasa a esa ruta y es
   la única: los `join(root, 'tasks.yaml')` sueltos (`tasks.ts` ×10, `setup.ts:134,231,255`, `cli.ts:2077`) y las
   herramientas del chat (`chat.ts:690,838`) usan el helper.
2. **Fuera de git**: `.orchestos/tasks.yaml` se suma a `ENTRIES` de `src/run/git-exclude.ts:5` (info/exclude, sin tocar
   el `.gitignore` del usuario).
3. **Nada se commitea**: se borran `commitTasksYaml` y `commitFinalTaskState` y sus llamadas; `commitPaths` (Commit &
   Run) se queda.
4. **Worktree**: la tarea corre en un worktree que nace de HEAD y ya no trae el YAML. Toda lectura/escritura de estado
   la hace el proceso de OrchestOS con la raíz del proyecto principal; si un llamador recibe la ruta del worktree,
   `tasksPath()` la resuelve al principal (`git rev-parse --git-common-dir`). El merge-back no cambia.
5. **Proyectos existentes**: al primer acceso, si falta `.orchestos/tasks.yaml` y existe `tasks.yaml` en la raíz, se
   copia. El `tasks.yaml` de la raíz no se toca ni se borra (borrarlo ensucia el árbol del usuario y obliga a
   commitear): queda como un archivo suyo que OrchestOS ya no lee.
6. **Tests**: los que crean `tasks.yaml` en la raíz usan el helper; uno nuevo prueba crear → lanzar → cerrar sin un
   solo commit en el repo del usuario; otro la copia del punto 5; otro el worktree del punto 4.

## Fuera

Mover las tareas a la DB (más grande y sin pedido); el `tasks.yaml` del repo de OrchestOS; La Cosecha se limpia a mano.

## Verificación

`test:coverage` verde; en vivo en un proyecto de prueba: crear y correr una tarea desde el chat, y `git log` del
proyecto sin commits `chore(tasks)` ni `orchestos(graph)`.

## Para el ejecutor

No commitear ni tocar PLAN.md. `scripts/adversarial-review.test.ts` falla en el sandbox por EPERM en `~/.ssh` (entorno,
no del ítem). Verifica con `bunx tsc --noEmit` y los tests tocados; la suite completa y el vivo los corre el cerebro.
Antes de terminar: `git grep -nE "commitTasksYaml|commitFinalTaskState|join\(root, 'tasks\.yaml'\)" -- src` sin
resultados.
