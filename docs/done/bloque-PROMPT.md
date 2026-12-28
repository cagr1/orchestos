# Cerrados de PROMPT

Movidos desde `PLAN.md` el 2026-12-15.

- [x] **PROMPT.1 — Textos del agente fuera del código y capacidades de una sola fuente.** (Carlos, 12-15: "no debe
  haber texto escrito en el código"; punto de partida para mejorar al 100 %) Análisis Codex:
  `docs/done/specs/prompts-en-codigo-2026-12-15.md` — 18 sitios de `src/` arman texto para LLM con ternarios y
  concatenación; 5 grupos de instrucciones duplicadas; afirmaciones de capacidad decididas en otro archivo (la de red de
  `chat-context.ts` causó USO.102; `create_task` "requiere aprobación" contradice el camino automático, `mcp/server.ts`).
  480 textos de UI literales en 49 archivos (otro ítem). Plan, espera GO: (1) política efectiva por motor/modo/transporte
  (shell, red, web, herramientas, raíces) que usan a la vez lanzadores y prompt; (2) textos en `prompts/` versionados
  con variables tipadas y fragmentos compartidos; (3) test de contrato: prompt y lanzamiento del mismo turno coinciden;
  (4) migrar por riesgo: chat → descripciones MCP/API → contratos de tarea y reintentos → juez, generación, resúmenes.
  - [x] **PROMPT.1a — Política de turno única y prompt de chat desde plantillas.** GO de Carlos (12-15).
    `resolveTurnPolicy` (`src/agent-policy/turn-policy.ts`) decide shell, red, web, edición, herramientas de Claude y
    sandbox de Codex; la leen `buildClaudeChatArgs`, `codex-app-server`, `codex.ts`, `chat.ts` y el prompt. El texto
    vive en 41 plantillas `src/prompts/chat/*.md` (import `type: 'text'`, entra al binario) con `render` que falla si
    falta una variable. Test de contrato por agente × superficie × modo (`turn-policy.test.ts`), probado en rojo
    rompiendo la frase de red; 4 prompts idénticos byte a byte antes/después (`chat-prompt-equivalence.test.ts`).
    `/cut` tiene red (git push): el contrato lo comprueba por operaciones, no por frase. Ejecutado por Codex (criterio);
    verificado por Opus: typecheck, lint, 441 tests de la suite del spec, 1278/1279 de `test:changed` (el rojo es
    USO.103, intermitente y ajeno).
  - [x] **PROMPT.1b — Descripciones MCP/API desde plantillas y política.** Descripciones, acuses y errores para el
    modelo en `src/prompts/tools/*.md` y fragmentos compartidos en `src/prompts/shared/`. `TurnPolicy.taskApproval`
    sale de `taskApprovalFor(permissionMode)`, la misma función con la que `chat.ts` retiene la tarea en Manual:
    `create_task` dice "The user approves the task before it runs." solo en Manual y "Created tasks start
    automatically." en los demás. Equivalencia: 3 listas de herramientas byte a byte, solo cambia `create_task`
    (`src/mcp/tool-description-equivalence.test.ts`). Ejecutado por Codex (criterio); verificado por Opus: typecheck,
    lint, 444 tests de la suite del spec y 1384 de `test:changed` en verde.
  - [x] **PROMPT.1c — Contratos de tarea y reintentos.** `resolveTaskPolicy` da a cada ejecutor sus flags
    (Claude `--allowedTools` `external.ts:60,295`; sandbox y red de Codex `codex.ts:76`; OpenCode `opencode.ts:48`;
    genérico `generic-cli.ts:18`) y elige las frases de shell/git del prompt de tarea. Texto en `src/prompts/task/*.md`
    (44) con fragmentos compartidos: contrato `<<<FILE:…>>>`, guía de skill, alcance, rutas protegidas, salidas; agente
    API (herramientas, errores, resultados) en `src/prompts/agent-text.ts`. Equivalencia: 10 snapshots byte a byte
    (Claude, Codex, OpenCode, agente API con y sin checks, reintento con truncado) fijados con `master` antes de migrar
    (`src/run/task-prompt-equivalence.test.ts`). Contrato en rojo: frase git → 7 fallos; sandbox Codex → 1. Supuesto: el
    prompt dice shell propio también para OpenCode/genérico (ya lo decía); revisar en un ítem si no es cierto.
    Ejecutado por Sonnet (subagente, pedido de Carlos: Codex sin cupo); verificado por Opus: typecheck, lint, 1711/1712
    de `test:changed` (el rojo es USO.103: 1 de 4 aislado, igual que antes del cambio).
  - [x] **PROMPT.1d — Juez, ejecución, generación y resúmenes.** Parte i (`src/prompts/run/`, ~85 plantillas en 21
    archivos: QA, juez de memoria, harness, graph-runner, checks, contract, verify web, diagnose, roadmap, tool-call)
    y parte ii (`src/prompts/gen/`, 56: `/cut`, context-delta, dev-processes, project/setup/skills, curador,
    AGENTS.md, patrones, scaffold y targets de skills, borrador de spec). Equivalencia byte a byte:
    `src/run/run-prompt-equivalence.test.ts` (13) y `src/prompts/gen-prompt-equivalence.test.ts` (35 snapshots), ambos
    probados en rojo. Quedan en código solo mensajes para el usuario y marcadores de datos. Ejecutado por 2 subagentes
    Sonnet en paralelo; verificado por Opus: typecheck, lint, 1749 tests de `test:changed` en verde.
