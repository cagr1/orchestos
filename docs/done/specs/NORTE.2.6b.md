# NORTE.2.6b — Recuperación automática tras 5 min de inactividad

Después de NORTE.2.6 (2.6a). Hoy, a los 5 min sin actividad se detiene con motivo; este ítem agrega el reintento.
Contratos verificados (se conservan) y huecos cerrados por `delegate analizar` (Codex, 2026-12-15); la reanudación de
OpenCode server la verificó el cerebro en vivo (abajo). Se ejecuta en tres partes, cada una con su commit:
**2.6b.1** reglas comunes + Claude external + Codex exec; **2.6b.2** Codex app-server; **2.6b.3** OpenCode run y server.
CLI genérico: ya pausa al primer vencimiento (sin sesión que reanudar), no se toca. Executors API (`single-shot.ts`,
`agentic.ts`): fuera; no tienen vigilante de inactividad (2.6a no lo puso), sería ítem aparte.

**Recuperación a los 5 min**:
   - Terminar el árbol de procesos con `terminateTree`, que ya existe.
   - Reintentar una vez en la **misma sesión**: `--resume` o `thread/resume`, según lo que ya use cada executor.
     Prompt: `Continúa donde quedaste.`
   - Un segundo cuelgue termina el turno o la tarea como detenido con motivo visible:
     `No agent activity for 5 min (2 attempts)`. En tareas va en el `retry_reason`/error de siempre; en chat,
     en el aviso existente de fallo.
   - Si el executor no puede reanudar sesión (CLI genérico), se detiene directamente con el motivo.
   - **Codex app-server compartido** (chats del mismo proyecto comparten proceso, `codex.ts:~472`): la recuperación
     NO termina el árbol. Usa `turn/interrupt` del turno colgado (ya existe, `codex-app-server.ts:~861`) y luego un
     `turn/start` con `Continúa donde quedaste.` en el mismo `threadId`. Si `turn/interrupt` no responde en 2 s o el
     proceso entero dejó de emitir para todos los turnos, entonces sí se termina el app-server (falla los turnos
     activos con el motivo; se acepta). No se cambia a un app-server por sesión.
   - **Sin ID de sesión todavía** (cualquier executor: se colgó antes de emitirlo): no hay trabajo que perder; el
     único reintento arranca una corrida nueva con el prompt original (mismos args, sin reanudar). Un segundo
     cuelgue → detenido con el motivo de arriba. Regla común: un reintento como máximo por turno o tarea, se reanude
     o se reinicie.
   - **OpenCode** (contrato verificado por el cerebro, opencode v2.4.6, 2026-12-10): cada línea de
     `opencode run … --format json` trae `"sessionID":"ses_…"` en la raíz (`step_start`, `text`, `step_finish`).
     Guardar el primero visto. Reanudar = mismos args que la corrida original (`--standalone`, `--agent`/auto,
     `--model`) con el mensaje `Continúa donde quedaste.` y `--session <sessionID>`; probado: con `--standalone`
     la sesión reanudada recuerda el mensaje anterior. Si no se vio ningún `sessionID`, aplica la regla "Sin ID de sesión todavía".
     En los tests, un proceso falso que imprime esas líneas; no invocar el binario real.
   - **OpenCode server** (verificado por el cerebro, opencode v2.5.1, 2026-12-15): una sesión creada con
     `POST /api/session` sigue existiendo tras matar `serve` y levantar otro en el mismo `cwd` y
     `OPENCODE_SERVER_PASSWORD` (`GET /api/session/<id>` → 200, mismo `id`).

## Decisiones (huecos cerrados)

1. **OpenCode server.** Guardar `session.id` fuera del intento. Al vencer el reloj, cancelar las peticiones, esperar `terminateTree` y levantar `serve` con el mismo `cwd` y entorno de datos. Enviar `Continúa donde quedaste.` por `POST /api/session/<id>/prompt`, reutilizando el ID. Leer el historial antes de enviar y exigir un mensaje nuevo del asistente, completado y con la sesión inactiva. Sin ID, crear sesión y reenviar el prompt original. Si el servidor nuevo rechaza el ID, detener con ese motivo. El código ya usa ese POST y pagina el historial. Sobrevive al reinicio (verificado, ver arriba). `src/run/executors/opencode-server.ts:142,182,200,222,254,305,315` · `docs/done/specs/NORTE.2.6b.md:27`

2. **Codex app-server.** Al vencer el reloj, marcar el par `(threadId, turnId)` como interrumpido antes de enviar `turn/interrupt`. Su `turn/completed` confirma que terminó el intento anterior. Tras esa confirmación y el ACK del interrupt, lanzar `turn/start` con el mensaje de continuación en el mismo hilo y con un reloj nuevo. Resolver el turno lógico solo con el terminal del nuevo `turnId`. Descartar eventos del ID retirado incluso mientras se desconoce el nuevo. Obtener el ID de `turn/started` o de la respuesta RPC. Aplicarlo también a `taskTurn`, cuyo hilo es efímero y vive en un proceso propio. `src/run/executors/codex-app-server.ts:537,690,927,984,1014,1135,1175` · `src/run/executors/codex.ts:805`

3. **App-server mudo.** Usar una ventana móvil de 5 min por turno activo. Atribuir progreso por `threadId` y `turnId` (`params.turnId` o `params.turn.id`) y preservar la suspensión por comandos y aprobaciones. Eventos globales, sin ID atribuible o de turnos retirados quedan fuera del reloj. Si el interrupt vence sin ACK en 2 s, terminar el proceso. Con ACK y sin terminal al cabo de 2 s, terminarlo solo si todos los turnos activos agotaron su ventana y siguen sin progreso. Con otro turno activo o protegido, fallar solo el turno colgado. Al terminar el proceso, propagar el motivo de inactividad a todos los turnos activos y evitar el fallback a `exec`. `src/run/executors/agent-idle.ts:91,116` · `src/run/executors/codex-app-server.ts:312,537,743,936,1233` · `src/run/executors/codex.ts:720`

4. **Presupuesto.** Un reintento por inactividad y, por separado, un reemplazo de sesión expirada por turno o tarea. Mantener ambos contadores fuera de los intentos y de cualquier llamada recursiva. Si expira la sesión durante la recuperación, reconstruir el prompt original con la transcripción donde ya corresponda. Cancelar manualmente corta ambos caminos. El segundo silencio muestra `No agent activity for 5 min (2 attempts)`. `src/run/executors/chat-adapters.ts:211` · `src/run/executors/external.ts:888,938` · `src/run/executors/codex.ts:829,856` · `src/run/executors/codex-app-server.ts:857` · `docs/done/specs/NORTE.2.6b.md:14,23`

5. **Costos y texto.** Sumar una vez el uso confirmado de cada intento, incluida la caché y el uso previo a una pausa final. Marcar como parcial el total si falta uso de algún intento. En OpenCode server, deduplicar por ID de mensaje. Al reintentar, limpiar el texto en vivo y usar solo el texto del intento exitoso como respuesta final. Conservar los pasos y cambios del primero. `src/run/executors/external.ts:838` · `src/run/executors/codex.ts:340` · `src/run/executors/codex-app-server.ts:606` · `src/run/executors/opencode-server.ts:59,299` · `src/dashboard/chat-live.ts:39` · `src/run/harness.ts:838`

### Enganches y pruebas

| Ejecutor | Enganche y prueba propuesta |
|---|---|
| Claude external | Capturar el ID al leer el stream y reintentar con `--resume`. Ampliar los procesos falsos de tarea y chat para probar reanudación con ID, reinicio sin ID y segundo silencio. `src/run/executors/external.ts:355,483,661,781,910` · `src/__tests__/external-engine.test.ts:452` · `src/__tests__/claude-chat.test.ts:298` |
| Codex exec | Capturar `thread.started` aunque falte `turn.completed`. Reintentar en tarea y chat con `exec resume`. Ampliar el falso para comprobar ID, prompt y presupuesto. `src/run/executors/codex.ts:189,340,556,832` · `src/__tests__/codex-engine.test.ts:606,702` |
| Codex app-server | Enganchar en los relojes de `turn` y `taskTurn`. Ampliar `fakeProcess` para emitir el terminal viejo antes y después del nuevo arranque, y cubrir un hilo vecino activo y un proceso mudo para todos. `src/run/executors/codex-app-server.ts:962,1187` · `src/__tests__/codex-app-server.test.ts:26,2112` |
| OpenCode run / server | En `run`, capturar `sessionID` del NDJSON y usar `--session`. En server, probar dos procesos falsos y el mismo ID, con historial viejo insuficiente para finalizar. `src/run/executors/opencode.ts:196,294,359` · `docs/done/specs/NORTE.2.6b.md:27` · `src/__tests__/opencode-engine.test.ts:408` · `src/__tests__/opencode-task-approvals.test.ts:53,322,457` |
| CLI genérico | Pausar al primer vencimiento. El test con proceso falso y reloj manual ya cubre esa salida. `src/run/executors/generic-cli.ts:44,67` · `src/__tests__/generic-cli.test.ts:260` |

## Partes y verificación

- **Comunes (2.6b.1)**: presupuesto (decisión 4) y costos/texto (decisión 5) como helper compartido junto a
  `agent-idle.ts`, no copiado por executor. El motivo del segundo silencio, constante en `agent-idle.ts`.
- **No tocar**: `watchAgentIdle` (umbrales y suspensión por comandos/aprobaciones), el CLI genérico, los executors API,
  el fallback a `exec` salvo lo que dice la decisión 3.
- **Cada parte**: tests con proceso falso y reloj inyectado (`AgentIdleOptions.clock`, como USO.103), nunca plazos
  reales ni binarios reales: reanuda con ID, reinicia sin ID, segundo silencio → motivo `(2 attempts)`, cancelar
  manual no reintenta, costos sumados una vez. `bunx tsc --noEmit`, `bun run lint`, `bun run test:changed` en verde.
