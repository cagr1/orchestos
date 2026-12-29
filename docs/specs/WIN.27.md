# WIN.27 — Fixtures de Unix en las pruebas, en Windows

Meta medible: cada archivo de la lista A pasa con `bun test ./<archivo>` en Windows. Debe quedar igual: qué comprueba cada prueba en Mac/Linux.
Medido el 2026-12-29: 18 archivos rojos. Lista B se diagnostica aparte; no la toques.

## Lista A (todos, uno por uno, hasta el último)
- `scripts/nightly-ui-gates.test.ts`: 1 fallo, "archives result and captures": rutas con `/` fijo.
- `scripts/session-status.test.ts`: 2 fallos, `ENOTDIR` al crear una carpeta llamada `C:-Users-…`; `:` no se admite en nombres de Windows. Ver primero cómo nombra Claude esa carpeta (`~/.claude/projects/E--Carlos-…`: `:` y separadores pasan a `-`). Si la función de `scripts/session-status.ts` calcula mal el nombre en Windows, es fallo de producto: repórtalo, no lo escondas en la prueba.
- `src/__tests__/harness-scenarios.test.ts`: 1 fallo, `toEqual`.
- `src/__tests__/harness-evidence.test.ts`: 1 fallo, "VER.1.1", `toContain`.
- `src/__tests__/model-roles-config.test.ts`: 1 fallo, "persists roleChoice".
- `src/__tests__/sandbox-setup.test.ts`: 1 fallo; el fixture usa la carpeta `spaced ` (espacio final), que Windows no admite.
- `src/__tests__/turn-checkpoints.test.ts`: 1 fallo, "undoes and redoes byte for byte": nombres que Windows no admite.
- `src/__tests__/harness-worktree-resume.test.ts`: `new URL(…).pathname` da `/E:/…%20…`; usar `fileURLToPath`. Después no termina: comprobar que cierra.
- `src/run/dotnet.test.ts`: 1 fallo, `toEndWith` con `/` fijo.
- `tests/hooks/startup-guard.test.ts`: 1 fallo, "omite skills de plugins sincronizados deshabilitados".
- `src/dashboard/dev-processes.test.ts`: 4 fallos. `$PWD`/`echo` de Unix en PowerShell, `ENOTDIR` que en Windows es `ENOENT`, y `sh -c` en USO.105. Un comando equivalente por plataforma; se sigue comprobando lo mismo.

## Cómo
- Rutas: comparar con `join`/`basename`/`delimiter` de node:path.
- CLIs falsos: `createTestExecutable` (`src/__tests__/helpers/test-executable.ts`).
- Lo que Windows no tiene (SIGTERM ignorable, 0600, enlaces sin privilegio, nombres con salto de línea, `*`, `:` o espacio final): separar ese caso y `test.skipIf(process.platform === 'win32')` solo ahí, con el motivo en una línea. El resto de la prueba sigue corriendo en Windows.
- EBUSY al borrar temporales: cerrar lo abierto o `maxRetries`/`retryDelay`.
- Si una prueba se cuelga (Bun 1.3.14 en Windows): `AbortSignal.timeout` o un temporizador con `unref()` no despierta si nada más mantiene vivo el proceso; `await expect(p).resolves` no vuelve si `p` encadena temporizadores: usar `expect(await p)`.

## No tocar
Código de producto (nada fuera de `*.test.ts` y helpers de prueba), umbrales, tiempos límite, `PLAN.md`, `NEXT.md`. No hacer commit.
Si el fallo es real de producto en Windows, deja la prueba roja y repórtalo con archivo:línea.

## Verificar
Cada archivo tocado con `bun test ./<archivo>` (sin `--coverage=false`: rompe con este bunfig), como mucho 2 a la vez; `bun run typecheck`; `bunx biome check <archivos>`.
Reportar por archivo: arreglado, saltado (caso y motivo) o rojo (causa). Si el sandbox impide correr uno, decirlo; no darlo por verde.

## Lista B (en diagnóstico, no tocar)
`aud21-task-execution`, `real-rejections`, `chat-r5-reliability`, `chat-sessions`, `opencode-task-approvals`, `mcp/server`, `tasks-stop`.
