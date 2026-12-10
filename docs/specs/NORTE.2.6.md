# NORTE.2.6 — Sin tope de reloj; se vigila la inactividad

Decidido por Carlos (2026-12-10). "Un límite de tiempo es jugar contra el agente."

- Ningún trabajo de agente tiene tope total de reloj.
- **Inactividad** = el agente no emite eventos. Un comando abierto no cuenta como inactividad.
- A los **90 s** de inactividad se muestra un aviso.
- A los **5 min** se recupera: se termina el proceso y se reintenta **una vez** en la misma sesión con
  "Continúa donde quedaste.".
- Si vuelve a colgarse, queda detenido con el motivo a la vista.
- Mientras hay un comando abierto se muestra "Command running" y el reloj de inactividad no corre.

## Hoy (inventario de `delegate leer`, 2026-12-10; las líneas pueden haberse movido algunas)

- **Turno de chat**:
  - `chatTurnTimeoutMs()` (`src/chat/turn-timeout.ts`) da un tope **total**: 30 min si puede editar, 120 s si no.
    Se puede cambiar con `ORCHESTOS_CHAT_TURN_TIMEOUT_MS`.
  - Lo usa `handlers/chat.ts:~2087`. Al vencer devuelve `Chat failed: …` (`chat.ts:~2411-2425`).
- **Ejecutor de tareas** (Claude, Codex exec, OpenCode):
  - `startRunTimers` (`src/run/executors/run-timers.ts`) tiene inactividad de 20 min con `touch()` y un máximo total
    de 2 h.
  - `external.ts:~93`, `codex.ts:~71/261`, `opencode.ts:~197`: `touch()` se llama por cada chunk de stdout.
  - `external.timeoutMs` de la config del proyecto (`harness.ts:~523/547`) y `timeoutMs` de CLI propios
    (`cli-registry.ts:~260`, 60 s–24 h).
- **Codex app-server** (`src/run/executors/codex-app-server.ts`):
  - Chat: timeout total sin reinicio por actividad (`~1003-1024`).
  - Tarea: timeout total `input.timeoutMs` (`~1108`).
  - Las notificaciones entran por `notification()` (`~390`, `~536-607`).
  - Los 15 s de inicialización de requests (`~304`) **no se tocan**: son del protocolo, no del trabajo del agente.
- **CLI genérico**: `generic-cli.ts:~27/38` tiene un tope total sin reinicio por stdout.
- **Juez QA**: sin timeout propio. No se toca.
- **Reconcile de tareas huérfanas** (`handlers/task-run-reconcile.ts`): detecta runners muertos. No se toca.

## Qué cambiar

1. **Un vigilante común** para todos los caminos de arriba. Puede ser `run-timers.ts` reescrito o un módulo nuevo en
   `src/run/executors/`.
   - `touch()` en cada evento del agente: chunk de stdout o notificación del app-server.
   - `commandStarted(id)` / `commandEnded(id)`: con un comando abierto el reloj se detiene.
   - `onIdleWarning` a los 90 s; `onIdleTimeout` a los 5 min; **sin máximo total**.
   - Umbrales por defecto 90 000 / 300 000 ms. Solo para tests, se pueden cambiar por env (`ORCHESTOS_IDLE_WARN_MS`,
     `ORCHESTOS_IDLE_RECOVER_MS`) o inyectados.
2. **Quitar los topes totales**:
   - el del chat (`chatTurnTimeoutMs` y su env desaparecen);
   - el máximo de 2 h de `startRunTimers`;
   - los totales del app-server (chat y tarea);
   - el del CLI genérico.
   `external.timeoutMs` y `timeoutMs` de CLI propios dejan de leerse. La config que los traiga se acepta sin error y
   se ignora; quitar los campos de los defaults y de la UI de Settings si aparecen ahí. Revisar
   `orchestos.config.yaml` del repo (`external.timeoutMs`) y los tests que los usan.
3. **Comando abierto**: marcar inicio y fin de cada comando con los eventos que ya existen.
   - Codex: `item/started` / `item/completed` de `commandExecution`.
   - Claude: `tool_use` de Bash hasta su `tool_result`.
   - OpenCode / CLI genérico: si no hay señal de comando, solo `touch()`.
   - Leer el parser de cada uno; no inventar eventos.
4. **Recuperación a los 5 min**:
   - Terminar el árbol de procesos con `terminateTree`, que ya existe.
   - Reintentar una vez en la **misma sesión**: `--resume` o `thread/resume`, según lo que ya use cada executor.
     Prompt: `Continúa donde quedaste.`
   - Un segundo cuelgue termina el turno o la tarea como detenido con motivo visible:
     `No agent activity for 5 min (2 attempts)`. En tareas va en el `retry_reason`/error de siempre; en chat,
     en el aviso existente de fallo.
   - Si el executor no puede reanudar sesión (CLI genérico), se detiene directamente con el motivo.
5. **UI** (`src/dashboard/app/**`):
   - Durante un turno de chat o una tarea, a los 90 s sin eventos aparece una línea de estado `No activity · 1:30`
     que avanza. Mientras hay un comando abierto, la línea es `Command running`.
   - La línea va donde hoy se ve el estado del turno (buscar el indicador de "working"/spinner del hilo y la tarjeta
     de tarea) y copia su estilo: misma tipografía y color muted, sin tarjeta nueva ni texto explicativo.
   - Llega por el mismo canal de eventos/steps que ya usa el hilo. Un tipo de evento nuevo es válido si hace falta.

## No tocar

- La inicialización de requests del app-server (15 s).
- QA y reconcile de huérfanos.
- `PLAN.md`, `NEXT.md` y los commits.
- Ningún `mock.module` nuevo. Para tests de tiempo, inyectar reloj o umbrales.

## Verificación

- Unit tests del vigilante con reloj inyectable:
  - aviso a 90 s;
  - recuperación a 5 min;
  - un comando abierto pausa el reloj;
  - `touch` reinicia;
  - sin máximo total: 3 h de actividad no corta.
- Por executor (Claude, Codex exec, app-server chat y tarea, OpenCode):
  - un proceso falso que deja de emitir provoca un reintento con "Continúa donde quedaste." en la misma sesión;
  - el segundo cuelgue termina detenido con el motivo.
- Test de que un turno de chat de 3 min con actividad continua no se corta. Hoy falla con el tope de 120 s.
- Cada test nuevo tiene que fallar contra el código actual.
- `bunx tsc --noEmit`, `bun run typecheck`, `bun run test:coverage` y `bunx biome check <archivos>`.
- Gate en vivo de UI con `ORCHESTOS_IDLE_WARN_MS=3000` y un CLI falso que se queda callado: captura de
  `No activity` en el hilo, guardada como `.json` o `.log` en `docs/done/evidence/NORTE.2.6/`.
