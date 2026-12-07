# VER.3.1 — Criterios tipados: lo ejecutable lo resuelve código, antes del juez

Rol: `criterio`. Escrito con `/effort xhigh` (2026-12-07). Requiere VER.1.1 (`verifyWeb`). Rumbo:
`docs/specs/VER-rumbo.md` §2 patrones 1 y 3 (determinista y barato primero; el juez LLM no es compuerta de lo que
se puede ejecutar). Sigue VER.3.2 (juez solo con `visual`/`judgment`, capturas y tarjeta).

## Por qué

Hoy `acceptance_criteria` es `string[]` de punta a punta (`src/mcp/server.ts:142,159-164,190-205`,
`src/tasks/schema.ts:74,121`, `src/dashboard/handlers/tasks.ts:344,380-381,524`) y todo criterio lo juzga el LLM
(`src/run/qa.ts:113,180`), que aprobó "las imágenes cargan" leyendo texto. Un criterio que se puede comprobar con un
archivo, un comando o la página servida no debe depender de un juicio.

## Forma

`src/tasks/schema.ts`:

```ts
export type Criterion =
  | string // legado: equivale a { kind: 'judgment', text }
  | { kind: 'file'; text: string; path: string; contains?: string }
  | { kind: 'command'; text: string; cmd: string; expect_exit?: number }
  | { kind: 'http'; text: string; path: string; status?: number; contains?: string }
  | { kind: 'dom'; text: string; selector: string; path?: string; contains?: string; width?: 390 | 1280 }
  | { kind: 'visual'; text: string }
  | { kind: 'judgment'; text: string }
```

`text` es lo que lee el usuario. `acceptance_criteria?: Criterion[]`. `validateTask` (`schema.ts:121`) valida la
unión: `kind` conocido, `text` no vacío, campos requeridos por `kind`, `path` relativo sin `..`, `width` 390 o 1280.
Las tareas existentes (strings) siguen valiendo sin migración.

## Dónde entra

1. **`create_task`** (`src/mcp/server.ts:159-164` esquema, `:190-205` parser, `:142` tipo): `items` acepta string u
   objeto con `kind`. Descripción nueva, corta: "Give each criterion its proof: `file` (path and optional text),
   `command` (exit code), `http` (route of the served site), `dom` (selector on the served page), `visual` (judged
   on screenshots), `judgment` (only what none of these can show). Plain strings count as `judgment`."
2. **Prompt del chat** (`src/dashboard/handlers/chat.ts:192`): la frase "Pass `acceptance_criteria` only for results
   those checks do not cover; an LLM reviewer runs when criteria or review gates apply." pasa a "Pass
   `acceptance_criteria` with their proof kind; executable ones run as checks, and an LLM reviewer only judges
   `visual` and `judgment` ones." `src/dashboard/__tests__/chat-create-task.test.ts:6-22` fija ese texto: actualizarlo.
3. **Creación** (`src/dashboard/handlers/tasks.ts:344,380-381,420,524` y `chat.ts:1524`): aceptan y guardan la
   unión (strings se recortan como hoy; objetos se validan con la misma función de `schema.ts`).
4. **Prompt del ejecutor** (`src/run/prompt.ts:43-47`): lista `text` de cada criterio y, para los ejecutables, su
   prueba entre paréntesis (`(checked: npm test exits 0)`, `(checked on the served page: #contacto visible)`).
5. **Resolución** — `src/run/criteria.ts` (nuevo), llamado desde el harness antes del juez:
   - `file`: `resolveProjectPath(effectiveRoot, path, 'read')` existe y, si hay `contains`, lo incluye literal.
   - `command`: se suma a `effectiveChecks` (`harness.ts:1036-1041`) como `Check` no `trusted`
     (`{ cmd, expect_exit }`); su resultado se mapea al criterio.
   - `http` y `dom`: `verifyWeb` (VER.1.1) recibe `criteria` (nuevo parámetro y `--criteria <json>` en
     `scripts/verify-web.ts`) y los evalúa sobre la página servida: `http` → `page.request.get(base + path)`, estado
     (por defecto 200) y `contains`; `dom` → al ancho pedido (por defecto 1280), `goto(base + (path ?? '/'))`,
     recorrido como en VER.1.1 y `locator(selector).first()` visible y, si hay `contains`, con ese texto. Una línea
     por criterio: `CRITERION 3 FAIL dom "#contacto form": not visible at 390px`. Proyecto no web → esos criterios
     fallan con `not a web project: cannot check`.
   - Orden: `file` → checks (incluidos los `command`) → `verify-web` (con `http`/`dom`) → juez. El primer fallo
     determinista vuelve al agente por el camino de check fallido (`harness.ts:1045-1125`), con la lista de
     criterios fallidos y su motivo, sin llamar al juez.
   - Cada criterio resuelto deja `{ text, kind, pass, evidence: { source: 'check' | 'browser', detail } }` en
     `qa_criteria_json` (`src/db/runs.ts:62-66`) junto a los del juez; sin migración (es TEXT JSON).
6. **Quién juzga** (`harness.ts:1155-1158`): `runsReviewer` cuenta solo criterios `visual`/`judgment` (y strings);
   `runQA` (`harness.ts:1204`) recibe solo esos. Si una tarea tiene solo criterios ejecutables y pasan, no hay
   llamada al juez (salvo perfil "no programa" o gates, como hoy).

## Qué no tocar

El parser de veredicto de `qa.ts` (`:280-326`) y su evidencia literal (es VER.3.2), la UI (VER.3.2),
`MAX_RETRIES`, `scripts/norte/*`.

## Tests

- `schema`: cada `kind` válido e inválido; string legado; `..` rechazado.
- `server.test.ts:253-262`: se mantienen los casos de string y se suman objetos válidos e inválidos.
- `criteria.test.ts`: `file` (existe, `contains`, falta); `command` va a checks; `http`/`dom` llegan a `verifyWeb`
  con un navegador falso; orden y corte en el primer fallo; el juez no recibe ejecutables.
- `harness`: tarea con un `file` que falla → `retry`, `qa_verdict` `fail`, el juez no se llama (espía); tarea con
  solo ejecutables en verde → `qa.verdict` `skipped` y `qa_criteria_json` con `source`.
- `chat-create-task.test.ts`: texto nuevo.
- Cada test nuevo se ve fallar contra el código actual.

## Verificación (la corre el cerebro)

- `bun run typecheck`; tests tocados; `bun run test:coverage` 0 fail.
- En vivo: en el dashboard, una tarea web pedida por chat cuyo `create_task` trae criterios `file`, `dom` y
  `visual` (ver `tasks.yaml` del proyecto); el run muestra en `qa_criteria_json` los ejecutables con `source` y solo
  el `visual` pasa por el juez. Sembrar un fallo (borrar el `id` que pide el `dom`) → reintento con la línea
  `CRITERION … FAIL`. Log en `docs/done/evidence/VER.3.1-live.log`.
