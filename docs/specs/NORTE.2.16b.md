# NORTE.2.16b — La tarea y el revisor reciben el pedido literal del usuario

Criterio: decide qué manda cuando el pedido literal y el reescrito difieren, y pasa datos del usuario entre agentes.

Empieza cuando NORTE.2.16 esté integrado: toca los mismos archivos.

## Causa verificada (12-21, turno `b41519b8…`)
`create_task` guarda solo `description`, redactada por el orquestador (`src/dashboard/handlers/chat.ts:~1566`,
`src/tasks/schema.ts:153`). Ni el ejecutor (`src/run/prompt.ts:51`) ni el revisor (`src/run/qa.ts:218`) reciben el mensaje,
la captura ni las referencias. "Que no se quede estática" llegó como "dibujar el trazo según el progreso": se cumplió lo
escrito, el revisor lo juzgó contra eso y el usuario vio la línea quieta.

## Cambio
1. Campo opcional `user_request` en `Task`: `{ text, images? }`. Lo pone el servidor con el mensaje real del turno, incluido
   `## Design feedback`; el modelo no lo escribe ni lo resume. Todas las tareas del turno llevan el mismo. En un turno
   automático (`chat-followups`) se usa el último mensaje escrito por el usuario en esa sesión.
2. Las capturas del turno viven en una carpeta temporal que se borra (`src/chat/attachment-files.ts:28`): copiarlas a una
   carpeta de la tarea bajo `.orchestos/`, ignorada por git, legible por ejecutor y revisor, y borrada con la tarea.
3. Ejecutor y revisor lo reciben en un bloque propio: "Pedido del usuario, con sus palabras". `description` dice qué parte
   toca a esta tarea; si contradice el pedido, manda el pedido. El revisor no rechaza por las partes de otras tareas, ni
   por detalles que no están en el pedido ni en los criterios: esos los anota sin rechazar.
4. Textos en `src/prompts/`. En `dev-orchestrator.md` y el prompt web de la tarea: si el pedido cita un sitio de
   referencia, ábrelo con `preview_navigate` y recórrelo con `preview_scroll` antes de editar, y compara el resultado
   propio con las mismas herramientas. `preview_scroll` funciona en sitios públicos; `preview_evaluate` sigue solo local.

## No tocar
Orden serial, permisos, sandbox, formato del veredicto, `PLAN.md`, `NEXT.md`. Tareas viejas sin el campo: igual que hoy.
Sin commits. No usar el puerto 4242.

## Verificación
Rojo antes, verde después: el prompt del ejecutor y el del revisor contienen el texto literal y la ruta de la captura; dos
tareas del mismo turno lo comparten; turno automático; tarea sin el campo no cambia; la captura sobrevive al turno y se
borra con la tarea; ida y vuelta por `tasks.yaml` con texto multilínea. `bunx tsc --noEmit`, Biome, `bun test ./src/tasks
./src/run ./src/chat ./src/dashboard`.

## Prueba en vivo de 2.16 + 2.16b
Sobre una copia de `prueba6b`, desde el dashboard y sin añadir pistas, el mensaje de Carlos del 12-21: "justo donde se hace
la escena de cómo se hace el bolón la franja que viene bajando debería seguir bajando… que se vea como un scroll
storytelling… beevrac.fr". Pasa si, dentro de la escena fija, la línea se desplaza hacia arriba mientras se dibuja, en
1280 y 390, sin intervención. Se anota el tiempo hasta el cambio visible; meta: menos de 2 min.
Medido en beevrac: trazo de 2.975 px de alto en una pantalla de 800; sube con el scroll (−8 → −1200) mientras se dibuja
(2059 → 0). El nuestro mide lo mismo que la pantalla y no se desplaza.
