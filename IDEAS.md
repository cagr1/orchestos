# IDEAS.md — OrchestOS

Backlog sin agendar; entra a `PLAN.md` con GO o con una fricción real. Filtrado el 2026-12-15 contra el rumbo (igualar
a Claude Code, harness liviano): de 49 ideas quedan 3. El resto está en `docs/done/ideas-2026-07.md`.

- **El agente pregunta a mitad de turno** — si le falta una decisión, pregunta en el hilo con opciones y sigue el mismo
  intento con la respuesta, sin un proceso esperando; también para resolver lo abierto antes de ejecutar. Claude Code
  lo tiene (AskUserQuestion); OrchestOS no (sin `ask_user` en `src/`). (`ideas-2026-07.md` #7, #76)
- **Referencia visual del proyecto** — un `DESIGN.md` (tipografía, espaciado, estados) que el agente usa como criterio
  al crear una web desde cero y que el juez visual compara. Hoy no existe. (`ideas-2026-07.md` #52)
- **Servidores huérfanos** — tras un cierre abrupto, reconocer al arrancar los servidores que OrchestOS levantó y
  ofrecer cerrarlos por proyecto. Tomar al cerrar USO.105.1. (`ideas-2026-07.md` #74)
