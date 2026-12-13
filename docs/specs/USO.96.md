# USO.96 — Plan corto: "qué cambió desde tu último turno"

Estado: espera el GO de Carlos (PLAN.md § USO.96). Patrón: Anthropic, *Effective context engineering for AI agents*
(contexto mínimo de alta señal).

## Problema (verificado en código)
- Al retomar una sesión, si el hash del system cambió, se reenvía **entero** dentro de `<orchestos-context-update>`:
  Claude `src/run/executors/chat-adapters.ts:159-163` (decide `src/chat/claude-resume.ts`), Codex
  `src/run/executors/codex-app-server.ts:835-837`. El hash ya excluye la línea `Now:` (`codex-app-server.ts:81`).
- El bloque de tareas incluye todo lo que no está `done` (`src/chat/chat-context.ts:155-191`): demos viejas y atascadas.
- Las entradas `task/*` del bloque Memory repiten tareas y runs.
- Ningún turno dice qué commits entraron ni cuánto tiempo pasó.

## Alcance
1. **Diferencia por secciones**, una función común `contextDelta(prev, next)` en `src/chat/` para Claude y Codex:
   compara el system anterior y el nuevo por secciones (`Tasks`, `Batch in progress`, `Memory`, `Specs`, …) y manda
   solo las secciones que cambiaron, enteras, más:
   - tiempo desde el último turno;
   - commits nuevos: `git log <head_anterior>..HEAD --oneline`, tope 10.
   El system completo sigue yendo en el primer turno, al recrear el hilo o sin sesión.
2. **Guardar el último estado** por sesión junto al hash que ya existe (`src/db/chat-sessions.ts:337-347`): texto
   del system enviado y `HEAD`. Migración de una columna o dos; sin estado previo → system completo, como hoy.
3. **Podar el bloque de tareas**: `pending`/`running` en orden de ejecución y `failed` de los últimos 3 días; el resto
   va a un contador ("+N antiguas — list_tasks").
4. **Quitar `task/*` del bloque Memory** del chat (siguen en la DB y en `list_tasks`).

## Fuera
- Prompt del ejecutor de tareas (USO.99). Compactación propia. Cambiar `NEXT.md` o `/cut`.

## Verificación
- Tests de `contextDelta`: sin cambios → nada; cambia solo una tarea → solo `Tasks`; commit entre turnos → línea del
  commit; primer turno → system completo.
- Test rojo/verde por adaptador (Claude y Codex) de que el reenvío es el delta y no el system.
- En vivo: dos turnos con un commit en medio; el segundo `input` lleva el delta y menos tokens que hoy (medido con
  `context_used_tokens` del run).

## Decisiones para Carlos (con recomendación)
- Diferencia **por sección entera** (recomendado: simple y legible para el modelo) frente a diferencia por líneas.
- Poda: `failed` de más de 3 días al contador (recomendado) o mostrarlas siempre.
