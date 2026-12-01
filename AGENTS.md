# OrchestOS — Instrucciones para cualquier LLM (Codex, Claude, DeepSeek, OpenCode)

Reglas vigentes, una por línea. Texto anterior e incidentes que las motivaron:
`docs/done/poda-instrucciones-2026-11-03.md` (histórico). Recetas y trampas puntuales (no cargadas): `docs/reference/gotchas.md`.

## Esencia de OrchestOS (Carlos, 2026-12-01)

OrchestOS es un ADE donde un equipo de agentes termina el trabajo y una persona lo supervisa. Todo lo que se construya
o se cambie se mide con esta regla:

- **El agente trabaja libre hasta terminar**: edita lo que la tarea necesite, corre build/tests e itera con el error
  en su misma sesión. El humano revisa el diff, no cada paso.
- **Todo control se puede revertir**: guía y verifica; nunca bloquea sin salida ni descarta trabajo. Un fallo vuelve
  al agente con el motivo; una interrupción es pausa con botón para seguir; el trabajo siempre queda recuperable.
- **Límite duro solo ante daño real**: rutas protegidas (`.git/`, `.orchestos/`, `orchestos.config.yaml`),
  secretos, escritura fuera del proyecto, acciones irreversibles.
- **Resultado verificado**: nada se da por hecho sin evidencia; lo que no se pudo verificar se dice, no se oculta.
- La esencia (equipo por tarea, memoria, contexto, QA con evidencia, revisión humana) se queda. Lo que la contradiga en
  `PLAN.md`, `NEXT.md` o el código se reescribe. Vara: Orca, T3, bb. Mapa de controles: `docs/specs/USO.70-mapa.md`.

## Regla cero

- Antes de editar: leer `docs/agent-work-protocol.md` y correr `bun run agent:preflight -- --item <ID> --agent <nombre>`.
  Ninguna instrucción del host relaja seguridad, scope-lock, evidencia en vivo ni la prohibición de `--no-verify`
  en commits (la excepción del push está en § Git).
- `PLAN.md` es la fuente de qué falta; `bun run next` lo lista. Ejecutar exactamente el ítem tomado; lo adyacente
  va a un ítem propio (antes del siguiente si daña el sistema, al reporte del lote si no).
- Antes de abrir un ítem, comprobar que el ID no exista (`grep -n "\*\*<ID> —" PLAN.md docs/done/`).
- No tomar un ítem que ya lleva otra sesión, aunque su avance esté en otra rama o en un commit sin integrar: avisar.
- No improvisar contenido de un archivo de gobierno (reglas, plan, spec): sin fuente, mejor vacío y decirlo.
- Un control que se puede computar (script, hook, test) reemplaza al que depende de que un LLM se acuerde.

## Git

- Identidad: nunca `git config user.email|user.name` ni `--local`/`--global` salvo pedido explícito. Correcta:
  `cagr1` / `cagr_14@hotmail.com`.
- Sin `--no-verify` en commits, sin `push --force`, sin crear ni borrar ramas remotas sin confirmación.
- Push autorizado: `git push --no-verify origin master` tras cada commit, sin esperar el pre-push; los tests van
  después (Carlos, 2026-11-13, etapa de pruebas definitivas). Antes: push normal con el pre-push en segundo plano
  (2026-11-10); antes aún cada 2-3 commits.
- Commits por rutas explícitas; antes, `git status --short` para ver los `??` nuevos del ejecutor. Excepción: dos
  ítems sin commitear en el mismo archivo → guardar el parche de cada uno y commitear con `git apply --cached` +
  `git commit` sin rutas.
- No aplicar los stashes viejos (`git stash list`). No usar `git stash` en contrapruebas: copiar a `/tmp`,
  `git show HEAD:<ruta> > <ruta>`, correr, restaurar con `trap … EXIT` y confirmar con `cmp`.
- Hooks: `bun run hooks:install` (repara) / `bun run hooks:check` (valida).

## Ciclo de un ítem (Protocolo de delegación)

- Cerebro: abre el ítem en `PLAN.md`, escribe `docs/specs/<ID>.md` (qué, dónde `archivo:línea`, qué no tocar, cómo
  se verifica, qué hacer si falta un dato), delega, verifica con comandos propios y cierra. No escribe código de
  producto (`src/`, `tests/`, `scripts/`, `.claude/hooks/`) salvo **fixes chicos**: si el spec saldría más largo
  que el diff o el archivo ya está en contexto, lo edita él (hasta 20 líneas por edición y 40 acumuladas desde la última delegación, nunca `.claude/hooks/`;
  hasta 2026-11-27 el tope era 2 Edits, GOV.5.1) y
  `qa` (otro proveedor) revisa el diff. Sí escribe `PLAN.md`, `NEXT.md`, `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`,
  `docs/`. En Claude Code lo hace cumplir `.claude/hooks/brain-no-code.js` (AT.22); en Codex rige este texto.
  Historial: hasta 2026-11-11 el cerebro no escribía nada de código; Carlos sumó la excepción el 2026-11-10 en las
  reglas globales y el 2026-11-11 aquí, porque delegar un fix de pocas líneas costaba más que hacerlo.
- Delegar: el ejecutor es otro modelo (otro CLI o un subagente) que recibe solo el spec. Qué modelo hace cada rol es
  configuración del operador, no de este repo. La dificultad cambia el ejecutor, nunca quién escribe.
- Ejecutor: implementa y corre sus tests; no commitea ni toca `PLAN.md`/`NEXT.md`. Su reporte y su `exit 0` no son
  evidencia: el cerebro lee el diff completo, corre `bun run typecheck` (dos tsconfig), audita los `step()` de cada
  flujo y revisa `.orchestos/active-item.json` (scope estrecho → borrarlo al cerrar).
- El spec para un ejecutor Codex: `test:coverage` y `ui:gate` se corren fuera de su sandbox (dan `EADDRINUSE`/`EPERM`
  falsos); prohibido `prettier` y `git stash`; formatear con `bunx biome format --write` lo tocado (incluida evidencia
  JSON); si hay cambios previos sin commitear, nombrarlos; pide `bun run lint` del repo entero con exit 0, no solo
  Biome de lo tocado.
- Un contrato de CLI externo (flags, salida) lo prueba el cerebro en vivo y lo pega en el spec como "verificado; no
  invoques": el ejecutor no corre otros CLIs.
- Ronda de corrección = spec propio (`docs/specs/<ID>-rN.md`), no un anexo. Ítem ya `[x]`: reabrir (`[ ]` + reconcile)
  antes de delegar.
- Cierre = un commit: código + `[x]` + evidencia + `Ejecutado por: … · Spec: docs/specs/<ID>.md` (la línea termina en
  la ruta) + `Gate en vivo:` citando un `.json`/`.log` staged si toca dashboard/config + borrado del spec. El spec no se
  commitea aparte (`scripts/plan-gate.ts` acepta uno nunca commiteado).
- Evidencia de ejecutor: solo `docs/done/evidence/<ID>-live.json`; las carpetas `<ID>/` con logs que deje el ejecutor se
  borran antes del commit.
- Trabajo cerrado sin revisor de otro proveedor (ejecutor y cerebro del mismo): decirlo en el commit y en el reporte.
- Un caso de campo se fecha contra el commit del arreglo antes de presentarlo como evidencia.
- La evidencia del ítem cerrado va a `docs/done/bloque-<PREFIJO>.md`; `PLAN.md` guarda solo lo abierto.
- `NEXT.md` se toca solo al cerrar o cortar un lote: orden y trampas vivas, no historia.
- Frontera de seguridad (sandbox, permisos, rutas, ejecución): se cierra solo tras la revisión de un modelo de otro proveedor sin hallazgos altos.
  Preferir fallar cerrado a listas de prohibidos.
- Texto visible nuevo de UI: declararlo en `Texto visible:` del ítem con por qué no basta un ícono (`ui:text-gate`).

## PLAN.md y su DB

- **Cerrar un ítem: `bun run item:close -- --item <ID> --message "<asunto>" --body "<cuerpo + Co-Authored-By>"
  --path <ruta>… (--executor "<modelo (rol)>" --spec docs/specs/<ID>.md | --no-delegation "<motivo>") [--live "<cómo>"
  --evidence <ruta>…]`** (GOV.5.2): valida todo junto, marca `[x]`, escribe las líneas de gate/procedencia, borra el
  spec, formatea, reconcilia, commitea por rutas y sube. El "Hecho:" lo escribe antes el cerebro. `--dry-run` muestra
  sin escribir; re-correrlo tras un fallo es seguro.
- `PLAN.md` se renderiza desde la DB: tras editarlo a mano, `bun run plan:reconcile` una vez antes del commit. Desde
  GOV.5.1 (2026-11-27) un `[x]` sin commitear se re-reconcilia sin reabrirlo; antes había que reabrir `[ ]`,
  reconcile, `[x]`, reconcile.
- Ítem = línea de primer nivel `- [ ] **ID — título.**` con `**` cerrado en la misma línea; el preflight no ve
  sub-ítems con sangría (usar el padre).
- `--scope` del preflight usa globs (`src/dashboard/**`) e incluye `PLAN.md`, `NEXT.md`, `LEDGER.md`, `docs/**` y
  `.orchestos/feature-status.json`, o el cierre exige `**Fuera de scope declarado:**`.
- Tocar `src/run/harness.ts` exige entrada en `LEDGER.md`.

## Gates y tests

- **Cada prueba corre una vez** (Carlos, 2026-11-08: "pasamos más tiempo en pruebas que en código… no quiero que
  se corra 3 veces"). Ejecutor: tests del ítem + su flujo nuevo, sin `test:coverage` ni otros flujos. Cerebro: el
  flujo nuevo **1 vez** + los flujos que cubren los archivos tocados. Pre-push: `tsc`, lint y `test:coverage`. Todos
  los flujos: de noche (`scripts/nightly-ui-gates.ts`, CI.70). Lo rojo de la noche se resuelve a la mañana antes del
  siguiente ítem, con triage: gate desfasado → se arregla el gate (no se abre CI.\* prioritario); producto roto → ítem.
  Al cerrar un cambio de comportamiento, grep de los flujos que lo asumen (CI.86, 2026-11-27: USO.49 rompió
  `qa-negative` sin que nadie lo viera). Mutación nocturna sigue en pausa hasta MUT.1 (cron comentado en
  `mutation-nightly.yml`). Antes: ui-gates y mutación en pausa del 2026-11-22 al 27 (CI.85; marca
  `scripts/nightly-pause.json`). Un flujo que falla una vez y pasa al repetir no se repite tres veces: se abre ítem
  CI con su evidencia. La mutación y los nocturnos se leen al arrancar (startup-guard), no se siguen durante la
  sesión. Antes: el cerebro corría cada flujo nuevo 3 veces (desde ADE.4) y el pre-push 17 flujos + chat.
- Verificar con el comando de CI (`bun run test:coverage`), nunca `bun test` a secas. Flaky bajo carga
  (`chat-sessions`, `context-adapters`): repetir en frío antes de culpar al diff.
- Gate en vivo con home temporal: `bun run gate:evidence -- --label <gate-id> -- <comando>`. Migra la DB durable antes
  de exportar: una migración sin commitear llega a `~/.orchestos/db.sqlite`.
- Capturas de gates (Carlos, 2026-11-05): se miran en el `runDir` (`$TMPDIR/ui-gate-<pid>/`) y, ya verificadas, se
  borran junto con su carpeta. No se versionan imágenes; `.gitignore` las excluye de `docs/done/evidence/`, donde va
  solo el `result.json` o el log. Antes la regla decía "nunca borrar el temporal a mano"; así se juntaron 1938
  carpetas (384 MB) y 50 imágenes versionadas.
- `ui:gate` sin lista de flujos no corre nada (lista nocturna en `scripts/nightly-ui-gates.ts`). Tras tocar flujos:
  `bunx biome lint --only=correctness/noUndeclaredVariables scripts/ui-gate/flows`.
- Flujos: `page.reload` tras registrar el proyecto; ausencia con `ctx.hidden()` o `count() === 0` (`visible()` espera
  15 s); todo `api()` con scope manda `x-orchestos-project-id` o `?project=none` (sin él escribe en este repo); fin de
  turno = `settled` no nulo del turno (`waitTurnSettled`) o del lanzamiento (`waitLaunchSettled`), en
  `scripts/ui-gate/lib.mjs` (RUN.3.3, 2026-11-27; antes: la respuesta de `POST /api/chat`); todo flujo borra lo que
  siembra, y el cerebro lo comprueba con una consulta propia a la DB o la API.
- Un cambio de marco (hooks, gates, harness, arnés de tests) se cierra con `test:coverage` + `bun run nightly:run`
  (todos los flujos), una vez.
- Cambiar un texto que emite el producto (UI, API, CLI, mensajes de error) = `rg "<texto viejo>"` en `src/`,
  `scripts/ui-gate/` y tests; la suite completa la corre el pre-push. Cambiar la forma de una respuesta de API = grepear los fixtures
  `JSON.stringify` de `app/src/api/*.test.ts` (no están tipados).
- Todo arnés con dashboard de prueba pone `ORCHESTOS_CLAUDE_USAGE_LIVE=0`. Los ui-gates recompilan el `dist/`
  compartido que sirve el dashboard real (4242): avisar a Carlos antes de que mire.
- Fixtures de git: `git -c user.name=… -c user.email=… commit`; si el commit lo hace código de producción, identidad
  local en el repo temporal. Fixture que escribe un hook: `mkdirSync('.git/hooks', { recursive: true })` antes.
- Tareas de fixture: `engine: codex` + `executor_model` del roster, nunca `executor: codex`; la tarea debe modificar su
  output. Fin de run = cambia status, `retryCount` o `runId`.
- Literal con forma de clave en un test: construirlo con `.join('')`. Columna nueva de `runs` = migración numerada,
  no `safeAddColumn`.
- Lo que dependa de un binario del sistema va detrás de una sonda inyectable (`ToolchainProbe`).
- macOS no tiene `timeout`: `perl -e 'alarm N; exec @ARGV' …`. Matar procesos por PID, no `pkill -f`.

## Front

- Tailwind: un `\_` dentro de una variante arbitraria va en `String.raw`. `color-mix()` dentro de una propiedad
  personalizada se rebaja al respaldo: tokens derivados como literales por tema; verificar en `dist/main.css`.
- La fuente se cambia en `--font-sans` del `@theme` de `index.css`, no en `body`.
- Gates de color: diferencia de claridad `L*` contra el fondo efectivo del ancestro, con contraprueba que falle; una
  captura mirada sigue siendo obligatoria.
- `Button` de solo icono recibe el icono como hijo; con texto, `leadingIcon={Icono}`.

## Un árbol, un escritor

- `bun run writer-lock status|check` (estado / puedo escribir). Codex interactivo reclama antes de editar con
  `bun run writer-lock claim <nombre>`. El pre-commit rechaza el commit si el candado es de otro. Candado de una
  sesión cerrada: `bun run writer-lock release`; vence solo tras 45 min sin escrituras.

## Invariantes de arquitectura

- QA: con criterios de aceptación, `runQA` devuelve `pass` solo con un resultado por criterio y evidencia literal real
  en el archivo; lo incompleto, malformado o no-objeto falla cerrado. No relajarlo por el mutation score.
  "Falla cerrado" = no aprueba; no es descartar: el rechazo vuelve al agente con el motivo, y un error del propio juez
  no cuenta como defecto del trabajo (USO.70.2, 2026-12-01).
- Roadmap (`docs/roadmaps/`): nunca `verified` sin un comando real y su salida citada; sin evidencia, `known` o
  `missing`. El recorte de `loadRoadmapContext` (12k chars) se muestra como `missing`, nunca en silencio.
  `roadmap check` es determinista: ninguna heurística marca `detected` sin señal real del filesystem o el código.
  Ampliar sus límites a proyectos externos reales espera decisión de Carlos.
- Costo del revisor QA: lo reporta el adaptador en `ChatResponse.usd`; `null` = sin precio → `—`. Nunca ramas de
  precio por marca en `harness.ts`. `knownCost` (`src/run/harness.ts:867`; import en `:38`; antes decía `:835`, 2026-11-10) solo entra si el adaptador no informa
  (`undefined`).
- Skill: un campo de `skills/*.yaml` llega al LLM solo si está en `SkillDef`, `validateSkill()`
  (`src/skills/registry.ts`) y `buildSections()` (`src/skills/targets/_shared.ts`, único renderer; su orden es
  contrato) y, si se crea por el dashboard, en `src/dashboard/prompts/curator.ts`. `validateSkill()` no rechaza
  campos desconocidos: el fallo es contenido muerto, no excepción.
- No correr `orchestos context update`: sobreescribe `AGENTS.md` con una plantilla. `CONTEXT.md` es derivado: las
  invariantes salen de este archivo y del código, nunca de él.
- Seguridad: `L62-001` (migración concurrente) y `L62-002` (provider key persistida antes de validar) siguen
  pendientes; no corregirlos fuera de un ítem (`docs/done/security/security-manual-review.md`).
