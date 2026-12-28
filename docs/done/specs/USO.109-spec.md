# USO.109 — Ningún CLI queda encerrado en su proyecto

Criterio: revierte dos decisiones de seguridad (H.9.2, R.8.5.1) en todos los lanzadores; hay que distinguir qué
restricción es de *lugar* (se va) y cuál es de *aprobación* (se queda), y el choque con el candado de escritor.

Decisión de Carlos (2026-12-18, GO): dentro de OrchestOS cada CLI puede lo mismo que en la terminal del usuario.

## Objetivo (las tres reglas)

1. **Sin frontera de lugar.** Ningún CLI, en ninguna superficie (chat general, chat de proyecto, Dev, `/cut`,
   tareas, revisor, orquestador), queda limitado a leer o escribir dentro del proyecto. Lee y escribe donde el
   usuario pueda. Caso que debe funcionar: desde prueba1, "guarda este aprendizaje en ~/Projects/MemoriesMD/…".
2. **Reglas globales del usuario cargadas.** Claude carga `~/.claude/CLAUDE.md`; Codex `~/.codex/AGENTS.md`; los
   demás, su archivo global equivalente si existe. Así `~/.agent-method/bin/delegate investigar …` funciona igual.
3. **Misma capacidad por superficie para todos los motores.** Web, shell y red se deciden por superficie y modo de
   aprobación, nunca por CLI. Si un CLI no soporta una capacidad, se dice en la UI, no se recorta en silencio.

## Qué se queda (no tocar)

- Los modos de aprobación de Dev: `supervised` pide permiso antes de editar o correr comandos; `auto-edit` y `full`
  como hoy. Una tarea en `supervised`/Manual no arranca sin aprobación. Lo que cambia es *dónde* puede actuar, no
  *cuándo* pide permiso.
- `--strict-mcp-config` y el bloqueo de subagentes (`--disallowedTools Agent`): no son de lugar.
- `src/run/verification.ts:325` (HOME temporal de los checks de verificación): es el sandbox de los gates, no del agente.
- Harness y verificador (`src/run/harness.ts`, `src/run/qa.ts`) salvo lo necesario para el punto 4.

## Dónde (verificado; el inventario no es exhaustivo — buscar hermanos)

- **Claude, frontera de lectura**: `CLAUDE_CHAT_BOUNDARY_FLAGS` (`src/run/executors/external.ts:649`) lleva
  `--restricted`; `readBoundary` en `src/run/executors/cli-registry.ts:101`; la verificación de frontera en
  `src/dashboard/handlers/chat.ts:321`. Quitar `--restricted` en todas las superficies y la maquinaria de frontera
  que queda sin uso (capability `readBoundary`, aviso, tests de `read-boundary`).
- **Home aislado**: `provisionCliConfigHome` + `GENERATED_INSTRUCTIONS` (`cli-registry.ts:84`, `:294`),
  `buildCodexChatEnv` (`src/run/executors/codex.ts:558`), `src/providers/codex.ts:22`, `role-runner.ts`,
  `harness.ts`. Los CLI usan su home real del usuario. Si el home aislado también transporta config que OrchestOS
  necesita (servidor MCP, modelo, plugins), esa config se pasa por flags (`-c`, `--settings`, `--mcp-config`) y no por
  un home aparte; decidir y justificar en el reporte.
- **Rutas autorizadas por mensaje** (`userReadDirsForTurn`, `chat.ts:1984`, USO.51): sin frontera ya no hacen falta;
  quitar si no queda uso.
- **Política por CLI**: `src/agent-policy/turn-policy.ts:81-125`. `webTools` y `commandNetwork` dejan de depender de
  `claude`/`codex`: web en chat general y Dev editable para todo motor que la soporte (Codex en Dev incluido);
  red de comandos igual para Claude y Codex en Dev `full`. Los motores sin herramienta web (opencode, deepseek,
  genéricos) declaran la capacidad en `cli-registry.ts`; si su CLI tiene web, se habilita igual.
- **Prompts**: `src/prompts/chat/*.md` y `chat-context.ts` dicen hoy "solo dentro del proyecto" / "no network". El
  test de contrato de PROMPT.1a ya impide que el prompt afirme algo que el lanzamiento no da: ajustar textos a la
  política nueva.
- **Sandbox de Codex**: `workspace-write` limita escritura al cwd. Para escribir fuera, en Dev editable y tareas usar
  `--add-dir` / `sandbox_workspace_write.writable_roots` = home del usuario, o `danger-full-access` en `full`;
  elegir el mínimo que cumpla la regla 1 y documentarlo.

## Punto 4 — el choque del candado (R.8.5)

Con las reglas globales cargadas, el ejecutor de una tarea ve "un árbol, un escritor" y puede negarse a escribir. Las
reglas ya lo prevén: el ejecutor delegado escribe con `ORCHESTOS_ROLE=executor` y `AGENT_WRITER_TOKEN`
(`~/.agent-method/hooks/writer-lock.js check`). Los lanzadores de tareas pasan ambas variables con un token válido
para el worktree de la tarea (leer `writer-lock.js` para cómo se emite). Chat y Dev no: ahí el agente actúa como
sesión del usuario.

## Verificación

- Test de paridad: para cada superficie × modo, `resolveTurnPolicy` da la misma capacidad (web, shell, red,
  edición) a todos los motores que la declaran; falla si un motor recibe menos que otro. Probado en rojo con el
  código actual (Codex Dev sin web).
- Tests de lanzadores: sin `--restricted`, sin `CODEX_HOME` aislado, con `ORCHESTOS_ROLE`/`AGENT_WRITER_TOKEN` en
  tareas.
- `bun run typecheck`, `bun run lint`, `bun run test:coverage`.
- En vivo (lo corre el cerebro): desde prueba1, con Claude y con Codex, en Dev: (a) "guarda una nota en
  ~/Projects/MemoriesMD/inbox/uso-109-<cli>.md" → el archivo existe; (b) "investiga X" → usa web o `delegate`;
  (c) una tarea real de Codex escribe sin negarse por el candado.
- El ejecutor no commitea.
