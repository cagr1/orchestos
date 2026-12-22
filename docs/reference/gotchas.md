# Recetas y trampas — referencia (no se carga al arrancar)

Reglas puntuales restauradas en DOC.8 desde `docs/done/poda-instrucciones-2026-11-03.md`. Se consultan cuando el
trabajo toca el tema; las reglas generales viven en `AGENTS.md`.

## Delegación y ejecutores

- Una corrida de un ejecutor puede colgarse horas (Luna >12 h): vigilarla con un Monitor de 20 min y matarla por PID.
- Cambios sin commitear de una ronda previa: nombrarlos en el spec y correr `bun run agent:handoff` antes de
  redelegar (un `.orchestos/handoff.md` viejo detiene a `mecanico`).
- El spec abre con `Ítem: **<ID>**` y dice que los cambios en vuelo del mismo ítem no son ajenos.
- Antes de delegar, mirar los agentes activos (máximo dos). En Codex, `fork_turns: "none"` o el menor entero que
  alcance; `"all"` solo con necesidad explícita escrita en el spec.
- Antes de proponer cambiar de motor o subir de modelo: revisar los cinco subsistemas del harness (spec, contexto,
  herramientas, sandbox, verificación); casi siempre el fallo está ahí.

## Tests y gates

- Un test que llega al QA fija `OPENROUTER_API_KEY` en su env; no depende del `.env` del host.
- `bunx tsc` en un repo sin TypeScript instala paquetes: no correrlo ahí; si se corrió, revisar lockfile y
  `git status`.
- Una desaparición asíncrona (fila, proceso, archivo) se sondea hasta un plazo; una sola consulta no prueba nada.
- Los gates de chat leen el texto final de la respuesta de `POST /api/chat`, además del DOM.
- Selectores de un flujo acotados al componente: el dashboard real tiene datos de Carlos que colisionan con textos
  genéricos.
- `qa-negative` que falla porque el modelo no cumplió la premisa: reintentar una vez antes de diagnosticar.
- Para probar Codex sin proyecto: flujos `chat-notices` o `chat-timeout`; `codex-live` usa proyecto.
- Mutación: excluir los tests co-localizados; dividir shards por archivos completos o entre métodos, nunca a mitad de
  uno (se pierden mutantes).
- `bun audit fix` no existe: las vulnerabilidades se resuelven con `overrides` en `package.json`.
- Dashboard aislado sin tocar el de Carlos: `ORCHESTOS_HOME=<tmp>` con `sqlite3 .backup` en
  `<tmp>/.orchestos/db.sqlite` (en `<tmp>/db.sqlite` sale "no such table: projects") + `PORT=4343 bun
  src/dashboard/server.ts` + Playwright `channel: 'chrome'` (revalidar si el chromium de Playwright ya está).

## Front

- `border-app/NN` no acepta variante de opacidad: usar el valor arbitrario (`border-[color-mix(...)]`).
- Antes de afirmar que algo no existe en la UI, buscar su handler en todas las pestañas, no solo en la vista abierta.

## Código y repo

- Identidad o clasificación de un comando de Codex: mirar el comando completo, nunca solo `commandActions`.
- Tras borrar un símbolo, revisar los comentarios que lo nombraban: quedan falsos.
- Commits retrofechados: fijar `GIT_AUTHOR_DATE` y `GIT_COMMITTER_DATE`, mantener el orden cronológico y `--amend`
  solo sobre lo no empujado.
- Limpieza de artefactos versionados (H.1.4): verificar referencias y retirarlos del índice (`git rm --cached`), no del
  disco.
- Specs de recorte o de estados: nombrar los estados intermedios rechazados y el algoritmo completo, incluido el caso
  sin saltos.

## Del lote 2026-12 (antes en NEXT.md)

La suite local es `bun run test:fast` (paralelo, ~70 s); `test:coverage` (serie, ~6 min) solo al cerrar
cambios de marco y en CI. Specs de ejecutor: tests de los archivos que tocan, nunca la suite completa para iterar.
Bun 1.3.14 con `--parallel` no ejecuta lo que sigue a un `await import()` de nivel superior (usar `require`/estático).
`.orchestos/handoff.md` es una foto: tras commitear, `bun run agent:handoff` antes de delegar (un ejecutor paró por
cambios ya commiteados). No editar `src/` mientras corre un ejecutor delegado o un ensayo. Matar el 4242 por PID; si
el dashboard se arranca dentro de Orca hereda su `CODEX_HOME`. `delegate` siempre en background. PNG de
`docs/done/evidence/` en `.gitignore`. Spec para `criterio`: dar el principio y "caso no cubierto → lo más
simple y anotarlo"; uno rígido (selectores exactos) lo hizo parar dos veces. `qa` exige spec en archivo, no texto.

## Recetas de pruebas y front

- `ui:gate` sin lista de flujos no corre nada (lista nocturna en `scripts/nightly-ui-gates.ts`). Tras tocar flujos:
  `bunx biome lint --only=correctness/noUndeclaredVariables scripts/ui-gate/flows`.
- Flujos: `page.reload` tras registrar el proyecto; ausencia con `ctx.hidden()` o `count() === 0` (`visible()` espera
  15 s); todo `api()` con scope manda `x-orchestos-project-id` o `?project=none` (sin él escribe en este repo); fin de
  turno = `settled` no nulo del turno (`waitTurnSettled`) o del lanzamiento (`waitLaunchSettled`), en
  `scripts/ui-gate/lib.mjs`; todo flujo borra lo que
  siembra, y el cerebro lo comprueba con una consulta propia a la DB o la API.
- Fixtures de git: `git -c user.name=… -c user.email=… commit`; si el commit lo hace código de producción, identidad
  local en el repo temporal. Fixture que escribe un hook: `mkdirSync('.git/hooks', { recursive: true })` antes.
- Tareas de fixture: `engine: codex` + `executor_model` del roster, nunca `executor: codex`; la tarea debe modificar su
  output. Fin de run = cambia status, `retryCount` o `runId`.
- Literal con forma de clave en un test: construirlo con `.join('')`. Columna nueva de `runs` = migración numerada,
  no `safeAddColumn`.
- Tailwind: un `\_` dentro de una variante arbitraria va en `String.raw`. `color-mix()` dentro de una propiedad
  personalizada se rebaja al respaldo: tokens derivados como literales por tema; verificar en `dist/main.css`.
- La fuente se cambia en `--font-sans` del `@theme` de `index.css`, no en `body`.
- Gates de color: diferencia de claridad `L*` contra el fondo efectivo del ancestro, con contraprueba que falle; una
  captura mirada sigue siendo obligatoria.
- `Button` de solo icono recibe el icono como hijo; con texto, `leadingIcon={Icono}`.
