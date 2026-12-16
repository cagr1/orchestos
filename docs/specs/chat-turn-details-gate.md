# Spec — gate chat-turn-details al día con NORTE.2.3 / USO.86

Archivo único: `scripts/ui-gate/flows/chat-turn-details.mjs`. No tocar `src/`.

Contexto verificado: desde `c2243d8b` (NORTE.2.3) una sesión Dev con Auto-edit (default) edita directo; `create_task`
solo ante pedido explícito de tarea (`src/prompts/chat/dev-response.md:1`). Desde `ab49ee96` (USO.86) la tarea queda
`held` solo con permisos Manual; Yolo (default) la lanza (`src/dashboard/handlers/chat.ts:1658`).

Cambio (desde la línea ~268, bloque `heldPrompt`):
1. El primer pedido ("Modifica README.md … gate UI.13.4c") se queda como edición directa: tras el turno, afirmar que
   README.md termina con la línea `gate UI.13.4c` (leer el archivo del proyecto temporal) y que `/api/tasks` del
   proyecto no tiene tareas nuevas. Pasos con condición real.
2. Para conservar Reject y Approve & Run: antes del pedido de tarea, poner el proyecto en permisos Manual (por la UI,
   como hace otro flujo: busca 'Manual' en `scripts/ui-gate/flows/*.mjs`, p. ej. chat-permissions o project-settings),
   y pedir explícitamente una tarea: "Crea una tarea para añadir al final de README.md la línea \"gate UI.13.4d\". La
   única ruta de salida es README.md." Luego el resto del flujo actual (held visible, Reject, segunda tarea, Approve & Run)
   sin cambios salvo el texto del prompt.

Verificación: `bun run ui:gate chat-turn-details` verde (requiere cupo de Codex). Entregar la salida cruda.
