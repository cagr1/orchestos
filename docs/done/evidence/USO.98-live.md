# USO.98 — en vivo (2026-12-13)

Dashboard real con el código del ítem (`PORT=4343 bun run src/dashboard/server.ts`, HOME real), proyecto OrchestOS
(`73903c93c6bd19e0`), sesión Claude nueva `8d5ee3c3-4b46-46f4-94a8-8b6d210aa024`, modelo `claude-haiku-5-5`, sin
herramientas. Pregunta: citar la línea "1." bajo "Batch in progress (NEXT.md)" de su contexto, o NONE si no está.

Respuesta (textual): «Bajo el encabezado "Batch in progress (NEXT.md)" solo hay la frase "Left by the last wrap-up.
Continue from it, in this order, unless the user asks for something else." Ninguna línea empieza por "1.". La lista
numerada que empieza con "1." aparece más abajo, bajo "## Orden", después de "## Rumbo".»

Lectura: el bloque y las secciones Rumbo/Orden de `NEXT.md` llegan al contexto real del chat; el modelo respondió
"NONE" por leer la pregunta al pie de la letra (la línea "1." está dentro de la subsección `## Orden`). `readAudit`
sin operaciones: no leyó archivos, lo sacó del contexto.
