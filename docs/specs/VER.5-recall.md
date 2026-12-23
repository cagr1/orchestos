# VER.5 (a) — Recall con fallos sembrados

Criterio: la forma de cada mutación y qué cuenta como cazada; un error aquí da una cifra falsa.

Lee `docs/specs/VER.5.md` § (a) y D1. Aquí, lo que cambia o se precisa.

## Qué hacer
- `scripts/norte/seed.mjs <dir-proyecto> [--tasks <tasks.yaml>] [--out <dir>]`, lógica en funciones exportadas con `scripts/norte/seed.test.ts`. Estilo de `run.mjs`.
- **Nunca escribe en el proyecto de entrada**: solo en copias temporales, que borra siempre (también con error o Ctrl-C). Copiar `node_modules` barato (clon/enlace), sin
  que un build de la copia pueda modificar el original.
- **Línea base primero**: la escalera corre sobre una copia sin mutar. Si falla, `recall.json` lleva `baseline: 'fail'` con el motivo, `recall: null`, y no se siembra: un proyecto ya
  roto "cazaría" todo. Salida distinta de 0.
- Escalera = `defaultChecksFor` (`src/run/checks.ts:137`) + `scripts/verify-web.ts` con los criterios de las tareas `done`, y sus `checks:` propios si los declaran. Reusar lo que
  usa el harness para pasar criterios y páginas; no reimplementarlo. Sin LLM (D1 a). Sin `tasks.yaml` corre igual, sin criterios.
- Cazada = la copia mutada falla y la base no. `by` = el check o criterio que falló, no solo el código de salida.
- Un fallo de entorno (navegador que no arranca: exit 69, plazo agotado, `npm install` sin red) **no es una caza**: esa mutación va como `error` y fuera del denominador.
- Mutaciones: `image`, `route`, `handler`, `text`, como en § (a). Se siembran en el **fuente**, no en `dist`, si el proyecto se compila. Elección determinista por hash del árbol
  (sin `node_modules`, `.git`, `dist`). La mutación debe cambiar el archivo de verdad; si no, `skipped`.
- `recall.json`: `{ project, baseline, seeded, caught, skipped, errors, recall, mutations: [{kind, target, status: 'caught'|'missed'|'skipped'|'error', by, reason}] }`.
- `scripts/norte/run.mjs`: con `verdict === 'pass'`, llamar a la siembra **antes** de `rm(temp…)` (`run.mjs:634`), añadir `recall` al resultado y a `summarize`. Un fallo de la
  siembra se anota y nunca cambia el veredicto ni el código de salida.

## No tocar
`src/verify/**`, `src/run/**` (solo importar), `src/db/**`, `src/mcp/**`, `src/dashboard/**`, `src/prompts/**`, `PLAN.md`, `NEXT.md`. Otro ejecutor trabaja a la vez en esas carpetas: sus cambios sin commitear
no son motivo para parar. No commitear.

## Verificación
- Tests: cada mutación sobre un fixture mínimo; base rota → `recall: null`; error de entorno fuera del denominador; el proyecto de entrada queda idéntico (hash antes/después); mismo árbol → mismas mutaciones.
- En vivo: `~/Projects/projects/prueba6c` (HTML plano) y `~/.orchestos/e2e/norte1/2026-12-07T16-49/web` (Vite). Reportar los dos `recall.json` tal cual, aunque el recall sea bajo: esa es la cifra que se busca.
  Una mutación `missed` no se arregla aquí: se reporta.
- `bunx tsc --noEmit`, `bunx biome check scripts/norte`, `bun test scripts/norte`.
