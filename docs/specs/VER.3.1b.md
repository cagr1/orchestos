# VER.3.1b — El navegador nunca falta y el criterio solo promete lo que se puede probar

Criterio: elegir cómo resolver el navegador (Chrome → Edge → Chromium de Playwright) y dónde validar criterios por
capacidad del proyecto, sin romper Preview ni verifyWeb; decide qué es error del sistema y qué es fallo de la tarea.

GO de Carlos 2026-12-16: "OrchestOS debe proveer o instalar todo lo necesario para funcionar con un solo clic".
Nace de VER.3.1 (ya en master: `src/run/criteria.ts`, `src/verify/web.ts`). No commitees.

## Raíz 1 — El navegador es parte del sistema
- Un módulo único (p. ej. `src/browser/launch.ts`) que lanza el navegador headless probando en orden:
  `chromium.launch({ channel: 'chrome' })` → `{ channel: 'msedge' }` → Chromium de Playwright (sin channel). Detrás de
  una sonda inyectable (nada de lanzar navegadores reales en tests). Devuelve también cuál usó.
- Lo usan los dos sitios que hoy lanzan Chromium por su cuenta: `src/mcp/preview.ts:71` y `src/verify/web.ts:489`.
  Hermanos: busca con rg cualquier otro `chromium.launch` fuera de tests y de `scripts/ui-gate`.
- Estado en `/api/health` (`src/dashboard/server.ts:824`): navegador disponible y cuál. Si no hay ninguno, el chequeo
  de salud en Settings (`OrchestSettingsView.tsx`, sección existente de salud) muestra el faltante con un botón
  "Install" que ejecuta la instalación de Chromium de Playwright (`bunx playwright install chromium` detrás de la
  sonda/runner existente de comandos del dashboard), con progreso y resultado; un clic, sin terminal.
- El mensaje de `src/prompts/tools/preview_navigate.md:15` ("Install Chromium with: …") deja de pedirle al agente que
  instale: dice que el navegador falta y que se instala desde Settings.

## Raíz 2 — Una tarea no promete una prueba que su proyecto no puede ejecutar
- Al crear la tarea (`create_task` en `src/mcp/server.ts` y `createTaskRecord` en `src/dashboard/handlers/tasks.ts`),
  validar cada criterio contra las capacidades del proyecto: `http`/`dom` solo si `detectWeb(root)` lo reconoce como
  web; si no, error claro al agente: "This project is not a web app: use `command`, `file` or `judgment` for
  <criterio>". Diseño genérico: una función `proofKinds(root)` (capa común) con el adaptador web hoy; móvil u otros
  entrarán como adaptadores nuevos. No implementar móvil.

## Fallo en ejecución = error del sistema, no de la tarea
- Si aun así el navegador no arranca al verificar, `verifyWeb` lo reporta como error de infraestructura distinguible
  (no `CRITERION n FAIL`). El harness no lo devuelve al agente como fallo de su trabajo ni llama al juez: el run queda
  en un estado/aviso de sistema con el motivo, reintentable. Reutiliza el canal de avisos/errores de sistema que ya
  exista (busca cómo se reportan hoy fallos de CLI/infra en `src/run/harness.ts`); no inventes uno nuevo.

## Tests (primero, rojos sin el cambio)
Orden de lanzamiento chrome→msedge→chromium con sonda; health reporta navegador ausente; `create_task` rechaza
`dom` en proyecto no web y lo acepta en web; navegador que no arranca → error de sistema, sin juez ni reintento del
agente.

## Verificación
`bunx tsc --noEmit && bunx tsc -p src/dashboard/app/tsconfig.json --noEmit`, `bunx biome check` de lo tocado, tests
tocados/nuevos, y al final `bun run test:coverage`. Texto visible nuevo: solo "Install" y el estado del navegador;
decláralo en el informe. Informe: archivos:línea, gates, Supuestos, no verificado.
