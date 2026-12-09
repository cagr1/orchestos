# VER.1.2 — El ejecutor tiene el navegador y `verify_web` mientras trabaja

Rol: `criterio`. Escrito con `/effort xhigh` (2026-12-07). Requiere VER.1.1 cerrado (`verifyWeb` en
`src/verify/web.ts`). Rumbo: `docs/specs/VER-rumbo.md` §2 patrón 2 (Spotify: verificadores como MCP; OpenAI: el
agente ve el DOM y captura).

## Por qué

Las herramientas `preview_*` existen (`src/mcp/preview.ts:8-13`) y solo se ofrecen al chat
(`src/dashboard/handlers/chat.ts:1740-1776`). Ningún ejecutor de tarea recibe herramientas MCP de navegador:
Claude solo recibe `approve_action` en modo con aprobaciones (`src/run/executors/external.ts:294-318`); Codex
(`buildCodexArgs`, `src/run/executors/codex.ts:146`, llamado en `:773`; `taskTurn`, `codex.ts:751`) y OpenCode
(`opencode.ts:75-79`), ninguna. En la corrida 4 el ejecutor se armó su propio Playwright.

## Qué cambiar

1. **Herramienta `verify_web`** en `src/mcp/server.ts`: sin argumentos; corre
   `verifyWeb({ root: options.root, outDir: join(options.previewDir, 'verify', <ISO sin ':'>), build: true })` y
   devuelve `text` como contenido `text` (`isError` si `exitCode` 1) más la primera captura de 390 y la primera de
   1280 como contenido `image` (mismo formato que `preview_screenshot`, `preview.ts:232-250`, imagen en `:247`). Se lista y se acepta
   solo si está en `options.tools` y hay `previewDir`, igual que las `preview_*` (`server.ts:339-352`). Descripción:
   "Build, serve and open this web project at 390 and 1280 px; scrolls the whole page and reports broken images,
   console errors, broken links and horizontal overflow. Call it before finishing a web task."
2. **Oferta para la tarea**: `taskMcpOffer(task, effectiveRoot)` en `src/mcp/adapters.ts` → herramientas
   `[...PREVIEW_TOOLS, 'verify_web']`, `root: effectiveRoot`,
   `previewDir: join(orchestosDir(), 'verify', 'agent', <task.id con [^\w.-] → _>)`. Solo si
   `detectWeb(effectiveRoot).kind !== 'none'`; si no, sin oferta (una tarea que no es web no carga herramientas).
3. **Claude** (`buildClaudeArgs`, `external.ts:259-323`): un único servidor `orchestos`.
   - Con aprobaciones (`approvals.mode !== 'full'`): el servidor actual (`external.ts:294-318`) pasa
     `--tools approve_action,<PREVIEW_TOOLS>,verify_web` y `--preview-dir <dir>`.
   - Sin aprobaciones: `claudeMcpArgs(offer)` (`adapters.ts:104-112`).
   - En ambos casos los nombres `mcp__orchestos__<tool>` se suman al valor existente de `--allowedTools`
     (`external.ts:277-278`), sin segundo flag. `buildClaudeArgs` recibe la oferta como parámetro nuevo opcional;
     la llamada de la tarea (`external.ts:845`) la construye con `taskMcpOffer`. Con `--resume` también va
     (comentario sobre `claudeMcpArgs`, `adapters.ts:103`).
4. **Codex**: `taskTurn` (`codex.ts:751` → `codex-app-server.ts:1063`) pasa
   `codexMcpThreadConfig(offer)` (`adapters.ts:115-123`) en la config del hilo; `buildCodexArgs` suma
   `codexExecMcpArgs(offer)` (`adapters.ts:125-136`) cuando hay oferta.
5. **OpenCode**: fuera de este ítem (no tiene adaptador MCP); su tarea queda cubierta por el check de VER.1.1.
6. **Prompt del ejecutor** (`src/run/prompt.ts`, junto al bloque de criterios de la línea 47): si hay oferta, una
   línea: "This is a web project: call `verify_web` before you finish and fix every ERROR it reports; OrchestOS runs
   the same check after you."

## Qué no tocar

La oferta del chat (`chat.ts:1740-1776`), `approve_action`, `PreviewSession` salvo lo que pida `verify_web`, el
check de VER.1.1, `src/run/qa.ts`.

## Tests

- `src/mcp/server.test.ts`: `verify_web` aparece en `tools/list` solo con `previewDir` y en `--tools`; su
  `tools/call` devuelve el texto de un `verifyWeb` inyectado y `isError` con exit 1.
- `src/mcp/adapters.test.ts`: `taskMcpOffer` vacío sin web; con `index.html` trae las 5 herramientas y el
  `previewDir` saneado.
- `external` (test de `buildClaudeArgs`): con y sin aprobaciones hay un solo `--mcp-config`, un solo
  `--allowedTools` y contiene `mcp__orchestos__verify_web`; sin oferta, los args no cambian.
- `codex`: `buildCodexArgs` con oferta lleva los `-c mcp_servers.orchestos.*`; `taskTurn` pasa `mcp_servers`.
- Cada test nuevo se ve fallar contra el código actual.

## Verificación (la corre el cerebro)

- `bun run typecheck`; tests tocados; `bun run test:coverage` 0 fail.
- En vivo: una tarea web real desde el dashboard (o `bun run norte`): el transcript del ejecutor muestra llamadas a
  `mcp__orchestos__verify_web`; el run termina sin que el agente instale Playwright por su cuenta. Log en
  `docs/done/evidence/VER.1.2-live.log`.

## Nota de VER.1.1 (cerrado `7edd08e1`)

`detectWeb` ya exige señal web (index.html en raíz/`public`/`src`, salida en `dist|build|out`, o dependencia web):
la oferta del punto 2 lo hereda sin cambios. `verifyWeb` recorre la página entera aunque capture solo 12 pantallas.
