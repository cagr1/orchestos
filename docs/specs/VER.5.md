# VER.5 — Medir: recall del verificador y escapes

Rol: `criterio` (decide la forma de las mutaciones y el registro); lo mecánico (tests, migración, textos) a `mecanico`.
Rumbo: `docs/specs/VER-rumbo.md` §4 (métricas 2 y 3). GO de Carlos 12-17: D1 (a), D2 (a); D3 (a) desde el 12-23.

## Al día 2026-12-23 (manda sobre lo de abajo)

- Se ejecuta en dos partes a la vez, sin archivos en común: `VER.5-recall.md` (a) y `VER.5-escapes.md` (b).
- La migración es la **55**: la 54 ya es `chat-followups`.
- Recall: hace falta **línea base** (sin mutar). D3: el panel de uso (`UsageDashboard.tsx`) es global; una fila por proyecto.

## Por qué

Hoy no hay cifra de cuánto se le escapa al verificador. Sin ella, VER.4 y VER.6 entran a ciegas. Dos números:
**recall** (fallos sembrados que caza la verificación) y **escapes** (tareas `done` que el usuario reporta rotas).

## (a) Recall con fallos sembrados

Entrada: un resultado aprobado (`result.json` de NORTE con `verdict: pass`, `scripts/norte/run.mjs:395,669`) o
cualquier proyecto web con tareas `done`. Nuevo `scripts/norte/seed.mjs <dir-proyecto> [--tasks <tasks.yaml>]`:

1. Por cada mutación, copia el árbol a un temporal (`mkdtemp`), aplica **una** mutación y corre la escalera
   determinista existente: checks del proyecto (`src/run/checks.ts:137 defaultChecksFor`) y
   `scripts/verify-web.ts --root --out --criteria b64:…` con los criterios tipados de las tareas `done`
   (`src/verify/web.ts:401`). Cazada = algún check o criterio con exit ≠ 0.
2. Mutaciones fijas, deterministas (semilla = hash del árbol), una de cada tipo por corrida:
   - `image`: borra un archivo de imagen referenciado desde el HTML servido.
   - `route`: renombra el destino de un enlace interno (`href` relativo que existe).
   - `handler`: quita un `addEventListener`/`onclick` de un JS/HTML de salida.
   - `text`: cambia un texto pedido por un criterio `dom`/`file` con `contains`; si no hay, un `<h1>`.
   Si un tipo no aplica (no hay imágenes, etc.), se registra `skipped`, no cuenta en el denominador.
3. Salida: `recall.json` junto al `result.json` (o en `~/.orchestos/e2e/recall/<fecha>/`):
   `{ seeded, caught, skipped, recall, mutations: [{kind, target, caught, by}] }`. `by` = check o criterio que falló.
4. NORTE (`scripts/norte/run.mjs`) llama a `seed.mjs` al final si `verdict === 'pass'` y añade `recall` a su
   resumen; no cambia el veredicto de NORTE.

## (b) Escapes

1. Migración 54 (`src/db/migrate.ts`, patrón de la 53 en `:1651`): tabla
   `escapes(id TEXT PK, project_id TEXT, task_id TEXT, run_id TEXT NULL, created_at TEXT, source TEXT, note TEXT)`.
2. Registro: ver D2.
3. Cifra: `escapes / tareas done` por proyecto y global, sobre las tareas con al menos un criterio verificable
   (no `judgment`/`visual`). Se muestra donde dice D3.

## Decisiones (Carlos)

- **D1 — ¿El juez LLM entra en el recall?** (a) No: solo la escalera determinista; el juez cuesta cupo y no es
  reproducible. (b) Sí, con su costo. **Recomiendo (a)**; el recall del juez se mide después si VER.3.2 lo pide.
- **D2 — ¿Cómo se registra un escape?** (a) Herramienta MCP `report_escape(task_id, note)` que el orquestador llama
  cuando el usuario dice que algo de una tarea `done` no funciona (sin tokens extra: ya está en el turno), más un
  aviso de una línea en el chat "Registrado como escape de <tarea>". (b) Botón "Falla" en la tarjeta `done`.
  (c) Ambos. **Recomiendo (a)**: el usuario no tiene que aprender un botón; el aviso lo hace visible y reversible.
- **D3 — ¿Dónde se ve la cifra?** (a) Una línea en el panel de uso del proyecto: "Escapes 1/40 (2,5 %)".
  (b) Solo en `result.json` de NORTE. **Recomiendo (a)**: back sin front no existe.

## No tocar

El veredicto de las tareas, el juez (VER.3.2), la graduación de instintos (VER.6/LRN.2: consumen `escapes` después).

## Verificación

- Tests: cada mutación sobre un fixture web mínimo (`src/verify/__fixtures__`) produce el cambio esperado; un fixture
  con criterio `dom` caza `text`; `skipped` no entra al denominador; migración 54 sube y es idempotente.
- En vivo: `seed.mjs` sobre el `dist` de NORTE 8 (`~/.orchestos/e2e/norte1/2026-12-07T16-49/web/`) → `recall.json`
  con 4 mutaciones; un escape registrado desde el chat de Prueba4 aparece en la línea del panel (captura).
