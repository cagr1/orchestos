# Cerrados de PODA

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **PODA.1 — Quitar el código que no sirve al norte y no tiene uso medido.** (revisión crítica, problema 6) Filas
  1–12 de `docs/done/specs/PODA-1-medicion.md`: borrar maqueta y archivos sin importador, `src/evals/`, PDF, OCR y 5 tablas
  vacías; congelar `src/analyze/`; `src/mcp/`, instincts, roadmaps y generadores se quedan. GO de Carlos por fila.
  Hecho: PODA.1a y fila 5 (2026-12-05, GO de Carlos): migración 47 quita `files`, `code_edges`, `context_chunks`,
  `orchestration_*` y `eval_trials`; copia de la DB real (1.194 runs) y DB nueva llegan a 47 sin ellas;
  `test:coverage` 3417/0. En vivo: dashboard reiniciado sobre la DB real en 47, `/api/usage` y `/api/setup` 200, sin
  "no such table" (`docs/done/evidence/PODA.1-fila5-live.log`).
  Ejecutado por: gpt-6.2-sol (criterio), verificó Opus 5.5 · Spec: docs/specs/PODA.1.md
- [x] **PODA.1a — Fuera maqueta, evals, PDF, OCR y archivos sin importador.** (filas 1–4, 6 y 7, GO de Carlos
  2026-12-04) −2.319 líneas; `pdfkit` y `tesseract.js` fuera. Una imagen para un modelo sin visión da el error que ya
  existía, sin OCR. Al borrar la maqueta cayó el test de dogfooding M.3: solo pasaba porque `orcaProjectData.ts`
  contenía el texto `createServer(`; el detector no reconocía `Bun.serve<T>(` del dashboard; patrón corregido en
  `roadmap-profile.ts:178` (fuera del spec, declarado). `test:coverage` 3436/1 (el de M.3, verde tras el arreglo);
  `tsc` 0; qa (gpt-6.1-sol): 1 línea olvidada en `types.ts`, corregida.
  Gate en vivo: navegador Playwright, `ui:gate smoke` 7/7 y `project-delete` 12/12, `docs/done/evidence/PODA.1a-live.json`
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (detector, types.ts) · Spec: docs/specs/PODA.1a.md

- [x] **PODA.2 — Fuera los tests que no protegen y el código sin uso.** (GO de Carlos, 2026-12-26, excepción al alcance: antes de NORTE.2, que lleva
  otra sesión) Medido 12-26: 91.000 líneas de test para 108.000 de código; los tests son 17 de las 50 h de espera en comandos de 30 días. Se borra lo
  que no puede fallar, repite otro test o los tipos, o vigila texto fuente o algo ya retirado. Se queda todo test que cazó un fallo real y todo lo de
  seguridad, permisos y datos. Un modelo propone y otro de distinto proveedor intenta refutar cada borrado. Cierra con antes y después de líneas,
  tests y tiempo, y CI verde. Spec: `docs/specs/PODA.2.md`.
  Hecho 12-26: −4.282 líneas netas (1.691 de test; el resto, la vista de demostración `?view=thread-states` con su flujo y cuatro exports muertos). De
  4.464 a 4.320 tests, 0 fallos. El tiempo no mejora de forma apreciable (146 → 134 s, dentro del ruido): lo caro son git y procesos reales, no lo repetido.
  Sol 6.2 defendió 8 tests con un cambio concreto y volvieron. Cuatro tests que no podían fallar ahora fallan; uno pedía `rm -rf /` y ya no.
  Contraprueba propia: 6 roturas de producto, 6 cazadas. Se pierde la comprobación del tooltip «Copy task id», que solo hacía la vista borrada.
  Propuestas y restaurados: `docs/done/evidence/PODA.2-propuestas.md`.
  Gate en vivo: navegador Playwright, ui:gate smoke 7/7 tras tocar main.tsx — `docs/done/evidence/PODA.2-live.json`
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-6 (borrado) · Spec: docs/specs/PODA.2.md
