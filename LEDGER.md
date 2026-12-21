# LEDGER.md — Responsabilidad de LLMs sobre este repo

Registro append-only. Gobernanza de CÓMO se desarrolla OrchestOS (varios LLMs, distintas
sesiones, tocando el mismo repo) — **no es un feature de OrchestOS-el-producto**, no vive en
`src/`, no tiene superficie en el dashboard. Mismo estatus que PLAN.md/IDEAS.md/DONE.md/CLAUDE.md:
texto plano, versionado en git, legible por humano.

**Propósito**: distinguir tres comportamientos para saber con qué modelo conviene trabajar —
obediencia ciega (aceptable), desviación razonada con argumento sólido (el más valioso), y
desviación silenciosa / regresión (el que rompe reglas sin avisar). No es para castigar, es para
que Carlos tenga su propia base de conocimiento de cómo actúa cada LLM en este proyecto.

Diseño completo, campos y ejemplo → [PLAN.md § Sprint 22 Bloque F, F.1](PLAN.md).
Cuándo es obligatorio agregar una entrada → [PLAN.md § Sprint 22 Bloque F, F.2](PLAN.md) — el gate de
`scripts/pre-commit.sh` lo exige automáticamente cuando el commit toca un archivo listado en
`.claude/protected-rules.json`.
Reporte agregado (tabla por modelo) → `bun run ledger:report` ([PLAN.md § F.3](PLAN.md), pendiente
de implementar).

---


## 2026-07-20 16:53 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: el cambio (Bloque G/G.5) no toca la derivación de `max_tokens`/contextWindow — solo
agrega el import de `opencodeEngine` y una rama `else if (requestedEngine === 'opencode')` a la
selección de executor, más un ajuste de comentario en `shouldSplit()` para excluir también el
nuevo engine 'opencode' del split (mismo motivo ya existente para 'external': el executor no es la
API LLM directa). Cero líneas tocadas en el cálculo de `maxTokens`.
**Reversibilidad/evidencia**: commit de G.5 (feat(Bloque G/G.5): executor opencode (batch), cierra
G.5) — revertible con `git revert`, sin side-effects en datos. 797 tests · 0 fail · `tsc --noEmit`
limpio antes del commit.

---

## 2026-07-27 10:19 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: el cambio (Bloque G/G.3.3) no toca `max_tokens`/contextWindow — agrega
`clearRunSteps(ctx.task.id)` antes de `engine.run()` y pasa `onStep: (event) => insertRunStep(...)`
en el objeto `opts` que ya se le pasaba al engine (junto a `maxTokens`/`maxIterations`, sin
modificar esos dos campos). Cero líneas tocadas en el cálculo de `maxTokens`.
**Reversibilidad/evidencia**: commit de G.3.3 (feat(Bloque G/G.3.3): transporte + UI de cards en
vivo — cierra Bloque G.3) — revertible con `git revert`, sin side-effects en datos (tabla
`run_steps` nueva, no toca `runs`). 813 tests · 0 fail · `tsc --noEmit` limpio antes del commit;
verificado además en vivo contra el dashboard real (ver PLAN.md § G.3.3).

---

## 2026-07-27 11:44 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: el cambio (Bloque G/G.4.2b, nuevo executor `codex.ts`) toca dos puntos de
`harness.ts`: (1) `import { codexEngine }` + una rama `else if (requestedEngine === 'codex')` en
la selección de executor, mismo patrón que ya tenían `external`/`opencode`; (2) `shouldSplit()`
gana `|| task.engine === 'codex'` en su exclusión — mismo motivo ya documentado ahí para
`external`/`opencode` (el executor es un CLI, no la API LLM directa, así que el split por tokens
no aplica). Cero líneas tocadas en la derivación de `maxTokens`/`contextWindow`.
**Reversibilidad/evidencia**: commit de G.4.2b (feat(Bloque G/G.4.2b): ExecutorEngine real para
Codex) — revertible con `git revert`, sin side-effects en datos. 843 tests · 0 fail ·
`tsc --noEmit` limpio antes del commit. Contrato de `codex exec --json` verificado con un probe
real contra un git repo temporal (2026-07-27) antes de codear el parser — no asumido.

---

## 2026-07-28 09:51 America/Guayaquil — codex-gpt-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: el cambio K.2 solo pasa el `checksResults` que el harness ya calculaba a `runQA()`;
no modifica `maxTokens`, `contextWindow` ni la selección del presupuesto de salida. La línea
tocada está en la llamada al QA, después de ejecutar los checks deterministas. Cero líneas tocadas
en la derivación de `maxTokens`.
**Reversibilidad/evidencia**: commit de K.2 (`feat(qa): expose check results to judge`) — revertible
con `git revert`, sin side-effects adicionales en datos. Suite completa: 875 tests · 0 fail ·
`tsc --noEmit` limpio.

---

## 2026-07-28 10:41 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: el cambio K.4b agrega el segundo juez adversarial (`runAdversarialQA()`) entre
`qa.verdict === 'pass'` y `mergeWorktreeBack()`, reusando `qaJudge.model`/`qaJudge.provider` ya
resueltos — no toca `maxTokens`, `contextWindow` ni la selección del presupuesto de salida en
ningún punto. Las líneas nuevas leen `orcheConfig?.adversarialQA`, acumulan tokens del segundo
call en `qa.inputTokens/outputTokens` (para que `qaCost`/`totalCost`, ya existentes, los incluyan)
y downgradean `qa.verdict`/`qa.reason` cuando `REFUTED` — todo aguas abajo de donde `maxTokens` ya
se calculó para el executor. Cero líneas tocadas en esa derivación.
**Reversibilidad/evidencia**: commit de K.4b (`feat(qa): opt-in adversarial second QA judge`) —
revertible con `git revert`; feature opt-in (`orcheConfig.adversarialQA`, default off), cero
side-effects en runs existentes (columnas nuevas `adversarial_verdict`/`adversarial_reason` vía
`safeAddColumn`, NULL para filas previas). 886 tests · 0 fail · `tsc --noEmit` limpio antes del
commit. Gate destrabado con evidencia sintética real (3 tests adversariales en `qa-judge.test.ts`
probando que K.4a deja pasar evidencia literal-pero-engañosa), no por decisión de saltarlo.

---

## 2026-07-29 16:20 America/Guayaquil — codex-gpt-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: M4 agrega el middleware de roadmaps, el bloqueo explícito de toolchains ausentes y la
selección de checks deterministas; todo ocurre antes o después de la derivación existente y no
modifica `maxTokens`, `contextWindow` ni el presupuesto de salida.
**Reversibilidad/evidencia**: commit M4 (`feat: integrate roadmaps into task execution`) — revertible
con `git revert`, sin cambios de datos. `bunx tsc --noEmit` limpio; tests específicos M4/M3/checks:
51 pass, 0 fail.

---

## 2026-08-05 16:57 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: O.3 agrega la resolución de gates transversales (`resolveGates()`) justo antes de
invocar `runQA()` y suma el campo `skill_gates_json` a los `insertRun()` que ya existían después del
veredicto. Las líneas nuevas leen `ctx.task.description` y arman `gatesJson`/`appliedGateSkills` —
no tocan `maxTokens`, `contextWindow`, `resolveQAJudge()` ni la selección del presupuesto de salida
del executor en ningún punto de la función.
**Reversibilidad/evidencia**: commit de O.3 (`feat(skills): O.3 — gates transversales...`) —
revertible con `git revert`; columna nueva `runs.skill_gates_json` vía `safeAddColumn` (NULL para
filas previas, sin backfill ni migración destructiva). 8 tests nuevos en `skill-gates.test.ts`
contra las skills reales del repo (no mocks); `tsc --noEmit` limpio; gate de drift verde antes del
commit.

---

## 2026-08-08 09:42 America/Guayaquil — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: W.1 borra el middleware `tool-policy.ts` (dead code, decisión de Carlos) y quita su
línea `.use(toolPolicy)` de la cadena de enrichment en `harness.ts`. El cambio es remover una
llamada a un middleware que solo seteaba `ctx.allowedTools` (nunca leído por ningún ejecutor) — no
toca `maxTokens`, `contextWindow`, `resolveQAJudge()` ni ningún punto de la derivación del
presupuesto de salida del executor.
**Reversibilidad/evidencia**: commit de W.1 (`chore(run): W.1 — borrar tool-policy.ts dead code...`)
— revertible con `git revert`; sin cambios de esquema ni de datos (el campo `allowedTools` era de
`RunContext` en memoria, nunca persistido). 1111 tests (eran 1117, -6 del middleware borrado) ·
0 fail · `tsc --noEmit` limpio antes del commit.

---

## 2026-08-10 — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: X.2 (IDEAS #33) agrega el refuter opt-in (`orcheConfig.refuterQA`) entre
`qa.verdict === 'fail'` y el bloque de revert/retry, reusando `qaJudge.model`/`qaJudge.provider`
ya resueltos — mismo patrón que K.4b (2026-07-28) en la dirección opuesta. Las líneas nuevas leen
`orcheConfig?.refuterQA`, acumulan tokens del segundo call en `qa.inputTokens/outputTokens` (para
que `qaCost`/`totalCost`, ya existentes, los incluyan) y suben `qa.verdict` a `'pass'` cuando
`REFUTED` — todo aguas abajo de donde `maxTokens` ya se calculó para el executor. Cero líneas
tocadas en esa derivación.
**Reversibilidad/evidencia**: commit de X.1/X.2/X.3 (`feat(qa): X — refuter en el QA loop, opt-in`)
— revertible con `git revert`; feature opt-in (`orcheConfig.refuterQA`, default off), cero
side-effects en runs existentes (columnas nuevas `refuter_verdict`/`refuter_reason` vía
`safeAddColumn`, NULL para filas previas). 1122 tests (eran 1111, +11) · 0 fail · `tsc --noEmit`
limpio antes del commit. Gate X.3 corrido con `harness-refuter-qa.test.ts` (4 tests contra
`runTask()` completo, no `qa.ts` aislado) — sin `OPENROUTER_API_KEY` disponible para un control
pagado real, mismo nivel de rigor que el propio gate de K.4b (ver entrada 2026-07-28).

---

## 2026-08-16 — claude-opus-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: BB.1 cambia SOLO la selección de motor (`requestedEngine`): agrega `executor_mode`
como escalón intermedio de precedencia entre `task.engine` y `executorEngine`, reusando
`resolveExecutorSelection()` que ya existía en `router/engine-cascade.ts`. No toca `maxTokens`,
`contextWindow`, `resolveQAJudge()` ni el presupuesto de salida del executor en ningún punto —
las líneas nuevas leen `orcheConfig.executor_mode` y escriben una línea de log. Deliberadamente
NO fija el modelo (aunque `resolveExecutorSelection` devuelve un `executor_model` sugerido, acá
solo se consume `.engine`): [[feedback-modelo-decision-final-carlos]] manda que el modelo salga de
`orchestos.config.yaml` o de Carlos, nunca de una regla derivada.
**Reversibilidad/evidencia**: commit de BB.1/BB.2 (`fix(config): BB — un solo selector de motor...`)
— revertible con `git revert`; sin cambios de esquema ni de datos. Cambio de comportamiento
acotado y buscado: un proyecto con `executor_mode` fijado ahora corre sus tareas manuales por ese
motor (antes lo ignoraba en silencio — el bug reportado). Proyectos sin `executor_mode`: cero
cambio. 3 tests nuevos de precedencia en `engine-selection.test.ts` (16 pass, 0 fail) + parser
verificado en vivo (acepta `codex`, y un typo ahora avisa por stderr en vez de desaparecer).
`tsc --noEmit` limpio.

---

## 2026-08-17 — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] (PLAN.md § Sprint 22 Bloque E) — `harness.ts` está
protegido por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: CC.D1 renombra `resolveExecutorSelection()` → `resolveAgentSelection()` (mismo import,
misma firma salvo el nombre del primer parámetro: `preferredMode` → `preferredAgent`) y cambia las
dos líneas que leían `orcheConfig?.executor_mode`/`orcheConfig?.executorEngine` para leer
`orcheConfig?.agent`/`orcheConfig?.apiMode` — la consolidación de schema decidida en PLAN.md § CC.D
tras investigar el Agent Client Protocol de Zed (el agente externo, no el orquestador, es dueño de
su selección de modelo). Cero líneas tocadas en `maxTokens`, `contextWindow`, `resolveQAJudge()` ni
el presupuesto de salida del executor — el bloque modificado es exclusivamente la selección de
`requestedEngine`, igual que BB.1 (2026-08-16), del cual esta entrada es la continuación directa
(mismo bloque de código, solo cambia de qué campos de config lee).
**Reversibilidad/evidencia**: commit de CC.D1 (`refactor(config): CC.D1 — consolidar executor_mode
+ executorEngine en agent + apiMode`) — revertible con `git revert`; sin cambios de esquema de
datos (SQLite intacto). `orchestos.config.yaml` con los nombres legacy (`executor_mode`,
`executorEngine`) sigue funcionando sin edición manual vía migración-en-lectura en `config/load.ts`
(`resolveAgent()`/`resolveApiMode()`) — verificado en vivo: el `orchestos.config.yaml` real de este
repo (`executor_mode: cli-claude` + `executorEngine: external`, nunca editado) resuelve
`agent: "claude"` / `apiMode: "single-shot"` vía `GET /api/config`, y el panel Settings → Executor
muestra "Claude CLI" ya seleccionado con el timeout reubicado. El próximo guardado explícito desde
Settings persiste solo los campos nuevos, dejando las claves legacy huérfanas pero inofensivas en
el YAML. Verificación en vivo con Playwright (no solo curl, per
[[feedback-verificar-gates-en-vivo]]): picker de agente muestra las 5 opciones
(`local`/`claude`/`opencode`/`codex`/`api`) con labels traducidos correctamente (no claves crudas),
panel "Executor engine" reducido a 2 opciones (`single-shot`/`agentic`, sin `external`), y el chat
sigue mostrando los 5 niveles reales de esfuerzo de Claude CLI (Low/Medium/High/Extra
high/Max) — sin regresión de CC.1/CC.1b/CC.1c. 1154 tests (eran 1152 antes del fix del último
archivo de test, 0 fail) · `tsc --noEmit` limpio en todo el repo.

---

## 2026-09-01 — claude-sonnet-5

**Regla tocada**: [[feedback-context-no-max-tokens]] — `harness.ts` y `model-catalog.ts` están
protegidos por tocar la derivación de `max_tokens`.
**Clasificación**: RESPETÓ
**Por qué**: H.2.1 adopta Biome como linter/formatter y corrió `biome check --write .` sobre todo
el repo (324 archivos). En ambos archivos el diff es exclusivamente reordenar imports
(`organizeImports`) y reformatear expresiones largas a multilínea (comillas, wraps de línea a
100 cols) — cero líneas de lógica tocadas. Verificado línea por línea: `maxTokens = providerRealCap
> 0 ? Math.min(availableForOutput, providerRealCap) : availableForOutput` en `harness.ts` es
textualmente la misma expresión, solo con salto de línea; `maxOutputTokens: ... ? ... : 0` en
`model-catalog.ts` (el fallback a 0/desconocido que exige la regla) tampoco cambió.
**Reversibilidad/evidencia**: commit de H.2.1 (`feat(harness): adoptar Biome como
linter+formatter`) — revertible con `git revert`; sin cambios de esquema ni de datos. `bunx tsc
--noEmit` ✅ · `bun run test:coverage` ✅ (1174 pass / 0 fail, 2852 expects, 120 archivos;
functions 73.96% ≥ 69%, lines 62.49% ≥ 57%) tras el reformateo, sin regresión.

## 2026-09-23 16:05 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-5.6-luna
**Contexto**: UI.13.2e (Lote L2) — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el diff solo cambia `project_id: null` → `runProjectId` en los 7 `insertRun` y agrega
`runProjectId = _projectId ?? getProject(projectRoot)?.id ?? null` (+ import de `getProject`). Ninguna línea
de `maxTokens`/`contextWindow`/`maxOutputTokensFor` tocada (verificado con `git diff --cached src/run/harness.ts
| grep -i token` → vacío).
**Reversibilidad/evidencia**: commit `feat(UI.13.2e)`, revertible con `git revert`; sin cambio de esquema.
`gate:all` 1533 pass / 0 fail · `ui:gate runs-graph` 16/16 · `ui:gate smoke` 6/6.

## 2026-09-24 10:57 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: CI.4 (Lote L4) — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el diff solo reemplaza la expresión `ctx.task.retry_count > 0 ? ctx.task.retry_reason : undefined` por
`previousFailureForTask(ctx.task)` (misma lógica, movida a `src/run/prompt.ts`) y su import. Ninguna línea de
`maxTokens`/`contextWindow`/`maxOutputTokensFor` tocada (`git diff --cached src/run/harness.ts | grep -i token` → vacío).
**Reversibilidad/evidencia**: commit `fix(CI.4)`, revertible con `git revert`. `test:coverage` 5×1533/0 · `gate:all` verde.

## 2026-10-03 10:52 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: ERP.3 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el diff solo añade `&& effectiveConfig.orchestration?.enabled === true` a la condición del auto-split y
un log cuando se omite por OFF. `maxTokens` se lee igual que antes; ninguna línea que lo derive
(`contextWindow`/`maxOutputTokensFor`) tocada.
**Reversibilidad/evidencia**: commit `feat(ERP.3)`, revertible con `git revert` (migración 19 aditiva).
`test:coverage` 1601/0 · `ui:gate orchestration` 6/6 · `tasks` 13/13 · `project-isolation` 10/10.

## 2026-10-03 19:18 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: I.7.1 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el diff solo cambia el error cuando una tarea con engine CLI no tiene modelo y renombra el provider
de rutas CLI al agente real (`name: routeAgent`). Ninguna línea de `maxTokens`/`contextWindow`/`maxOutputTokensFor`
tocada (`git diff --cached src/run/harness.ts | grep -i token` → vacío).
**Reversibilidad/evidencia**: commit `fix(I.7.1)`, revertible con `git revert`. `test:coverage` 1612/0 ·
`ui:gate model-routing` 18/18 · `auto-flow` 24/26 (rojos = I.7.2).

## 2026-10-04 10:26 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: CX.4 — `src/run/harness.ts` y `src/router/model-catalog.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: en harness solo se propagan `cacheReadTokens`/`cacheWriteTokens` junto a input/output del run; en el
catálogo solo se leen `pricing.input_cache_read`/`input_cache_write`. Ninguna línea de `maxTokens`,
`contextWindow`, `maxOutputTokensFor` ni `knownMaxOutputTokensFor` tocada.
**Reversibilidad/evidencia**: commit `fix(CX.4)`, revertible con `git revert` (migración 20 aditiva).
`test:coverage` 1620/0 · `auto-flow` 26/26 con caché > 0 · `chat-streaming` 15/15 · `codex-live` 14/14.

## 2026-10-04 12:00 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: CX.5 — `src/run/harness.ts` y `src/router/model-catalog.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: harness solo propaga `cliSessionId`; el catálogo suma `schemaVersion`, `priceCacheWrite1h` y el
fetch público sin key. Ninguna línea de `maxTokens`/`contextWindow`/`maxOutputTokensFor`/`knownMaxOutputTokensFor`
tocada (`git diff … | grep -iE "maxTokens|maxOutput|contextWindow"` → vacío).
**Reversibilidad/evidencia**: commit `feat(CX.5)`, revertible (migración 21 aditiva). `test:coverage` 1626/0 ·
Settings → Usage en el dashboard real.

## 2026-10-11 12:11 — claude-opus-5-5 (revisor) · ejecutor Codex gpt-6-luna
**Contexto**: R.8.3 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el harness solo añade `qa_criteria_json` a los dos `insertRun` posteriores al juez y `file_diffs` al
run rechazado por QA. Ninguna línea de `maxTokens`/`contextWindow`/`maxOutputTokensFor`/`knownMaxOutputTokensFor`
tocada (`git diff -- src/run/harness.ts | grep -iE "maxTokens|maxOutput|contextWindow"` → vacío).
**Reversibilidad/evidencia**: commit `feat(R.8.3)`, revertible (migración 22 aditiva). `test:coverage` 1654/0 ·
`qa-negative` 18/18 · `runs-graph` 16/16.

## 2026-10-11 19:11 — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: R.8.5.1 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el harness solo añade `projectRoot` a las tres llamadas que crean clientes de rol (revisor,
orquestador, ejecutor) para que el home aislado del CLI sea el del proyecto y no el del worktree. Ninguna línea de
`maxTokens`/`contextWindow`/`maxOutputTokensFor` tocada (`git diff -- src/run/harness.ts | grep -ciE
"maxTokens|maxOutput|contextWindow"` → 0).
**Reversibilidad/evidencia**: commit `feat(R.8.5.1)`, revertible (sin migración). `test:coverage` 1675/0 ·
`qa-negative` 21/21 · `auto-flow` 31/31 · `restart-mid-run` 28/28.

## 2026-10-13 09:51 — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: ERP.4.8 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el harness solo añade `executor_reply: outcome?.finalText ?? null` a los cuatro `insertRun` de fallo o
bloqueo que ya tienen outcome (contrato, salidas faltantes, check, QA). Ninguna línea de
`maxTokens`/`contextWindow`/`maxOutputTokensFor` tocada (`git diff HEAD -- src/run/harness.ts | grep -ciE
"maxTokens|maxOutput|contextWindow"` → 0).
**Reversibilidad/evidencia**: commit `feat(ERP.4.8)`, revertible (migración 24 aditiva). `test:coverage` 1709/0 ·
`qa-negative` 25/25.

## 2026-10-13 13:17 — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: ERP.4.10 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el harness solo cambia una línea: `ctx.taskClass = t.task_class ?? classifyTask(t.description)`, para
que la clase declarada al crear la tarea gane a la heurística de la descripción. Ninguna línea de
`maxTokens`/`contextWindow`/`maxOutputTokensFor` tocada (`git diff HEAD -- src/run/harness.ts | grep -ciE
"maxTokens|maxOutput|contextWindow"` → 0).
**Reversibilidad/evidencia**: commit `fix(ERP.4.10)`, revertible (campo opcional en `tasks.yaml`, sin migración).
`test:coverage` 1720/0 · `chat-followup-task` 8/8 · `auto-flow` 31/31.

## 2026-10-14 15:10 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet + Codex luna
**Contexto**: LIMP.1 — `src/router/model-catalog.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el único cambio en el archivo es `export interface ModelInfo` → `interface ModelInfo` (tipo sin
consumidor fuera del archivo). `knownMaxOutputTokensFor()` y la derivación de `max_tokens` no se tocan
(`git diff --cached -- src/router/model-catalog.ts` = 1 línea).
**Reversibilidad/evidencia**: commit `refactor(LIMP.1)`, revertible. typecheck verde · `test:coverage` 1770/1 (el 1
es el test del 409 dependiente del host).

## 2026-10-14 16:05 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: DOC.2 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: solo cambia la ruta de un comentario (`docs/diff-review-design.md` → `docs/done/design/diff-review-design.md`).
Ninguna línea de código; `maxTokens`/`contextWindow` intactos (`git diff --cached -U0 -- src/run/harness.ts` = 2 líneas, ambas comentario).
**Reversibilidad/evidencia**: commit `docs(DOC.2)`, revertible. typecheck y lint verdes.

## 2026-10-19 12:25 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: ERP.5.1 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el cambio solo envuelve la llamada a `runQA` en una condición (criterios o gate de revisión) y usa
`qa.model ?? qaJudge.model` para el costo. `maxTokens`/`contextWindow` intactos.
**Reversibilidad/evidencia**: commit `feat(ERP.5.1)`, revertible. typecheck verde · `test:coverage` 1943/0 ·
`ui:gate tasks` 31/31.

## 2026-10-19 12:50 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: ERP.5.2 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: se quitan las ramas adversarial/refutador, sus imports y 4 campos del insert. `maxTokens`/`contextWindow` intactos.
**Reversibilidad/evidencia**: commit `refactor(ERP.5.2)`, revertible. typecheck verde · `test:coverage` 1917/0 ·
ui-gates tasks, qa-negative, model-routing, orchestration en verde.

## 2026-10-19 15:40 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet + Codex luna
**Contexto**: ERP.5.3 — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: se quita `memoryFetch` de la cadena de middlewares y la escritura de `embed_hits`. `maxTokens`/`contextWindow` intactos.
**Reversibilidad/evidencia**: commit `refactor(ERP.5.3)`, revertible. typecheck verde · `test:coverage` 1852/0 · ui-gates runs-graph, project-tabs, smoke, tasks en verde.

## 2026-10-19 16:30 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet + gpt-6-luna
**Contexto**: ERP.5.4 — `src/run/harness.ts`, `src/run/executors/external.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: se quita el gate de auto-split de `harness.ts` y la lectura de `orchestration.enabled` en `external.ts`
(`blockSubagents` queda en `true`, el valor que ya tenía). solo se borran lecturas de `maxTokens` dentro del split; su cálculo y `contextWindow` intactos.
**Reversibilidad/evidencia**: commit `refactor(ERP.5.4)`, revertible. typecheck verde · `test:coverage` 1784/0 ·
ui-gates tasks, model-routing, qa-negative, smoke, project-tabs en verde.

## 2026-10-19 17:30 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet + gpt-6-luna
**Contexto**: ERP.5.5 — `src/run/harness.ts`, `src/run/executors/*` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: se quita la carga de `CONSTITUTION.md` y el parámetro del prompt; ninguna línea de `maxTokens`/`contextWindow`
cambia (`git diff` sin coincidencias).
**Reversibilidad/evidencia**: commit `refactor(ERP.5.5)`, revertible. typecheck verde · `test:coverage` 1774/0 ·
ui-gates project-tabs, tasks, smoke en verde.

## 2026-10-19 18:38 America/Guayaquil — claude-opus-5-5 (revisor) · ejecutor Claude sonnet
**Contexto**: ERP.7.2a — `src/run/harness.ts` ([[feedback-context-no-max-tokens]]).
**Clasificación**: RESPETÓ
**Por qué**: el harness solo guarda el SHA que devuelve `mergeWorktreeBack` en `insertRun`; ninguna línea de
`maxTokens`/`contextWindow` cambia (`git diff` sin coincidencias).
**Reversibilidad/evidencia**: commit `feat(ERP.7.2a)`, revertible. typecheck y lint verdes · `test:coverage` 1783/0.

## 2026-10-20 — Codex · ERP.7.1a

**Regla tocada**: `src/run/harness.ts`, ciclo de ejecución y evidencia por tarea.
**Clasificación**: RESPETÓ.
**Por qué**: capa de aprobación opcional para `supervised`/`auto-edit`, consumida por el adaptador Codex;
reserva el ID antes del executor y lo conserva en la fila final. Limpia solicitudes en `finally`.
No cambia límites de tokens, QA, contrato de salidas ni la ruta sin `approvalMode`/`full`.
**Ejecutado por**: Codex (ejecutor asignado, sin delegación).
**Evidencia**: `docs/done/ERP.7.1a.md` y salidas crudas en `docs/done/evidence/ERP.7.1a/`.

## 2026-10-20 — Codex, ejecutor ERP.7.1c

**Regla tocada**: `src/run/harness.ts`, selección del modo de aprobación por capacidad del ejecutor.
**Clasificación**: RESPETÓ.
**Por qué**: solo se crea la corrida de aprobación cuando el registro declara soporte; los demás ejecutores reciben
`approvalMode: full`. No cambia el cálculo de contexto/maxTokens ni el default de tareas fuera del chat en Codex.
**Evidencia**: gates crudos en `docs/done/evidence/ERP.7.1c/`; sin commit ni edición del plan por el ejecutor.

## 2026-10-20 — Codex, ejecutor ERP.6.2 r2

**Regla tocada**: `src/run/harness.ts`, persistencia del desglose de costo después de QA.
**Clasificación**: RESPETÓ.
**Por qué**: agrega la fila `reviewer` al final del desglose en éxito y fallo de QA; conserva los totales,
la caché del ejecutor y los límites de contexto/maxTokens. `updateRunCost` (`src/db/runs.ts:257`) no tiene
llamadores en el repositorio; no hay sobrescritura posterior a QA por esa función. `ChatResponse`
(`src/providers/openrouter.ts:10`) no declara caché del revisor.
**Evidencia**: tests de suma del desglose con costo no nulo en éxito/fallo y ausencia de revisor omitido;
salidas crudas de gates en `/tmp/ERP.6.2-r2-gates/`. Gate del dashboard real a cargo del cerebro según el spec.
TypeScript, typecheck completo y lint: exit 0; tests tocados: 18/0. `test:coverage`: 1877 pass, 2 skip,
6 fail (adversarial-review ×2, warning de Git en readonly, timeout de runGraph y csrf-origin ×2).

## 2026-10-20 — Codex, ejecutor ERP.6.2 r4

**Regla tocada**: `src/run/harness.ts`, costo y procedencia del revisor.
**Clasificación**: RESPETÓ.
**Por qué**: reutiliza `codexPricingId` del ejecutor cuando el proveedor del revisor es Codex;
`knownCost` calcula una vez el valor compartido por el total y la fila. Sin precio, la fila lleva
`source: 'unknown'` y Runs muestra `—` solo para el revisor. No aparecieron otros
`calcCost(qa.model` ni `calcCost(qaJudge` en `src/`.
**Diagnóstico de pestañas**: una sola instancia en `OrchestSettingsView.tsx:2271`; botón y contenido
usan el mismo estado local. Un remonte también restablecería el contenido a Contract. La captura
es compatible con un fotograma durante `transition: all 150ms` (`index.css:190`); `runs-graph.mjs`
captura tras comprobar filas visibles sin esperar la transición y `shot` llama a `page.screenshot`
sin opciones de animación. Es una hipótesis de artefacto de captura, no una causa confirmada en
navegador; no se modifica el comportamiento de pestañas. Gate en vivo reservado al cerebro por el spec.
**Evidencia**: TypeScript raíz, typecheck completo y lint: exit 0; tests tocados: 20/0, 138 asserts.
Salidas crudas, incluidos los dos errores de tipos de fixtures corregidos de la primera pasada,
en `/tmp/ERP.6.2-r4-*.log`. Sin commit ni edición del plan.
`test:coverage`: exit 1, 1879 pass / 2 skip / 6 fail (adversarial-review ×2 por sandbox,
warning de Git en readonly, timeout de runGraph y csrf-origin ×2 por EADDRINUSE), mismos
nombres de fallos que el reporte de r2; no se corrigen fuera del spec. `runs-graph` no ejecutado.

## 2026-10-22 19:20 — claude sonnet (criterio), ejecutor TCLI.1 · verificado por Opus
**Clasificación**: RESPETÓ.
Registro `task-engines.ts`; harness, auto-route, evals, cascada, `cli.ts`, handlers y schema consultan el registro.
Desvíos menores justificados en el reporte: built-ins con carga diferida (LIMP.3: importar config no abre la DB),
cast temporal en `handlers/tasks.ts` hasta TCLI.2. **Evidencia del cerebro**: typecheck/lint limpios,
`test:coverage` 1971/0, `ui:gate tasks` 31/31 (`TCLI.1-tasks-live`).

## 2026-10-22 19:45 — claude sonnet (criterio), ejecutor TCLI.2 r1+r2 · verificado por Opus
**Clasificación**: RESPETÓ.
r1: tipos abiertos, `executor-modes` desde `KNOWN_CLIS` con `taskEngine`, filtro del rol Ejecutor, `load.ts`/`App.tsx`.
r2: `session` por modo y filtro del modal; arreglo del mock de timeout de codex/opencode. Desvíos aceptados: orden de
modos de `KNOWN_CLIS`; test legacy con `gemini` inalcanzable. r2 se intentó primero con Codex (`mecanico`): sin
`AGENT_WRITER_TOKEN`, no escribió. **Evidencia del cerebro**: typecheck/lint/fidelity limpios, `test:coverage` 1976/0,
`TCLI.2-live` tasks 31/31, chat-roles 10/10, chat-continuity 8/8.


## 2026-10-22 — Codex, ejecutor TRUST.2

**Regla tocada**: `src/run/harness.ts`, archivo protegido por el cálculo de contexto/max_tokens.
**Clasificación**: RESPETÓ.
**Por qué**: sin cambiar contexto, checks, juez ni reintentos, registra `skipped` cuando no corre el juez y propaga el veredicto real; el log deja de afirmar `QA:pass` en ese camino.
**Reversibilidad/evidencia**: diff de TRUST.2 y gates entregados al cerebro; sin commit del ejecutor.

## 2026-10-22 — Codex, ejecutor TRUST.1

**Regla tocada**: `src/run/harness.ts`, archivo protegido.
**Clasificación**: RESPETÓ.
**Por qué**: propaga salida medida del check y marca opinión del juez en retryReason, sin cambiar contexto, política de reintentos, checks ni runs.result.
**Reversibilidad/evidencia**: diff y salidas crudas de gates entregados al cerebro; sin commit del ejecutor.

## 2026-10-22 — Codex, ejecutor TRUST.4

**Regla tocada**: `src/run/harness.ts`, archivo protegido.
**Clasificación**: RESPETÓ.
**Por qué**: solo añade `executor_reply: outcome?.finalText ?? null` a los tres `insertRun` que no lo pasaban (éxito, excepción, fallo previo a checks), igual que los otros cuatro; sin cambiar contexto, checks, juez ni reintentos.
**Reversibilidad/evidencia**: diff de TRUST.4, `harness-executor-reply` 4/4 con contraprueba contra HEAD; entrada escrita por el cerebro (el ejecutor no la añadió).

## 2026-10-23 — codex gpt-6.1-sol · TRUST.7

**Regla tocada**: `src/run/harness.ts`, registro del commit aplicado.
**Clasificación**: RESPETÓ.
**Por qué**: persiste la base del merge tomada bajo el mismo candado, para deshacer todos los commits del run. No cambia tokens, QA ni permisos.
**Reversibilidad/evidencia**: migración 31 aditiva, sin backfill inventado; tests de undo con dos commits y hook que impide el commit. Logs y gates entregados al cerebro.


## 2026-11-05 — Codex, ejecutor RUN.2

**Regla tocada**: `src/run/harness.ts`, protegido por la derivación de contexto/max_tokens.
**Clasificación**: RESPETÓ.
**Por qué**: captura únicamente el error de `insertRunStep` en `onStep` y registra `task_id`, tipo y error;
no modifica contexto, max_tokens, checks, QA ni reintentos.
**Reversibilidad/evidencia**: diff RUN.2 sin commit; test en `src/__tests__/harness-engine-persistence.test.ts`
inyecta un fallo de INSERT, verifica el log y comprueba la corrida terminada y el paso posterior persistido.

---

## 2026-11-06 — Codex (ejecutor SK.1)

**Regla tocada**: `src/run/harness.ts`, resolución de skills para QA por proyecto.
**Clasificación**: RESPETÓ
**Por qué**: `resolveGates` recibe `projectRoot` para filtrar las skills de biblioteca con la activación
persistida del proyecto que ejecuta la tarea. No cambia precios, límites de contexto ni veredictos de QA.
**Reversibilidad/evidencia**: cambio de un argumento; pruebas y gates registrados en
`docs/done/evidence/SK.1-live.json`. Sin commit por instrucción del usuario.

---

## 2026-11-06 — Codex (ejecutor SK.2)

**Regla tocada**: `src/run/harness.ts`, persistencia de skills de fase.
**Clasificación**: RESPETÓ
**Por qué**: añade `phase_skills_json` a los siete registros de run, desde `ctx.phaseSkills`.
No altera precios, max_tokens, decisiones de QA ni la elección de la skill principal.
**Reversibilidad/evidencia**: diff SK.2 sin commit; gates y resultados en
`docs/done/evidence/SK.2-live.json`. Sin commit por instrucción del usuario.

---

## 2026-11-07 — Codex (ejecutor SK.3)

**Regla tocada**: `src/run/harness.ts`, revisión y gate de seguridad por perfil global.
**Clasificación**: RESPETÓ
**Por qué**: con `codes: false` fuerza el revisor y añade `security-audit` desde el catálogo instalado,
sin exigir activación por proyecto; registra la ausencia de la skill. La lectura del perfil es inyectable.
No cambia `resolveGates`, `resolvePhaseSkills`, los límites de contexto ni el contrato de QA.
**Reversibilidad/evidencia**: diff SK.3 sin commit; pruebas del harness verifican revisión sin criterios,
instrucciones de seguridad y persistencia de `skill_gates_json`. Typecheck, lint, test:coverage y
Playwright `user-profile` (8/8) pasan; resultados en `docs/done/evidence/SK.3-live.json`.

---

## 2026-11-08 — Codex (ejecutor ADE.10)

**Regla tocada**: `src/run/harness.ts`, creación del sandbox por tarea.
**Clasificación**: RESPETÓ
**Por qué**: la rama configurada se resuelve en `resolveSandboxMode`; el harness pasa el script local de
setup a `createWorktree`, sin cambiar la derivación de contexto/max_tokens ni el contrato de QA. El merge
avanza la base configurada sin cambiar la rama checkout del usuario.
**Reversibilidad/evidencia**: diff ADE.10 sin commit; integración del harness con proveedor simulado,
worktree real, setup, checks y merge a `develop` con `main` intacta; tests de limpieza ante fallo y timeout.
Typecheck, lint completo y Playwright `project-settings project-tabs tasks settings-pages` pasan.
Resultados: `docs/done/evidence/ADE.10-live.json`.

---

## 2026-11-09 — Codex (ejecutor CI.74)

**Regla tocada**: archivos protegidos (`src/run/*`, `src/router/*`, entre otros) solo en forma: imports `node:`,
plantillas de texto, `?.` equivalente, claves literales, radix, imports sin uso.
**Clasificación**: RESPETÓ
**Por qué**: fixes de Biome limitados por regla (`--only`); ninguna lógica, contrato ni derivación cambia.
**Reversibilidad/evidencia**: diff CI.74 revisado por el cerebro (solo forma); `typecheck` y `lint` exit 0; suite
completa en el pre-push.

---

## 2026-11-10 — Codex (ejecutor AUD.1)

**Regla tocada**: `src/run/harness.ts`, puerta del contrato antes de checks y QA.
**Clasificación**: RESPETÓ
**Por qué**: comprueba cambios del worktree contra su punto de bifurcación, incluidos borrados y rutas
commiteadas; el merge recibe los outputs declarados. No cambia la derivación de contexto/max_tokens,
`enforceContract`, los cuatro ejecutores ni el contrato de QA.
**Reversibilidad/evidencia**: diff AUD.1 sin commit; repositorios temporales reales verifican rechazo de
borrados y commits no declarados, exclusión de tooling y staging ajenos, rutas con espacios/no ASCII,
escritura posterior al contrato y limpieza del punto de bifurcación. Resultados y comandos en
`docs/done/evidence/AUD.1-live.json`. Revisión independiente pendiente del cerebro.

Corrida anterior: 2504 pass / 1 fail ante `projects-settings.test.ts:152`; la cuarta ampliación
del spec permite artefactos del setup sin commitear. Se aplicó sin cambiar esa aserción.
Contraprueba de continuidad: `readWorktreeDiff` incluye `.setup-ran` en los archivos de los
ejecutores CLI y `enforceContract` lo rechaza antes de la nueva puerta. Se detuvo la implementación
sin elegir una excepción adicional no definida en el spec. Salida cruda y gates en la evidencia JSON.
Gates de continuidad: TypeScript y lint exit 0 (282 avisos existentes); suite completa fuera del
sandbox: 2507 pass, 0 fail; cobertura funciones 79,87 %, líneas 66,78 %. AUD.1 sigue abierto por
el caso de setup con ejecutores CLI no cubierto por el spec; revisión independiente pendiente.

Quinta ampliación del spec: se persisten los artefactos del setup en la config de la rama y
`readWorktreeDiff` los excluye salvo output declarado. Un test nuevo con git real cubre lectura,
ruta con espacios, inclusión explícita y limpieza de esa config; resuelve la contraprueba anterior
sin tocar `enforceContract` ni los ejecutores. Gates y salida cruda de esta continuación en
`docs/done/evidence/AUD.1-live.json`; revisión independiente pendiente del cerebro.
Gates finales de la quinta ampliación: TypeScript y lint exit 0 (282 avisos existentes);
suite completa fuera del sandbox: 2508 pass, 0 fail, 10521 aserciones; cobertura funciones
79,87 %, líneas 66,80 %. Sin commit ni cambios en el plan; revisión independiente pendiente.

## 2026-11-10 — Codex (ejecutor AUD.3), revisado por Claude Opus 5.5

**Regla tocada**: `src/run/harness.ts`, `catch` general de `runTask`.
**Clasificación**: RESPETÓ
**Por qué**: solo añade la fila `failed` del catch general (y la marca `runInserted` tras los `insertRun`
existentes). No toca la derivación de contexto/max_tokens ni ningún camino de fallo con fila propia.


## 2026-11-11 — Codex (ejecutor AUD.4)

**Regla tocada**: `src/run/harness.ts`, clasificación persistida de fallos.
**Clasificación**: RESPETÓ
**Por qué**: añade `failure_kind` a los siete caminos fallidos existentes; el éxito conserva null.
No modifica la derivación de contexto/max_tokens, los detalles del error ni el contrato de QA.


## 2026-11-11 — Codex (ejecutor AUD.19)

**Regla tocada**: `src/run/harness.ts`, persistencia de pasos del ejecutor.
**Clasificación**: RESPETÓ
**Por qué**: pasa `runProjectId` a la limpieza e inserción de pasos para aislar tareas con el mismo ID.
No modifica contexto/max_tokens, el contrato de QA ni la ejecución de los pasos.


## 2026-11-12 — Codex (ejecutor AUD.21)

**Regla tocada**: `src/run/harness.ts`, protegido por la derivación de `max_tokens`.
**Clasificación**: RESPETÓ.
**Por qué**: AUD.21 evita resolver sandbox y crear worktree en `dryRun`; conserva el cálculo de
`maxTokens`, `contextWindow` y la selección de presupuestos sin cambios.
**Reversibilidad/evidencia**: diff de AUD.21 y test `dryRun creates neither a worktree nor the setup
marker, even on a dirty repo` en `src/__tests__/aud21-task-execution.test.ts`; `bunx tsc --noEmit` y
`bun run lint` con exit 0; `bun run test:coverage`: 2672 pass, 0 fail. Evidencia:
`docs/done/evidence/AUD.21-live.json` (el gate en vivo queda al cerebro según el spec).

## 2026-11-13 — gpt-6.1-sol (ejecutor AUD.17), revisado por claude-opus-5-5

**Regla tocada**: `src/router/model-catalog.ts`, protegido por `[[feedback-context-no-max-tokens]]`.
**Clasificación**: RESPETÓ.
**Por qué**: AUD.17 solo trata los precios negativos de OpenRouter (`"-1"` = precio variable) como
desconocidos: `priceIn`/`priceOut` = 0 y `priceCache*` omitidos. No toca `knownMaxOutputTokensFor()`,
`contextLength` ni la derivación de `max_tokens`.
**Reversibilidad/evidencia**: test de precio negativo en `src/__tests__/model-catalog.test.ts`;
`bun run test:coverage` 2854 pass, 0 fail; `docs/done/evidence/AUD.17-live.json`.


## 2026-11-13 — Codex (ejecutor LRN.1a)

**Regla tocada**: `src/run/harness.ts`, persistencia de runs.
**Clasificación**: RESPETÓ.
**Por qué**: persiste los IDs de lecciones seleccionadas por el middleware en cada salida que crea
un run; conserva la derivación de contexto/max_tokens y el contrato de QA.

---

## 2026-11-17 11:27 America/Guayaquil — gpt-6-luna (ejecutor CHK.1 lote 2), revisado por claude-opus-5-5

**Regla tocada**: [[feedback-context-no-max-tokens]] — `src/run/harness.ts` y `src/router/model-catalog.ts`.
**Clasificación**: RESPETÓ.
**Por qué**: solo cambia la palabra del nombre propio por `User` en dos comentarios (regla 15 de CHK.1); word-diff
de `src/` confirma que no cambia código. La derivación de `max_tokens` queda intacta.

## 2026-11-28 — Codex (ejecutor USO.52)

**Regla tocada**: `src/run/harness.ts`, comprobación de outputs y persistencia del commit parcial.
**Clasificación**: RESPETÓ.
**Por qué**: reconoce outputs conservados por runs `output_missing` de la misma tarea/proyecto solo si
siguen existiendo, y guarda los SHA del merge parcial. No cambia los demás caminos de fallo, el
contrato de QA ni la derivación de contexto/max_tokens.

## 2026-11-29 — Codex (ejecutor USO.60)

**Regla tocada**: `src/run/harness.ts`, archivos enviados al juez QA.
**Clasificación**: RESPETÓ.
**Por qué**: añade a QA los outputs preservados de intentos `output_missing` que siguen existiendo;
lo escrito en el intento actual prevalece. No cambia el contrato ni la derivación de contexto/max_tokens.

## 2026-11-30 — Codex (ejecutor USO.61-A)

**Regla tocada**: `src/run/harness.ts`, contrato de outputs y archivos enviados al juez QA.
**Clasificación**: OVERRIDE-PEDIDO-POR-CARLOS (spec USO.61-A).
**Por qué**: los declarados orientan; el conjunto efectivo añade lo escrito, excluye artefactos de build
no declarados y bloquea rutas protegidas. Los snapshots cubren las rutas nuevas desde el fork point;
QA recibe los declarados no tocados. `allowed_outputs` conserva la declaración original. No cambia
reintentos, sesión CLI ni revert por fallo de QA/checks (USO.61-B).

## 2026-11-30 — Codex (ejecutor USO.61-A3)

**Regla tocada**: `src/run/harness.ts`, snapshots de outputs extra y borrados efectivos.
**Clasificación**: OVERRIDE-PEDIDO-POR-CARLOS (spec USO.61-A3).
**Por qué**: captura bytes originales desde fork point/HEAD para rollback en cwd y diffs binarios;
incorpora borrados filtrados al merge y los comunica a QA. Sin git no restaura extras sin original.


## 2026-11-30 — Codex (ejecutor USO.61-B)

**Regla tocada**: [[feedback-context-no-max-tokens]] — `src/run/harness.ts`.
**Clasificación**: RESPETÓ.
**Por qué**: USO.61-B conserva el worktree tras fallo de checks o QA, reabre el intento y devuelve
`resume` para persistirlo con el reintento. No cambia la derivación de `maxTokens`, el presupuesto
ni el prompt del juez. Fuente: `docs/specs/USO.61-B.md`.
**Reversibilidad/evidencia**: diff sin commit; tests y gates se entregan al cerebro para verificación.


## 2026-11-30 — Codex (ejecutor USO.61-B2)

**Regla tocada**: `src/run/harness.ts`, reapertura y conservación del worktree.
**Clasificación**: RESPETÓ.
**Por qué**: persiste la base original en `resume.base` y mantiene el resume vigente en retornos
que no consumen ni limpian el worktree. No cambia el presupuesto de contexto ni sus límites.
**Fuente**: `docs/specs/USO.61-B2.md`.

## 2026-12-01 — Codex (ejecutor USO.61.3)

**Regla tocada**: `src/run/harness.ts`, conflicto de merge y conservación del reintento.
**Clasificación**: RESPETÓ.
**Por qué**: devuelve el conflicto al agente con el worktree y la sesión conservados; bloquea checks y QA
si quedan marcadores. No cambia presupuesto ni prompt del juez.
**Fuente**: `docs/specs/USO.61.3.md`.


## 2026-12-01 — Codex (ejecutor USO.70.1)

**Regla tocada**: `src/run/harness.ts`, conservación de intentos ante fallo.
**Clasificación**: RESPETÓ.
**Por qué**: retiene el worktree con cambios en todas las salidas de fallo; antes de restaurar por checks o QA,
guarda los archivos rechazados en `.orchestos/attempts/<runId>/` y devuelve su ubicación.
No cambia presupuestos, rutas protegidas, estados ni límites de reintentos.
**Fuente**: `docs/specs/USO.70.1.md`.


## 2026-12-01 — Codex (ejecutor USO.70.2)

**Regla tocada**: `src/run/harness.ts`, error del juez QA y toolchain ausente.
**Clasificación**: RESPETÓ.
**Por qué**: una excepción del juez devuelve `pending`, conserva el intento y no suma reintentos;
la falta de toolchain se transmite como checks missing en contexto sin detener al ejecutor.
Un veredicto QA real sigue su flujo existente. Outputs efectivos incluyen cambios extra del motor API.
**Fuente**: `docs/specs/USO.70.2.md`.


## 2026-12-02 — Codex (ejecutor USO.70.3)

**Regla tocada**: `src/run/harness.ts`, interrupción y conservación de intentos.
**Clasificación**: RESPETÓ.
**Por qué**: pausa límites, contexto, agotamiento y errores del juez; registra el worktree al crearlo.
El motor API guarda un manifiesto antes de restaurar y reanuda sin sobrescribir ediciones del usuario.
**Fuente**: `docs/specs/USO.70.3.md`.

## 2026-12-02 — Codex (ejecutor USO.72)

**Regla tocada**: `src/run/harness.ts`, outputs declarados faltantes.
**Clasificación**: RESPETÓ.
**Por qué**: un output literal faltante provoca un reintento; en intentos posteriores se entrega
con aviso antepuesto al resultado, conservando checks y QA. El caso de cero escrituras no cambia.
**Fuente**: `docs/specs/USO.72.md`.


## 2026-12-03 — Codex (ejecutor LRN.3)

**Regla tocada**: `src/run/harness.ts`, observación de instincts tras QA.
**Clasificación**: RESPETÓ.
**Por qué**: registra un resultado solo tras persistir un veredicto QA real, incluso si devuelve retry o paused;
los fallos sin veredicto del juez no alteran la confianza y los ids vacíos no generan observaciones.
**Fuente**: `docs/specs/LRN.3.md`.

## 2026-12-08 — Codex (ejecutor MET.1.1)

**Regla tocada**: `src/run/harness.ts`, procedencia del ejecutor en `roles_json`.
**Clasificación**: RESPETÓ.
**Por qué**: guarda el ejecutor efectivo, su procedencia y el rol configurado sin cambiar la ruta ni bloquearla.
**Fuente**: `docs/specs/MET.1.1.md`.

## 2026-12-09 — Codex (ejecutor VER.1.1)

**Regla tocada**: `src/run/harness.ts`, checks del producto web.
**Clasificación**: RESPETÓ.
**Por qué**: añade verificación web después de los checks existentes, incluso los declarados;
los errores vuelven por el mismo camino de reintento con el trabajo conservado.
**Fuente**: `docs/specs/VER.1.1.md`.

## 2026-12-10 — Codex (ejecutor NORTE.2.8)

**Regla tocada**: `src/run/harness.ts`, archivos excluidos de la tarea.
**Clasificación**: RESPETÓ.
**Por qué**: una tarea que parte de la foto del árbol incluye los cambios de Dev; su tarjeta no los registra como excluidos.
**Fuente**: `docs/specs/NORTE.2.8.md`.

## 2026-12-14 America/Guayaquil — Codex

**Regla tocada**: `src/run/harness.ts` · NORTE.2.6.
**Clasificación**: RESPETÓ.
**Por qué**: el harness deja de pasar el timeout de configuración al ejecutor. El revisor conserva su configuración mediante `roleClient`.
**Reversibilidad/evidencia**: el cambio del harness se limita al paso de esa opción.

## 2026-12-15 America/Guayaquil — Codex (ejecutor NORTE.2.6b.1)

**Regla tocada**: `src/run/harness.ts`, persistencia de tareas pausadas.
**Clasificación**: RESPETÓ.
**Por qué**: el registro de la pausa o del fallo durante la recuperación conserva el uso que confirmaron los intentos.
**Fuente**: `docs/done/specs/NORTE.2.6b.md`, decisión 5.

## 2026-12-16 America/Guayaquil — Codex (ejecutor USO.70.4)

**Regla tocada**: `src/run/harness.ts`, persistencia y reporte de costo.
**Clasificación**: RESPETÓ.
**Por qué**: el harness propaga la bandera de costo desconocido de Codex a SQLite y al resultado
de la tarea. El gasto de QA medido se conserva en el subtotal.
Si un reintento de Codex falla con uso recuperado sin precio, la fila y el resultado también
conservan la bandera.
**Fuente**: `docs/specs/USO.70.4.md`.

## 2026-12-16 America/Guayaquil — Codex (ejecutor VER.3.2)

**Regla tocada**: `src/run/harness.ts`, evidencia de verificación web.
**Clasificación**: RESPETÓ.
**Por qué**: vincula las capturas del intento al registro del run y las pasa al juez visual.
**Fuente**: `docs/specs/VER.3.2.md`.

## 2026-12-17 America/Guayaquil — Codex (ejecutor VER.2-B)

**Regla tocada**: `src/run/harness.ts`, verificación de outputs e integridad.
**Clasificación**: RESPETÓ.
**Por qué**: los outputs literales faltantes generan un aviso. Las señales de integridad pueden
pedir una corrección en sesión y quedan registradas junto al resultado de checks y revisión.
**Fuente**: `docs/specs/VER.2.md`, decisiones D1–D3.

## 2026-12-17 America/Guayaquil — Codex (ejecutor VER.5.1)

**Regla tocada**: `src/run/harness.ts`, selección de páginas e integridad.
**Clasificación**: RESPETÓ.
**Por qué**: la sonda web usa los HTML servidos que declara la tarea. La señal de líneas largas
en archivos nuevos toma en cuenta el estilo de los archivos rastreados antes del intento.
**Fuente**: `docs/specs/VER.5.1.md`, apartados (a), (b) y (d).

## 2026-12-17 America/Guayaquil — Codex (ejecutor VER.5.2)

**Regla tocada**: `src/run/harness.ts`, verificación al relanzar.
**Clasificación**: RESPETÓ.
**Por qué**: verifica el trabajo preservado con los checks y el juez habituales. Un rechazo conserva
el worktree y el motivo para el siguiente intento sin incrementar el contador (INS-2026-042).
**Fuente**: `docs/specs/VER.5.2.md`.

## 2026-12-18 America/Guayaquil — Codex (ejecutor USO.93.3)

**Regla tocada**: `src/run/harness.ts`, clasificación de fallos de verificación.
**Clasificación**: RESPETÓ.
**Por qué**: una verificación indisponible conserva el intento y entrega su motivo al orquestador
sin incrementar el contador. Un fallo comprobado conserva la prioridad.
**Fuente**: `docs/specs/USO.93.3-spec.md` e INS-2026-042.

## 2026-12-18 America/Guayaquil — Codex (ejecutor USO.93.4)

**Regla tocada**: `src/run/harness.ts`, integración del resultado de QA.
**Clasificación**: RESPETÓ.
**Por qué**: vuelve a ejecutar los checks sobre la base actualizada y conserva el intento si
el resultado falla o la integración tocaría un archivo con cambios del usuario.
**Fuente**: `docs/specs/USO.93.4-spec.md`. Contrapruebas según INS-2026-027.

**Ronda 2**: el commit recoge las salidas de los checks repetidos y la aprobación con foto se
pausa cuando cambia la base, conservando la foto y el trabajo aprobado.

**Ronda 3**: los checks repetidos conservan los archivos de setup sin versionar y el historial
lee las salidas del commit integrado.

## 2026-12-18 America/Guayaquil — Codex (ejecutor NAT)

**Regla tocada**: `src/run/harness.ts`, selección del ejecutor.
**Clasificación**: RESPETÓ.
**Por qué**: comprueba las capacidades declaradas antes de lanzar el ejecutor y usa la ruta
existente para persistir un fallo de selección.
**Fuente**: `docs/specs/NAT-reparto-capacidad.md`.

## 2026-12-20 17:46 America/Guayaquil — Codex

**Regla tocada**: AGENTS.md § PLAN.md y su DB, registro obligatorio de cambios en `harness.ts`.

**Clasificación**: RESPETÓ

**Por qué**: USO.93.4 comparte los checks de integración entre la aprobación del harness y Apply.

## 2026-12-21 11:05 America/Guayaquil — Codex

**Regla tocada**: presupuesto de intentos del arnés (NAT.5.1).
**Clasificación**: RESPETÓ
**Por qué**: los fallos del CLI, del fork point, del juez y del navegador conservan el intento al pausar. El grafo conserva el contador ante 429. Los checks de producto y los rechazos válidos del juez siguen cobrando.

## 2026-12-21 13:25 America/Guayaquil — Codex

**Regla tocada**: presupuesto de intentos del arnés (NAT.5.3).
**Clasificación**: RESPETÓ
**Por qué**: los avisos de integridad quedan registrados y dejan paso a checks y QA. Una base movida conserva el trabajo para Apply sin cobrar un intento.

## 2026-12-21 America/Guayaquil — Codex

**Regla tocada**: registro obligatorio de cambios en `src/run/harness.ts`.
**Clasificación**: RESPETÓ
**Por qué**: NORTE.2.17 pasa el pedido original de la tarea al revisor.
**Fuente**: `docs/specs/NORTE.2.17.md`.
