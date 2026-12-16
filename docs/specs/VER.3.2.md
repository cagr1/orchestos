# VER.3.2 — El juez ve capturas y la tarjeta dice qué respalda cada criterio

Rol: `criterio`. Escrito con `/effort xhigh` (2026-12-07). Requiere VER.1.1 y VER.3.1. Rumbo:
`docs/specs/VER-rumbo.md` §2 patrón 4 (evaluador sobre comportamiento con capturas; Claude como QA "talked itself into
approving") y regla de VER.3: lo subjetivo dice "juicio", nunca "verificado".

Criterio: decidir el cableado de `readDirs`/capturas entre harness, role runner y adaptadores sin romper VER.3.1, y la
regla de evidencia de `visual` en el parser.

Nota 12-16: los `archivo:línea` son de 12-07 y se corrieron; ubicar por símbolo (`runQA` en `harness.ts:~1414`, parser
en `qa.ts:~250-290`). `CliRoleInput.readDirs` ya existe (`chat-adapters.ts:59`) y un adaptador ya lo pasa
(`:218`); completar el resto. Hallazgo en vivo de VER.3.1: el `visual` juzgado vuelve sin `kind` en
`qa_criteria_json` — el punto 4 lo corrige.

## Por qué

Tras VER.3.1 el juez solo recibe `visual` y `judgment`, pero sigue sin ver la página: `ChatMessage.content` es texto
(`src/providers/openrouter.ts:6-9`) y el revisor Claude corre con `Read,Glob,Grep` solo dentro de `cwd` y
`projectRoot` (`src/run/executors/external.ts:532,557-566`); las capturas de VER.1.1 viven fuera, en
`~/.orchestos/verify/…`. El parser exige un extracto literal de un archivo escrito (`src/run/qa.ts:308-311`), que
una captura no tiene. La tarjeta lista criterios sin decir qué los respalda
(`src/dashboard/app/src/components/tasks/TaskDetailPanel.tsx:190-198`; evidencia por run en
`src/dashboard/app/src/api/runs.ts:66-73`).

## Qué cambiar

1. **Capturas al juez** (`src/run/qa.ts`): `runQA` recibe `screenshots?: string[]` (rutas absolutas de la carpeta del
   intento de VER.1.1, en orden). Si hay criterios `visual`, el mensaje añade "## Screenshots (open each before
   judging a visual criterion)" con las rutas. El harness (`harness.ts:1204`) pasa las `.png` de `outDir`.
2. **Acceso de lectura**: `ChatOpts` (`src/providers/index.ts:7-14`) gana `readDirs?: string[]`; `role-runner.ts`
   lo pasa a `adapter.runRole`; `CliRoleInput` (`src/run/executors/chat-adapters.ts`) lo lleva; el `runRole` de
   Claude (`chat-adapters.ts:136-137`) lo entrega a `runClaudeChat` (`external.ts:619`, parámetro `readDirs`, que ya
   suma `--add-dir`, `external.ts:584`). Codex: lectura sin restricción en su sandbox de solo lectura; comprobarlo en
   vivo y, si no lee, anotarlo como hallazgo (no rodearlo). Proveedor API (`agent: 'api'`): no ve imágenes.
3. **Evidencia de un `visual`** (parser, `qa.ts:298-311`): vale si `evidence.file` es una de las rutas de
   `screenshots` y `excerpt` no está vacío (describe lo visto); no se busca el extracto en el PNG. Sin capturas, o
   con juez API → el criterio `visual` queda `pass: false` con motivo `no screenshots: visual criterion not checked`.
   `judgment` sigue con la regla actual de extracto literal.
4. **Registro**: cada criterio del juez lleva `kind` (`visual` | `judgment`) y `source: 'judge'` en
   `qa_criteria_json`, como los de VER.3.1 (`check`, `browser`).
5. **Tarjeta y evidencia** (`runs.ts:26-31` tipo, `:66-73` mapeo; `TaskDetailPanel.tsx:190-198`): cada criterio
   muestra una etiqueta de una palabra según `source`: `Checked` (check), `Browser` (browser), `Screenshot` (juez sobre
   `visual`), `Judgment` (juez sobre `judgment`). Nunca "verified" para `Judgment`. Las capturas del último intento se
   ven como miniaturas en la evidencia del run, con el estilo de las imágenes vecinas de la tarjeta (sin CSS nuevo:
   memoria "no sumar CSS"); el servidor las entrega por una ruta nueva en `src/dashboard/handlers/previews.ts` con
   la misma validación de nombre (`src/preview/paths.ts`, `validPreviewShotName`) y sin salir de
   `~/.orchestos/verify/`.

## Qué no tocar

La resolución determinista de VER.3.1, `verifyWeb`, `MAX_RETRIES`, el resto del prompt del juez.

## Tests

- `qa-core.test.ts`: `visual` con `evidence.file` de una captura dada → pass; con una ruta inventada → fail; sin
  capturas → fail con el motivo; `judgment` mantiene la regla literal (`:169-202`, `:212-330` siguen verdes).
- `role-runner`/`chat-adapters`: `readDirs` llega a `runClaudeChat` (espía).
- `runs.test.ts` y `api/runs`: `source`/`kind` se conservan y mapean a la etiqueta.
- Handler de capturas: nombre válido 200, `..` 404, fuera de `verify/` 404.
- Cada test nuevo se ve fallar contra el código actual.

## Verificación (la corre el cerebro)

- `bun run typecheck`; tests tocados; `bun run test:coverage` 0 fail.
- En vivo, dashboard real (`bun run build:app` y reiniciar): una tarea web con un criterio `visual` ("la portada
  muestra la foto del café") → el transcript del juez muestra `Read` sobre una captura; la tarjeta muestra etiquetas
  y miniaturas. Sembrar el fallo (romper la imagen) → el `visual` falla con la captura como evidencia. Captura de la
  tarjeta en `docs/done/evidence/VER.3.2-card.png`; log en `docs/done/evidence/VER.3.2-live.log`.
