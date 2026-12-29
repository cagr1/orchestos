# IDEAS.md — OrchestOS

Backlog sin agendar; entra a `PLAN.md` con GO de Carlos. Filtrado el 2026-12-15 contra el rumbo (igualar a Claude
Code, harness liviano). Detalle de cada una (`#N`): `docs/done/ideas-2026-07.md`.

## Próximas

- **Notas de versión profesionales** — cada versión (hoy `0.12.0`, tag `v0.12`) con su "Qué hay de nuevo": mejoras y
  correcciones en lenguaje de usuario, agrupadas (Nuevo / Mejorado / Corregido), sin IDs internos ni jerga. Fuente
  mecánica: commits `feat`/`fix` desde el tag anterior + cierres de `docs/done/`; se muestran en el dashboard tras
  "Update" y en `CHANGELOG.md`. Sirve igual para la futura versión de escritorio (Carlos, 2026-12-18).

- **Comparar harnesses: OrchestOS vs Claude Code vs Codex directo** — misma tarea en tres copias del proyecto (mismo
  commit, pedido, modelo y esfuerzo); medir tokens por tipo (entrada, cache read, salida) en dólares equivalentes,
  rondas hasta un resultado aceptable, tiempo y calidad; 2–3 corridas por harness. Usage ya lee los transcripts de
  Claude y Codex por carpeta (`src/usage/cli-transcripts-reader.ts`), también los de sesiones directas (sin probar en
  vivo). Objetivo: saber con cifras cuánto sube el nivel el sistema (Carlos, 2026-12-16).

- **Pestañas de Terminal y Archivos en el panel derecho** — como Claude Desktop: un (+) abre otra instancia, cada una
  con su estado, más Changes con +/− y atajos. Las del Browser ya están en `PLAN.md` (USO.113); iOS Simulator queda
  para cuando el producto madure (Carlos, 2026-12-16).

- **Compartir el resultado verificado por link** — un link que abre la web de la tarea con sus capturas y cada
  criterio con su evidencia, para mandarlo a un cliente. Frente a Raycast Agents (PR, CI, equipos, nube) es lo único
  que sirve al usuario que no programa, y cada link muestra el producto. Hoy no existe: sin PR, sin link, solo local
  (`src/run/sandbox-policy.ts:7`) (Carlos, 2026-12-17).

- **Más roles para el trabajo diario** — con el tiempo, sumar roles a los cinco de hoy (orquestador, ejecutor,
  ejecutor de criterio, revisor, auxiliar), cada uno con su color de USO.80, para ver qué agente actúa según su rol
  (Carlos, 2026-12-16).
- **El agente pregunta a mitad de turno** — si le falta una decisión, pregunta en el hilo con opciones y sigue el mismo
  intento con la respuesta; también para cerrar lo abierto antes de ejecutar (planificación por preguntas). Claude
  Code lo tiene; OrchestOS no. (#7, #76)
- **Dictado: texto en vivo mientras se habla** — como Claude Code y Orca; medir antes si baja la precisión en español.
- **App de escritorio: el dictado viene instalado** (Carlos, 12-23) — al empaquetar (Electron o Tauri), `whisper-cli` y
  `ggml-small-q5_1.bin` (190 MB) van dentro del instalador; el micrófono funciona al abrir, sin "Setup" ni Homebrew. En
  macOS hace falta además el permiso de micrófono de la app. El botón Install queda solo para la versión web actual.
- **Lenguaje visual del proyecto** — un `DESIGN.md` (tipografía, espaciado, estados) que el agente usa al crear una web
  desde cero y que el juez visual compara. Impeccable ya está destilada en `skills/frontend-design.yaml`; falta el
  `DESIGN.md` por proyecto (referencias: awesome-design-md, official-design-md). (#52)
- **Servidores huérfanos** — tras un cierre brusco, reconocer al arrancar los servidores que OrchestOS levantó y ofrecer
  cerrarlos por proyecto. Tomar al cerrar USO.105.1. (#74)

- **Comparación visual contra la referencia** — al clonar o imitar un sitio, diff de capturas original vs resultado,
  como AI Website Cloner Template. Ataca la brecha exosat. (`docs/done/specs/vault-cruce-2026-12-15.md`)
- **Renombrar a OrquestOS** (Carlos, 12-17) — el repo sigue como OrchestOS; alcance del cambio por definir.

- **Tras Update, volver donde estabas** — la app se recarga y cae en Chat aunque estuvieras en Dev con un proyecto abierto (visto en vivo
  12-23).

## A futuro

- **Jev (TypeSafe) para reconocer quejas** — clasificador barato que solo decide; serviría para guardar como fallo un mensaje del usuario que se queja. Probar
  con unos 50 ejemplos buenos y 50 malos marcados por Carlos; es un servicio externo y recibiría texto de sus proyectos. (Carlos, 12-27)
- **Cliente MCP** — OrchestOS usa herramientas externas (GitHub, Vercel, logs) por MCP, elegidas por proyecto y
  cargadas solo cuando la tarea las pide; límites y revisión de seguridad antes de implementar. (#10)
- **Dashboard desde el móvil u otra máquina** — emparejar por token para seguir y aprobar trabajo fuera del escritorio.
  (#73)
- **Recuperación por símbolos** — leer funciones, no archivos enteros, para gastar menos contexto; solo si la medición
  de tokens lo justifica. (#64)
- **Conectores de Codex en el chat de solo lectura** — verificar si pueden escribir afuera desde ese modo; si sí,
  desactivarlos ahí. (#78)
- **Arranque lento en worktrees** — `bun run next` tarda unos 14 s en un worktree (12-28), ya antes de CUPO.1.6; sin diagnosticar.

- **Ollama URL sin efecto** (2026-12-29): Settings guarda `OLLAMA_HOST`, pero `llm/clients.ts`, `handlers/setup.ts` y `handlers/tasks.ts` consultan siempre `localhost:11434`. Usar el valor o quitar el campo.
