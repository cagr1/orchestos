# IDEAS.md — OrchestOS

Backlog sin agendar; entra a `PLAN.md` con GO de Carlos. Filtrado el 2026-12-15 contra el rumbo (igualar a Claude
Code, harness liviano). Detalle de cada una (`#N`): `docs/done/ideas-2026-07.md`.

## Próximas

- **El agente pregunta a mitad de turno** — si le falta una decisión, pregunta en el hilo con opciones y sigue el mismo
  intento con la respuesta; también para cerrar lo abierto antes de ejecutar (planificación por preguntas). Claude
  Code lo tiene; OrchestOS no. (#7, #76)
- **Dictado en Chat y Dev** — micrófono en el composer, voz a texto. Hoy no existe. (#8)
- **Lenguaje visual del proyecto** — un `DESIGN.md` (tipografía, espaciado, estados) que el agente usa al crear una web
  desde cero y que el juez visual compara. El vault elige Impeccable (reglas deterministas + `DESIGN.md`) sobre
  `frontend-design`, que es la que trae OrchestOS (`MemoriesMD/outputs/2026-07-20-skill-diseno-mas-consistente.md`). (#52)
- **Servidores huérfanos** — tras un cierre brusco, reconocer al arrancar los servidores que OrchestOS levantó y ofrecer
  cerrarlos por proyecto. Tomar al cerrar USO.105.1. (#74)

## A futuro

- **Cliente MCP** — OrchestOS usa herramientas externas (GitHub, Vercel, logs) por MCP, elegidas por proyecto y
  cargadas solo cuando la tarea las pide; límites y revisión de seguridad antes de implementar. (#10)
- **Dashboard desde el móvil u otra máquina** — emparejar por token para seguir y aprobar trabajo fuera del escritorio.
  (#73)
- **Recuperación por símbolos** — leer funciones, no archivos enteros, para gastar menos contexto; solo si la medición
  de tokens lo justifica. (#64)
- **Conectores de Codex en el chat de solo lectura** — verificar si pueden escribir afuera desde ese modo; si sí,
  desactivarlos ahí. (#78)
