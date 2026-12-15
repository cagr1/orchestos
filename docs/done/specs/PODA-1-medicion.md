# PODA.1 / PROC.1 — medición antes de borrar (2026-12-04)

Origen: revisión crítica `~/Projects/MemoriesMD/outputs/2026-12-04-orchestos-revision-critica.md`. Regla: se borra lo
que no sirve al norte (prompt → web verificada) y no tiene uso medido; lo dudoso se congela con fecha. **Nada se borra
sin GO de Carlos por fila.** Medido por Opus 5.5 con comandos propios (no por un ejecutor); sin leer `IDEAS.md`.

Fuentes: `~/.orchestos/db.sqlite` (solo lectura), `git log`, `gh run list` (30 días), `bunx knip@5` con config en
`/tmp` (entradas: `cli.ts`, `index.ts`, `server.ts`, `main.tsx`; sin tests), `grep` de imports y endpoints.

## Contexto medido

- Runs: 1.194. Gates del propio OrchestOS 659 (55 %), chat 413, tareas 122. Tareas en proyectos reales desde el
  2026-10-12: 15 (10 `done`): erp-piloto 7/9 (1,2 intentos), Demo Agro 2/4 (5 intentos y 16 min de media), La Cosecha
  1/1 (QA aprobó una web sin imágenes), Agro 0/1. Los 159 runs sobre el repo de OrchestOS son chat; el último, 11-19.
- Líneas versionadas: producto `src` 82.279; tests en `src` 60.763 + `tests/` 1.923; `scripts/` 36.249; `docs/` 39.365.
  Pruebas + proceso + docs ≈ 138k frente a 82k de producto.
- Desde 2026-11-01: `src` +95k/−73k; tests +66k/−42k; `scripts/` +41k/−29k; `docs/` +77k/−124k.
- Últimos 300 commits: 117 `docs`, 83 `fix`, 53 `feat`, 17 `dreaming`. Los 300 tocan `runs-summary.json`.
- UI: `components/settings/` 5.954 líneas; `chat/` + `thread/` 3.610.

## Código — PODA.1

| # | Candidato | Tamaño | Uso medido | Propuesta |
| --- | --- | --- | --- | --- |
| 1 | `src/dashboard/app/src/data/orcaProjectData.ts` | 323 | knip: nadie lo importa (maqueta con árbol de archivos de Orca) | borrar |
| 2 | `src/agents/hardening.ts` | 225 | knip: nadie lo importa; último cambio 11-06 (un revert) | borrar |
| 3 | `src/db/backup.ts` | 73 | knip: nadie lo importa | borrar |
| 4 | `src/evals/` + `scripts/eval-run.ts`, `eval-verify-task.ts`, scripts `eval:*` | 389 + 265 de tests | solo lo usan esos 2 scripts; `eval_trials` 21 filas, la última 2026-10-05 | borrar; `usage.ts:68` y `setup.ts:283` dejan de cruzar `eval_trials` |
| 5 | Tablas `files`, `code_edges`, `context_chunks`, `orchestration_runs`, `orchestration_leases` | — | 0 filas; ningún archivo fuera de migraciones las usa | migración que las quita |
| 6 | PDF: `src/generators/summary-pdf.ts`, `pdfkit` (8,1 MB), `GET /api/project/summary`, `orchestos summary`, `init --pdf` | 193 | la UI no llama al endpoint (`grep project/summary` en la app: 0) | borrar |
| 7 | OCR: `src/chat/ocr.ts`, `tesseract.js` (1,6 MB), `eng/spa.traineddata` (8,5 MB, ignorados) | 39 | solo corre con imagen adjunta a un modelo API sin visión (`chat.ts:1814`); Claude y Codex van por `cliImages` y nunca llegan ahí | borrar |
| 8 | `src/analyze/` + `POST /api/runs/analyze` + `orchestos runs analyze` | 299 | la UI no llama al endpoint; es la base de LRN.1 F2 | congelar con LRN.* |
| 9 | `src/mcp/` | 2.067 | lo importan `chat.ts`, `codex.ts`, `external.ts`, `chat-adapters.ts`, `chat-context.ts`: es como el chat crea y lanza tareas (`run_task`, USO.78) y `preview_*` | **se queda** (la revisión lo listaba; la medición lo descarta) |
| 10 | `src/instincts/` + vista Instincts | 630 + 554 | 5 lecciones activas; se aplican en cada tarea (`harness.ts`) | se queda (memoria = esencia) |
| 11 | `src/roadmaps/` + `docs/roadmaps/` (13 archivos) | 129 | middleware activo en cada tarea (`harness.ts:74`) | se queda; NORTE.1 mide cuánto contexto suma |
| 12 | `src/generators/agents-md.ts`, `context-json.ts` | 81 | `init`, alta de proyecto, contexto del chat | se quedan |

## Proceso — PROC.1

| # | Candidato | Uso medido | Propuesta |
| --- | --- | --- | --- |
| 13 | Mutación: 24 `stryker*.config.mjs` en la raíz, 31 scripts `mutation:*`, `mutation-nightly.yml`, `@stryker-mutator/*` (5,9 MB), 26 archivos de `scripts/` | en pausa desde 2026-11-22 (CI.85); el startup-guard repite cada sesión el rojo del 11-22 | aparcar: fuera del árbol (vuelve con `git revert`); MUT.1 congelado |
| 14 | Nocturna de ui-gates (LaunchAgent 01:30, `nightly:run`) | 7 de 7 noches desde el 11-28 con 16–34 eventos de sueño: corrida inválida; tampoco valieron 11-10, 11-11 ni 11-19 | apagar; los flujos se corren a pedido |
| 15 | Review adversarial nocturno (LaunchAgent 03:00, Codex) | 88 corridas en el log: 77 abortadas por timeout de Codex, otras "diff supera 150 KB"; 1 hallazgo confirmado | apagar |
| 16 | DREAMING (tarea programada diaria de Claude) + `runs-summary.json` | 51 commits; el de hoy: "cero runs nuevos"; el pre-commit reexporta `runs-summary.json` en cada commit | apagar la tarea; sacar el export del pre-commit; quitar `DREAMING.md` y `runs-summary.json` |
| 17 | Pre-commit: 15 pasos (`hooks:check`, candado, `tsc`, secretos, `boundary-budget`, `check-mock-module`, `check-css-budget`, `check-proper-name`, `plan:render --check`, `plan-gate`, `agent:live-gate`, `ui:text-gate`, `plan:status`, `scope:check`, `dreaming:export`) | no hay registro de qué paso frenó un fallo real; el `NEXT.md` anterior tenía 175 líneas de "Trampas", casi todas sobre `plan-gate`, `item:close`, `live-gate`, `text-gate` y el hook brain-no-code | quedan `tsc`, secretos y Biome; el resto pasa a aviso o sale; `item:close` se simplifica |
| 18 | CI, 30 días | 133 corridas: 6 rojas (4 lint, 2 `test:coverage`); Secret Check 133/0 rojas; UI gate (`smoke plan-doc project-delete`) 132/0 rojas | se quedan (baratos y en el camino); sin cambios |
| 19 | `scripts/ui-gate/` | 21.167 líneas en 68 archivos | base para NORTE.1; podar por flujo los que prueban pantallas congeladas, cuando NORTE.1 exista |
| 20 | `IDEAS.md` | 1.873 líneas, sin leer | congelado entero: nada se gradúa hasta NORTE.1 3/3 |
| 21 | `PLAN.md` / `NEXT.md` | 1.617 / 422 líneas; 117 cerrados con texto completo en PLAN | hecho en el commit de esta medición: cerrados a `docs/done/bloque-*.md`, NEXT sin trampas |

Fuera del repo (método global de Carlos, `~/.agent-method`): el hook brain-no-code y el candado generaron 6 y 4
trampas del `NEXT.md` anterior. No se toca desde aquí.
