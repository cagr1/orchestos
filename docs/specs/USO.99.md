# USO.99 — Plan corto: la tarea arranca con progreso

Estado: GO de Carlos 2026-12-16 (toca el prompt de todo ejecutor). Patrón: Anthropic, *Effective harnesses for
long-running agents* (al arrancar: progreso + git log + pendientes) y *Effective context engineering* (contexto mínimo).

## Problema (verificado)
- `buildPrompt` (`src/run/prompt.ts:17-25`) arma el system con contexto del proyecto, skills, roadmap e instincts;
  el user con descripción, criterios, archivos `input` y el último fallo. No recibe memoria, commits ni `NEXT.md`.
- `recordTaskMemory` (`src/db/task-memory.ts:26`) guarda por tarea: resultado, archivos, veredicto de QA, modelo.
  Ningún ejecutor la lee: una tarea que depende de otra (`depends_on`, `src/tasks/schema.ts:77`) no sabe qué hizo.

## Alcance
1. Middleware `progressContext` en la cadena de `src/run/harness.ts:397` (tras `contextInject`), patrón de
   `roadmap-context.ts`, que deja `ctx.progressBlock` y `buildPrompt` lo añade al system como `## Progress`:
   - **Dependencias**: la memoria `task/<id>` de cada `depends_on` (qué archivos dejó, QA). Es la pieza de más valor:
     la tarea 3 de una web sabe qué hicieron la 1 y la 2.
   - **Commits recientes sobre sus archivos**: `git log -5 --oneline -- <output ∪ input>`, detrás de una sonda
     inyectable (la `GitProbe` de USO.96).
   - Tope fijo: 1500 caracteres; sin datos → sin bloque.
2. Nada de `NEXT.md` en la tarea: es del chat y de la persona; la tarea ya trae su descripción (más contexto = menos
   señal).

## Fuera
- Chat (USO.96/98 ya lo cubren). Historial completo de intentos (hoy llega el último motivo, basta). Compactación.

## Verificación
- Tests: tarea con dependencia hecha → el system lleva su memoria; sin dependencias ni commits → sin bloque; tope.
- Test rojo con el código actual (el system no lleva `## Progress`).
- En vivo: dos tareas encadenadas en un proyecto de prueba; el prompt de la segunda (`ORCHESTOS_GATE_CAPTURE_DIR`
  o log del run) lleva la memoria de la primera.

## Decisión para Carlos
- ¿GO? Recomendado sí, con solo dependencias + commits (sin `NEXT.md`).
