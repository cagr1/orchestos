# PUL.4 — Tasks y Runs: primero lo que pide atención

Criterio: qué se ve primero en cada fila y cómo se resume un motivo largo se decide mirando, no copiando.

Ruta base `src/dashboard/app/src/components/`. No commitear ni tocar `PLAN.md`/`NEXT.md`. No usar `git stash` ni `prettier`. No correr `ui:gate`. Criterios de las guías:
estado → motivo → acción → evidencia; un dato una vez; insignia solo para la excepción; un botón lleno por vista; fila entera pulsable; mono solo para IDs.

## Tasks (`settings/OrchestSettingsView.tsx`, pestaña Tasks; fila en `layout/page.tsx` `ListRow`)

1. Tres grupos con título y cuenta, ocultos si están vacíos: **Needs attention** (failed, failed_permanent, paused, blocked), **In progress** (running, pending) y **Done**.
   Dentro, la más reciente primero. Done muestra 5 y "Show all (N)".
2. Fila: punto de estado, título, y debajo solo en Needs attention el motivo en una línea (primera frase útil de `retryReason`, con el texto completo en el detalle).
   A la derecha agente y modelo, fecha relativa y la acción que corresponde ("Resume" o "Run"). El ID sale de la fila; está en el detalle, copiable.
3. El estado se escribe en minúscula normal ("Failed", "Paused", "Pending") solo cuando el grupo no lo dice ya: en Done no se repite. `statusLabel` se comparte: revisar consumidores.
4. "Run Next Task" pasa a "Run next task" y solo es botón lleno si hay algo que correr; deshabilitado, su tooltip dice por qué.
5. Una función pura `taskReason(task)` para el motivo resumido, con tests: el caso real de `tasks.yaml` del repo ("unexpected: git commit failed in worktree: … ✗ Commit rechazado: otro
   agente tiene el candado…") debe dar una frase legible sin emojis ni salida de consola. La usan Tasks, el detalle y la tarjeta del chat: la causa es la misma en las tres.

## Detalle (`tasks/TaskDetailPanel.tsx`)

6. Orden: estado y motivo resumido, acción, evidencia ("View run"), y después propiedades, descripción y criterios. La salida cruda va plegada en "Raw output". El motivo de una
   tarea pausada deja de cortarse (`:344`). "No hay registro de por qué falló" pasa a inglés: "No reason was recorded".
7. "Resume" dice qué conserva si hay trabajo retenido, leyendo el handler y el registro del intento. No equiparar aplicar con QA aprobado.

## Tarjeta del chat (`thread/TaskCard.tsx`)

8. Mismo orden. "View evidence" sube junto al motivo cuando la tarea falló o está pausada, con el mismo run (`:558`, `:617`); una sola vez. Acciones y su lógica (`:362-375`) no cambian.

## Runs (`runs/RunsEvidenceView.tsx`)

9. Columnas: tarea (título o primera línea del pedido), modelo con logo, duración, costo, resultado, fecha relativa. Sin Run ID (va al detalle) ni columna "Action": la fila entera abre.
10. Un run sin QA (turno de chat) no lleva insignia. Insignia solo si falló, no se verificó o quedó retenido; aprobado = texto verde discreto. Un fallo de ejecución y un fallo de QA se
    distinguen por etiqueta ("Run failed" / "QA failed", `:117` y `:516`).
11. Cabecera: total de runs, aprobados por QA ("12 of 15") y costo con 2 decimales. "QA Pass Rate —" no se muestra si no hay runs evaluados. Fuera "Token Volume" (está en Usage).
12. Vacío, error y filtro sin resultados son tres mensajes distintos.

## Verificación

- Tests de `taskReason`, del agrupado y del orden. `rg` de cada texto cambiado en `src/` y `scripts/ui-gate/` (`tasks.mjs`, `task-stop.mjs`, `runs-graph.mjs` y otros) y actualizar los flujos.
- Se conservan: `data-task-row`, `data-task-id`, `data-list-row`, nombres accesibles "Run <id>", teclado (Enter/Espacio abre, Esc cierra).
- `bun run typecheck`, `bun run lint` y tests de lo tocado con exit 0. Caso no cubierto: lo más simple, anotado.
