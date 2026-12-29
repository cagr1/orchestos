# WIN.27 — Segunda vuelta de la lista A

Meta: estos archivos pasan en Windows y en Mac/Linux comprueban lo mismo. Causas medidas fuera del sandbox por el cerebro. En tu sandbox las pruebas con git/worktrees fallan por permisos: no es señal, no las persigas.
Otro ejecutor trabaja con `docs/specs/WIN.27-B.md`: no toques sus archivos.

1. `src/__tests__/turn-checkpoints.test.ts` — RECHAZADO: saltaste entera "undoes and redoes byte for byte". Vuelve a la versión de HEAD (sin reindentar) y quita en win32 solo los nombres inválidos (salto de línea, `*`, `:`…) y sus asserts. Texto, binario, borrado, creado y rehacer se siguen comprobando en Windows.
2. `src/__tests__/harness-scenarios.test.ts:190` — `path.split('/').at(-1)` → `basename(path)`.
3. `src/__tests__/harness-evidence.test.ts:287` — comparar con el tramo armado con `join('verify','local','f3-3-evidence','1')`.
4. `src/dashboard/dev-processes.test.ts`:
   - ~:415 el proceso debe imprimir su carpeta: que el comando la imprima con node (`process.cwd()`) y comparar; PowerShell no conoce `$PWD` como texto dentro del comando actual.
   - ~:478 PowerShell devuelve 1 por un programa que sale con 3: usar `node -e "console.log('port taken')"; exit 3`.
   - ~:599 el comando usa `--port`: poner `-p 5173` y dejar los asserts `-p 5175`/`-p 5173` como estaban en HEAD.
5. Fallos reales en scripts nuestros (AUTORIZADO tocar estas líneas):
   - `scripts/session-status.ts:620`: la clave de Claude cambia también `:` por `-` (`C:\Users` → `C--Users`).
   - `scripts/nightly-ui-gates.ts:~167`: `startsWith(`${root}/`)` → `sep` de node:path.
   - `.claude/hooks/startup-guard.js`: no reconoce en Windows las skills de plugins sincronizados desactivados (`frontend-design@synced: false`) y las avisa igual. Hallar la comparación con `/` y normalizar la ruta. Si el hook tiene copia o gate de sincronía, mantenerla igual.

No tocar nada más: ni producto en `src/`, ni umbrales, tiempos límite, `PLAN.md`, `NEXT.md`. No hacer commit.
Verificar: `bun test ./<archivo>` (nunca `--coverage=false`), uno a la vez; `bun run typecheck`; `bunx biome check <archivos>`. Reportar por archivo; lo que el sandbox impida, decirlo.
