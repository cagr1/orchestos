# PROC.4 — Fuera el aviso "statusLine de Claude no pasa por OrchestOS"

Rol: `mecanico`. Sin decisiones abiertas.

## Por qué

El aviso sale en cada arranque (startup-guard) y en la barra de estado del dashboard, y nadie puede actuar sobre él:
Orca reescribe `statusLine` en `~/.claude/settings.json` al arrancar (último: 2026-12-07 09:13,
`~/.orca/agent-hooks/claude-statusline.installed`). La cuota de Claude ya no depende de ese cableado:
`refreshClaudeUsageLive` (`scripts/session-status.ts:208`) escribe `~/.orchestos/claude-statusline/orchestos-usage.json`
y `readClaudeStatuslineRateLimits` (`:329`) elige la lectura más nueva. `~/.orchestos/claude-statusline.json` (el del
tee) está parado desde el 2026-11-13 y la cuota siguió llegando. Si la cuota se queda vieja, la barra ya lo dice con
`missingData` ("no data since …").

## Qué cambiar

1. `.claude/hooks/startup-guard.js`: quitar el import de la línea 17 y el bloque de las líneas 285–287
   (`if (!isClaudeStatuslineWired(...)) findings.push('statusLine de Claude no pasa por OrchestOS')`).
2. `tests/hooks/startup-guard.test.ts`: quitar la opción `statuslineCommand` del fixture (línea 31), el archivo
   `tee` (líneas 39–40) y la clave `statusLine` del `settings.json` del fixture (líneas 53–58); quitar el
   `it.each` "avisa cuando el cableado falla" (líneas 136–144). Añadir un test: con `statusLine` de Orca
   (`/orca/claude-statusline.sh`) en `userSettings`, la salida NO contiene `statusLine`.
3. `scripts/session-status.ts`: quitar el import (línea 27), el campo `statuslineWired` (línea 46),
   `readClaudeStatuslineWiring` (líneas 60–73), su llamada (líneas 461–463) y el spread de la línea 553.
4. `scripts/session-status.test.ts:342`: quitar el `expect(claude?.statuslineWired)`.
5. `src/dashboard/app/src/types/orchestos.ts:383`: quitar `statuslineWired`.
6. `src/dashboard/app/src/components/layout/ShellStatusBar.tsx`: quitar `wiringWarning` (líneas 20, 103–106), su
   parte del `content` (línea 191) y del bloque de las líneas 295–298 (queda solo `missingData`).
7. `src/dashboard/app/src/components/layout/ShellStatusBar.test.ts`: quitar `statuslineWired: false` (líneas 194 y
   227) y el `expect` del texto "Claude statusLine is not routed through OrchestOS" (línea 204); renombrar el test
   de la línea 211 sin "and wiring warning".
8. Borrar `scripts/claude-statusline-wiring.js` (sin otros lectores tras 1 y 3).

## Qué no tocar

`scripts/claude-statusline-tee.sh` y su test, `readClaudeStatuslineRateLimits`, `refreshClaudeUsageLive`,
`missingData`, el resto de chequeos del startup-guard.

## Verificación

- `grep -rn "statuslineWired\|wiringWarning\|isClaudeStatuslineWired\|claude-statusline-wiring" src scripts tests .claude`
  → vacío.
- `bun test tests/hooks/startup-guard.test.ts scripts/session-status.test.ts src/dashboard/app/src/components/layout/ShellStatusBar.test.ts`
  → 0 fail; el test nuevo del punto 2 falla contra el código actual.
- `bun run typecheck` → 0. `bun run test:coverage` → 0 fail.
- `echo '{}' | node .claude/hooks/startup-guard.js` → sin la línea del statusLine.
