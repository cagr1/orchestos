# Cerrados de CHK

Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo).

- [x] **CHK.1 — Las correcciones repetidas pasan a checks, no a texto.** (cerrado 2026-11-17) (Carlos, 2026-11-17; principio del equipo de
  Grok Bot: cada error de un agente se vuelve regla de lint o test en vez de otra instrucción en `AGENTS.md`). Hoy hay
  ~50 memorias `feedback-*` que el agente debe leer y obedecer, sin nada que las haga cumplir; los checks que ya lo
  hacen son `check-test-assertions`, `check-ui-text`, `check-scope-lock`, `lint-budget`, `check-secrets`. Pasos:
  (1) clasificar cada `feedback-*` y regla de `CLAUDE.md`/`AGENTS.md` en verificable mecánicamente (diff, test, lint)
  o de criterio; (2) las verificables → test o check en el pre-commit/pre-push, empezando por las que ya se rompieron
  (p. ej. "home siempre Chat", roto 3 veces); (3) la memoria se borra cuando su check existe y falla al violarla.
  Fuera: las de criterio siguen como texto. Hecho = conteo antes/después de memorias y un check por regla convertida.
  2026-11-17, lote 1 (reglas 3, 11, 5 del inventario de `NEXT.md`): `scripts/check-mock-module.ts` en el pre-commit
  (AST de `typescript`; presupuesto `{}`: los 17 tests con `mock.module` ya lo corren en subprocesos `-e`, ninguno
  nuevo en el proceso de test); `plan-gate` avisa padre abierto con todos sus hijos `[x]` (solo aviso: `WIN.6` lo es
  con razón); `src/dashboard/__tests__/home-chat.test.ts` falla si un efecto de `App.tsx` cambia de modo fuera de
  Chat. Contrapruebas A y C rojas, 24 tests. Memorias del índice 60 → 59; a `archive/`: home-Chat,
  mock.module y Tailwind sin preflight (regla del frontend vanilla retirado). La mitad "ID en IDEAS y PLAN" de (11)
  no es mecánica: queda como texto. Sigue: lote 2.
  Ejecutado por: gpt-6-luna (mecanico) · qa: gpt-6.1-sol, 3 hallazgos corregidos
  2026-11-17, lote 2 (reglas 1 y 15): `scripts/check-css-budget.ts` (el CSS rastreado no crece; `index.css` 455
  líneas) y `scripts/check-proper-name.ts` (sin nombre propio en `src/`; 33 comentarios pasaron a `User`), ambos en el
  pre-commit. Contrapruebas exit 1. Memorias sin cambio: las dos reglas guardan también criterio (copiar el
  prototipo; qué se limpia fuera de `src/`). (2) `check-jsx` no es mecanizable en CI: compara contra el prototipo fuera
  del repo. Sigue: lote 3 con (17) y las parciales. El live-gate ya no exige navegador si el diff de
  `src/dashboard`/`src/config` solo cambia comentarios (`onlyCommentChanges`, `scripts/agent-governance.ts`).
  Ejecutado por: gpt-6-luna (mecanico) y gpt-6.1-sol (criterio, live-gate) · qa: gpt-6.1-sol, sin defectos
  Cierre: 7 reglas del inventario pasaron a check (3, 11, 5, 1, 15, 13, 4); (14) pasa a CHK.2; (2), (6), (8), (9),
  (10), (17) y la mitad IDEAS de (11) quedan como texto (fuera del repo, parciales con tests propios o no mecánicas).
  Sin delegación: cierre de padre; los lotes llevan su propio "Ejecutado por" arriba y en CHK.1c.
- [x] **CHK.1c — Lote 3: sin `<select>` nativo para modelos y `maxOutputTokensFor` sin llamadores.** (cerrado 2026-11-17)
  Regla (13) se violaba: `OrchestSettingsView.tsx` tenía un `<select>` nativo "Default model (Executor)" en la
  tarjeta del CLI, duplicado del selector con búsqueda de «Model routing» (mismo `routingRoles.executor.model`);
  borrado. `src/dashboard/__tests__/no-native-model-select.test.ts` falla ante un `<select>` de modelos en la app;
  `src/__tests__/max-output-tokens-callers.test.ts` falla ante cualquier referencia a `maxOutputTokensFor` en
  producción, alias incluidos (hallazgo de qa). Contrapruebas A y B exit 1.
  Gate en vivo: navegador del panel, `docs/done/evidence/CHK.1c-live.json` (dashboard 4299 tras `build:app`):
  sin `<select>` en Providers, "Show in picker" intacto, el modelo del Ejecutor se elige con "Filter models…".
  Ejecutado por: gpt-6-luna (mecanico) · Spec: docs/specs/CHK.1c.md
- [x] **CHK.2 — El dashboard muestra con qué commit arrancó y avisa si quedó viejo.** (cerrado 2026-11-17) (regla (14) del inventario de
  CHK.1; memoria `feedback-reiniciar-dashboard-tras-cambio`: Bun no recarga en caliente y se probó más de una vez
  contra un dashboard viejo) Hecho: `GET /api/dashboard-build` → `{ startedAt, startCommit, headCommit }`
  (`src/dashboard/handlers/dashboard-build.ts`, sonda inyectable, `null` sin git); `App.tsx` lo consulta al cargar y
  cada 60 s y muestra un `Banner` fijo si `HEAD` cambió; descartado no vuelve para ese commit.
  Gate en vivo: navegador del panel, `docs/done/evidence/CHK.2-live.json` (sin aviso al arrancar; con `HEAD` movido
  por un commit vacío temporal, aviso a los 36 s; descartado no vuelve tras el sondeo). Revisión: claude-opus-5-5.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/CHK.2.md
