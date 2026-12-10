# NORTE.2.6b — Recuperación automática tras 5 min de inactividad

Después de NORTE.2.6 (2.6a). Hoy, a los 5 min sin actividad se detiene con motivo; este ítem agrega el reintento.
Contratos verificados (se conservan) y huecos abiertos de `delegate analizar` (2026-12-10) que hay que cerrar en este
spec antes de delegar: transporte OpenCode server (`opencode-server.ts:126/196`); `turn/completed` del turno
interrumpido no debe contar como éxito ni cerrar la recuperación (`codex-app-server.ts:647/851`); app-server mudo
para todos (ventana y atribución por `threadId`/`turnId`); presupuesto de reintentos aparte del reemplazo de
sesiones expiradas (`chat-adapters.ts:188`, `codex.ts:814`); costos y texto parcial entre intentos.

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
