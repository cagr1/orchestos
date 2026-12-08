# MET.1.1 — Recibo por tarea: configurado contra ejecutado

Decisión de Carlos (2026-12-08): lo ejecutado distinto de lo configurado **avisa, no bloquea**. Caso real: NORTE 1–9
ejecutaron con Claude Opus porque el proyecto no tenía rol Executor (respaldo de USO.78) y nada lo dijo.

## Qué cambiar

1. `src/run/harness.ts:294-300` y `:325-332` (`rolesJson`): guardar en `roles_json` la procedencia del ejecutor.
   - `executor.source`: `'config'` (ruta de `autoRoute` con `route.source === 'executor'`), `'task'`
     (`route.source === 'task'`: la tarea fija su modelo), `'chat-agent'` (el respaldo de `defaultCliAssignment()` en
     `:296-300`, sin rol Executor), `'override'` (`modelOverride` presente y distinto de `route.model`).
   - `configured`: `{ agent, model }` de `effectiveConfig.roles.executor` cuando existe; ausente si no hay rol.
   - El `executor` guardado debe ser el efectivo: `model` = `ctx.model` (`:340`), no `route.model`, para que
     `override` quede reflejado. Si con el respaldo `model` es `''`, guardar el modelo que el CLI usó si el harness lo
     conoce; si no, dejar `''` (la UI mostrará el agente).
2. `src/dashboard/handlers/task-report.ts:53-58` (`RunRolesSchema`): aceptar los campos nuevos (opcionales; los runs
   viejos no los tienen). Nueva función junto a `reviewNote` (`:71`) que devuelve `TaskReportData['executor']`:
   - `source === 'chat-agent'` → `{ ran, reason: 'no-executor-role' }`.
   - `configured` presente y (`agent` o `model` distintos del efectivo) → `{ ran, configured, reason: 'mismatch' }`.
   - cualquier otro caso (coincide, `task`, run viejo sin dato) → `undefined` (nada que mostrar).
   - `ran`/`configured`: etiqueta legible del modelo (reusar la que ya usa la tarjeta en
     `src/dashboard/app/src/components/thread/taskCards.ts:85-88`, o el label del CLI si `model` es `''`).
   Asignarla en `buildTaskReportData` (`:109`) en todos los desenlaces con run (done, failed, paused), no solo `done`.
3. `src/db/chat-sessions.ts:64-84` (`TaskReportData`) y `src/dashboard/app/src/types/orchestos.ts:283`: campo
   `executor?: { ran: string; configured?: string; reason: 'no-executor-role' | 'mismatch' }`.
4. `src/dashboard/app/src/components/thread/TaskCard.tsx:428`: una línea con el mismo estilo que "Reviewed by…"
   (`text-xs text-app-muted`, sin estilos nuevos), visible en cualquier estado de la tarjeta cuando `last.executor`
   existe:
   - `no-executor-role` → `Ran {ran} · no Executor role`
   - `mismatch` → `Ran {ran} · configured {configured}`

## Qué no tocar

- No bloquear ni cambiar la ruta elegida: el harness sigue ejecutando igual (USO.78 vigente).
- No tocar el aviso de revisor (`review`), ni `scripts/norte/`, ni Settings.
- Sin CSS nuevo; textos en inglés como el resto de la tarjeta.

## Cómo se verifica

- Tests de harness: sin rol Executor → `roles_json.executor.source === 'chat-agent'` y sin `configured`; con rol →
  `'config'` y `configured` igual al efectivo; con `modelOverride` distinto → `'override'`.
- `src/dashboard/handlers/task-report.test.ts`: los tres casos de la función nueva + run viejo sin campos → sin
  `executor`. Cada test se ve en rojo contra el código actual.
- `src/dashboard/app/src/components/thread/TaskCard.test.tsx`: las dos líneas se pintan y no aparecen sin `executor`.
- `bunx tsc --noEmit`, `bunx biome check`, `bun run test:coverage`.
- El cerebro lo prueba en vivo: proyecto sin config → tarea por chat → la tarjeta dice `Ran … · no Executor role`
  (captura).
