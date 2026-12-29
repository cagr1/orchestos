# WIN.27 — Fixtures de Unix en las pruebas, en Windows

Meta: `bun test ./<archivo>` en verde en Windows para el mayor número de estos archivos, sin cambiar qué se comprueba en Mac/Linux.

Archivos (TODOS; trabaja uno por uno hasta el último, no pares antes): src/dashboard/handlers/providers.test.ts src/__tests__/aud22-processes.test.ts src/dashboard/dev-processes.test.ts src/__tests__/aud21-task-execution.test.ts src/run/executors/task-secret-paths.test.ts src/__tests__/codex-app-server.test.ts scripts/session-status.test.ts scripts/norte/seed.test.ts src/__tests__/opencode-task-approvals.test.ts tests/hooks/startup-guard.test.ts src/verify/web.test.ts src/run/dotnet.test.ts src/preview/local-url.test.ts src/mcp/server.test.ts src/dashboard/handlers/tasks-stop.test.ts src/dashboard/handlers/provider-update.test.ts src/dashboard/handlers/git-changes.test.ts src/dashboard/dev-restart.test.ts src/__tests__/turn-checkpoints.test.ts src/__tests__/sandbox-setup.test.ts src/__tests__/model-roles-config.test.ts src/__tests__/harness-worktree-resume.test.ts src/__tests__/harness-scenarios.test.ts src/__tests__/harness-evidence.test.ts scripts/writer-lock.test.ts scripts/norte/compare.test.ts scripts/nightly-ui-gates.test.ts src/dictation/engine.test.ts src/__tests__/codex-task-approvals.test.ts 

Causas y arreglo:
- Rutas esperadas con `/`: comparar con `join`/`basename`/`delimiter` de node:path, no con texto fijo.
- `new URL(x, import.meta.url).pathname`: usar `fileURLToPath`.
- CLIs falsos con `#!/bin/sh` o `#!/usr/bin/env`: en win32 escribir además un `<nombre>.cmd` que lance el mismo guion con bun o node;
  reutilizar el helper portable que ya exista (WIN.19) antes de crear otro.
- Lo que Windows no tiene (SIGTERM ignorable, modos 0600, enlaces sin privilegio, nombres con salto de línea, `*`, `:` o espacio final,
  `/bin/sh`): `test.skipIf(process.platform === 'win32')` solo en esa prueba, con el motivo en una línea.
- EBUSY al borrar temporales: cerrar lo abierto o usar `maxRetries`/`retryDelay`.

No tocar: código de producto (nada fuera de `*.test.ts` y helpers de prueba), umbrales, PLAN.md, ni tiempos límite globales.
Si una prueba falla por un fallo real de producto en Windows, no la saltes: déjala roja y repórtala.
Verificar: cada archivo tocado con `bun test ./<archivo>`, `bun run typecheck` y `bun run lint`. Reportar por archivo: arreglado, saltado (motivo) o rojo.
No hacer commit.

Ya hecho y sin commitear en este árbol: 8 archivos de la primera vuelta y `directCommand` en `src/run/process-tree.ts`. No los reviertas.
`createTestExecutable` (src/__tests__/helpers/test-executable.ts) sirve para todo CLI falso. `dictation/engine` y `codex-task-approvals`: arreglados, 4 y 14 en verde. Si otra prueba se cuelga, mirar primero estas dos causas de Bun 1.3.14 en Windows:
- `AbortSignal.timeout` o un temporizador con `unref()` no despierta si nada más mantiene vivo el proceso: abrir un `setInterval` durante la espera.
- `await expect(p).resolves` no vuelve si `p` encadena temporizadores: usar `expect(await p)`.
Corre como mucho 2 archivos a la vez.
