# PROMPT.1c — Contratos de tarea y reintentos desde plantillas y política

Sigue a PROMPT.1a/1b (`src/agent-policy/turn-policy.ts`, `src/prompts/render.ts`, `src/prompts/{chat,tools,shared}`).
Inventario: `docs/reference/prompts-en-codigo-2026-12-15.md` § "Tareas, revisión y generación" y "Duplicados" 1–2.

## Qué cambiar

1. Mover a `src/prompts/task/*.md` el texto para el modelo de:
   `src/run/prompt.ts:26-72` (dos prompts one-shot), `src/cli.ts:628-655`, `src/run/executors/task-prompt.ts:3-23`,
   `src/run/executors/external.ts:214-222,904-926`, `src/run/executors/codex.ts:143-152,530,693-720`,
   `src/run/executors/opencode.ts:280,337-359`, `src/run/executors/generic-cli.ts:10-20`,
   `src/run/executors/agentic.ts:39-93,110-201,225-251` (descripciones de herramientas del agente API, guía y
   resultados), y los mensajes de reintento/fallo anterior que se reinyectan al modelo en esos archivos.
2. Duplicados → un fragmento compartido cada uno: contrato de salida `<<<FILE:…>>>` (`run/prompt.ts:28-37`,
   `cli.ts:628-641`, `skills/catalog.ts:209-215`); alcance de tarea, rutas protegidas, verificación y resumen final
   (`task-prompt.ts`, `agentic.ts:225-251`, `codex.ts:143-152`). Si difieren, conservar el de `task-prompt.ts`.
3. **Política de tarea** en `src/agent-policy/turn-policy.ts`: `resolveTaskPolicy({ engine })` con los mismos campos
   que aplica hoy cada ejecutor (shell, red de comandos, sandbox de Codex, herramientas de Claude, escritura). Los
   ejecutores (`external.ts`, `codex.ts`, `opencode.ts`, `generic-cli.ts`) toman sus flags de ahí; las frases de
   capacidad del prompt de tarea se eligen por esos campos, no por el nombre del motor. Reproducir **exactamente** los
   permisos actuales.
4. Test de contrato en `turn-policy.test.ts` por motor: lo que el prompt de tarea afirma (shell, red, escritura,
   verificación) ⇔ los args/sandbox reales. Probar en rojo rompiendo una frase.
5. Equivalencia: fijar byte a byte el prompt de tarea de 4 casos (Claude CLI, Codex CLI, OpenCode, agente API) y el
   de un reintento con fallo anterior, antes de migrar; tras migrar deben ser idénticos.

## Qué no tocar

- Juez/QA, generación, resúmenes, curación (PROMPT.1d). Chat y herramientas MCP (ya migrados). Texto de UI.
- Permisos efectivos, rutas protegidas, validación del contrato (`run/contract.ts`), harness.

## Cómo se verifica

`bun run typecheck`; `bun test src/run src/agent-policy src/prompts src/skills src/__tests__/external-engine.test.ts`;
`bun run lint`; `bunx biome check` de lo tocado. Informar los 5 prompts antes/después.
