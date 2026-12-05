## Archivado 2026-10-22 desde PLAN.md (DOC.4)

<a id="bloque-sec-sec-1"></a>
- [x] **SEC.1 — ⚡ `bun audit` en rojo: 4 vulnerabilidades altas en dependencias transitivas.**
  (2026-10-20, hallado al correr `security:gate` en ERP.7.1a.) `brace-expansion` (>=4.0.0 <5.0.11, GHSA-qhr7-859c-m2p7,
  GHSA-6j4f-fj2g-mc7p) y `fast-uri` (<3.1.7, GHSA-qw65-cvwx-89v3, GHSA-58mr-gqgx-xq4g). Gate: `bun run security:gate` exit 0
  y `bun run test:coverage` verde.
  **Cerrado 2026-10-20.** Ya había `overrides` para los dos paquetes en versiones vulnerables (`brace-expansion` 5.0.9,
  `fast-uri` 3.1.6): suben a 5.0.11 y 3.1.7 (llegan por `glob`/`minimatch` y `ajv`, vía `@stryker-mutator/core`).
  `bun install` regeneró `bun.lock` (4 líneas). `bun run security:gate`: PASS ("No vulnerabilities found … 4 below
  --audit-level=high"), matriz 1825/0; pre-push verde. Quedan 4 avisos moderados (`qs` ×2, `fast-uri`, `brace-expansion`),
  fuera del umbral del gate. Commit `3d1a3a31`.
  Ejecutado por: mecanico (overrides) + cerebro (`bun install` y gates: el sandbox no tiene red) · Spec: docs/specs/SEC.1.md

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **SEC.2 — Los agentes heredan claves de proveedores y `GITHUB_TOKEN`.** (hallazgo de USO.70, sin verificar)
  `safeChildEnv` (`src/run/path-policy.ts:145`). Verificar qué llega a cada CLI y si hace falta; es límite duro
  (secretos), no calibración. Primero en la cola (2026-12-02): USO.70.2 dio Bash autoaprobado
  a las tareas de Claude; incluir qué puede tocar Bash fuera del worktree.
  Gate en vivo: claude 2.1.334 real sobre worktree enlazado: home, checkout principal y secretos bloqueados; npm, bun,
  tests y git ok — `docs/done/evidence/SEC.2-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico, test aud22) · Spec: docs/specs/SEC.2.md
