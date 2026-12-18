# USO.93 — El usuario ve quién trabaja y el orquestador siempre vuelve con respuesta

Carlos 12-17: "en orquestos solo termina la conversación y el agente NO regresa con respuesta clara". Los colores de
rol existen para ver quién actúa, no para decorar.

## Hoy (verificado 12-17, `delegate leer` + Prueba5)

- Lanzar tarea: `src/dashboard/handlers/chat.ts:1679-1692` pide la corrida y pega `▶ Run requested…` a la respuesta; el turno
  del orquestador termina ahí y nadie lo vuelve a invocar cuando la tarea acaba.
- Fin, pausa o fallo: el harness escribe texto mecánico (`src/run/harness.ts:1621`, texto en `src/prompts/run/harness.md`; "QA no pudo revisar", `:1704` "Opinión del
  juez", `:1712` paused). Prueba5: 16 min pausada sin que el chat lo dijera.
- En vivo: el ejecutor deja pasos estructurados (`insertRunStep`; `src/dashboard/handlers/tasks.ts:776`), solo visibles dentro de
  `TaskCard`. `OrchestDevWorkspace` no usa `roleColors` (solo Settings y `PhaseRow`).
- Un criterio que el verificador no puede correr (ruta fuera del proyecto) gasta los 3 intentos del ejecutor.

## Cambio

1. **El orquestador vuelve siempre.** Al terminar, pausarse o fallar una tarea lanzada desde un chat, OrchestOS abre
   un turno nuevo del orquestador en ese chat con el resultado (veredicto, criterios, motivo). El orquestador lo
   explica en lenguaje llano y sigue solo (corrige el criterio, relanza, pasa a la siguiente tarea) o pregunta lo
   único que no puede decidir. Las líneas mecánicas (`Run requested`, `✗ paused`, `QA no pudo…`) dejan de ser
   mensajes del chat: quedan en el detalle de la tarea.
2. **Cada agente, su color, en vivo y en el chat.** Mientras corre la tarea, el chat muestra un bloque por agente que
   actúa, con el color de su rol y "Modelo · rol" (Codex · ejecutor, Opus · juez), con sus pasos en vivo (los run
   steps que ya existen) y el tiempo. El texto del orquestador lleva también su color. Sin tarjeta aparte.
3. **Un fallo del verificador no se cobra al ejecutor** (INS-2026-042): comando rechazado, binario ausente o juez
   caído → no consume intento; va directo al punto 1 como "no pude verificar: <motivo>".
4. **Menos decisiones del usuario:** lo que el juez aprueba entra solo al proyecto si además pasan los gates, la base
   sigue vigente y no hay conflictos ni cambios ajenos tocados (commit propio, reversible desde History). Si falta
   una condición, queda "Apply" con el motivo en una línea. Publicar (push) sigue pidiendo permiso.

## Guardas del punto 1 (segunda opinión de Astra, 12-17)

- Evento persistido por transición (done / paused / failed) con `chatId`, `taskId`, `runId`; se deduplica por corrida
  y transición, y se entrega aunque el dashboard se haya reiniciado.
- Un turno activo por chat: si el orquestador está respondiendo, el evento espera en cola; no lo interrumpe.
- El resultado de una corrida vieja no relanza una tarea ya reemplazada o cancelada.
- Tope de recuperaciones automáticas por causa y presupuesto por cadena; al agotarse, pausa con motivo en el chat.
- El orquestador puede reparar un comando de verificación; cambiar lo que se pide (el criterio de aceptación) exige
  conservar la intención del usuario.

## Orden

2 (colores y actividad en vivo) → 1 (el orquestador vuelve, con guardas) → 3 (fallo del verificador no se cobra) → 4.
Cada punto se cierra con gate y captura antes del siguiente.

## Fuera

Recall del verificador (VER.5), escenarios ocultos (VER.4), Windows.

## Verificación

Prueba6 en vivo con Carlos (carpeta vacía, "copia con identidad propia"): sin escribir nada más, el chat muestra
cada agente con su color mientras trabaja y el orquestador vuelve solo con el resultado de cada tarea. Gate Playwright
que lanza una tarea con fixture, la hace pausar por un criterio irrealizable y exige: bloque coloreado del ejecutor
visible durante la corrida, intento no cobrado y un turno del orquestador posterior en el mismo chat. Casos: evento
duplicado, reinicio del dashboard a mitad de la corrida, chat ocupado, tarea cancelada y conflicto al integrar.
