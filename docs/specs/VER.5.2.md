# VER.5.2 — Reintentar = verificar primero

Rol: `criterio`.

Criterio: insertar un paso sin ejecutor en el harness sin romper el registro de runs, aprobaciones ni el conteo de
reintentos exige leer el flujo completo de `runTask`.

## Por qué (Prueba4, 12-17)

La tarea `chat-a06b3aee…` quedó en pausa con `faq.html` bien hecha en su worktree preservado (`task.resume`); el
fallo era del verificador (arreglado en VER.5.1). Al relanzarla, OrchestOS le volvió a pedir la tarea entera a
DeepSeek (~100k tokens y 20+ min) en vez de comprobar lo que ya estaba hecho. Carlos: "si ya está hecho se debería
verificar". Verificar cuesta 0 tokens de ejecutor (checks y navegador) y, como mucho, una llamada del juez.

## Qué cambiar

1. **Marca al relanzar** — `src/dashboard/handlers/tasks.ts` ~698 (donde `failed`/`paused` → `retry_count = 0`):
   si la tarea tiene `resume` (worktree preservado), poner `verify_first: true`. Mismo trato en el camino de MCP
   `run_task` si no pasa por ahí (verificar con `grep -rn "retry_count = 0" src`). Campo nuevo opcional en
   `src/tasks/schema.ts` (`verify_first?: boolean`, validado como booleano).
2. **Paso sin ejecutor** — `src/run/harness.ts`, en la llamada `engine.run(ctx, …)` (~644): si
   `t.verify_first && t.resume && el worktree tiene cambios respecto de su fork point`, no llamar al ejecutor; el
   outcome es `{ files: readWorktreeDiff(ctx.effectiveRoot, ctx.task.output), inputTokens: 0, outputTokens: 0,
   usd: 0, log: ['verify-first: se verifica el trabajo preservado sin llamar al ejecutor'] }` (ver
   `src/run/executors/opencode.ts` `readWorktreeDiff`; moverlo a un módulo compartido si hace falta). Sin
   `createApprovalRun` (no hay agente). Se borra `verify_first` de la tarea al empezar (persistido), pase lo que pase.
   La fase visible es la de checks/juez; no se emite `executor`.
3. **Resultado**:
   - Pasa → `done` como cualquier corrida (run con `model` del ejecutor y 0 tokens; `executor_reply` null).
   - Falla (checks, web, integridad o juez) → `pending` **sin incrementar `retry_count`**, con `retry_reason` = el
     fallo, `resume` intacto; la siguiente corrida llama al agente con ese fallo (camino normal de resume).
   - Integridad: en el paso sin ejecutor no hay turno de corrección en sesión (no hay sesión); la señal cuenta como
     fallo del paso y pasa al agente en la siguiente corrida.
4. Sin `resume` o sin cambios en el worktree: comportamiento de hoy (se ignora la marca y se borra).

## No tocar

El juez, `MAX_RETRIES`, VER.5.1 (páginas, `unverified`), el flujo de aprobaciones del ejecutor, la UI (la tarjeta
ya muestra la corrida y su fase).

## Verificación

- Tests (rojo contra el código actual, verde después), en `src/__tests__/` junto a los de harness:
  - tarea con `resume` + `verify_first` + cambios que pasan los checks → `done`, el engine mock **no** se llama,
    run con 0 tokens, `verify_first` borrado.
  - mismo caso con un check que falla → `pending`, `retry_count` igual que antes, `retry_reason` con el fallo,
    engine no llamado; segunda corrida → engine llamado.
  - `verify_first` sin `resume` → engine llamado, marca borrada.
  - handler: relanzar una tarea `paused` con `resume` deja `verify_first: true`; sin `resume`, no.
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (lo corre el cerebro): relanzar la tarea FAQ de Prueba4 desde el dashboard → `done` sin llamada a
  DeepSeek (0 tokens de ejecutor en el run).
