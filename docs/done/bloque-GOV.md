<a id="plan-orden-gov-1"></a>
- [x] **GOV.1 — 🧠 Protocolo universal y verificable para cualquier LLM.** (2026-08-17) Una sola fuente de
  verdad define el orden obligatorio antes de editar, los límites de alcance, los gates por tipo
  de cambio y qué hacer cuando falta evidencia. `AGENTS.md` y `CLAUDE.md` deben apuntar al mismo
  protocolo; un preflight debe validar ítem abierto + hooks sin drift; pre-commit debe impedir
  cerrar cambios de dashboard/configuración sin evidencia explícita de navegador real. El gate
  debe distinguir con honestidad lo mecánicamente verificable de lo que sigue requiriendo criterio.

  **Implementado:** `docs/agent-work-protocol.md` es la fuente común; `AGENTS.md`/`CLAUDE.md`
  obligan a ejecutar `bun run agent:preflight -- --item <ID> --agent <nombre>`; el preflight
  valida ítem abierto, muestra cambios ajenos y bloquea hooks ausentes/con drift usando
  `git rev-parse --git-path hooks` (portable a worktrees). `agent:live-gate` bloquea commits que
  toquen dashboard/config sin un `[x]` y una línea `Gate en vivo:` con navegador/browser/Playwright
  en el diff staged de `PLAN.md`. El protocolo declara honestamente que el hook verifica que la
  evidencia esté documentada, no que sea verdadera: observar el flujo sigue siendo gate humano/LLM.

  **Evidencia:** `bun run agent:preflight -- --item GOV.1 --agent codex` ✅; `bun run hooks:check`
  ✅; `bunx tsc --noEmit` ✅; `bun test scripts/agent-governance.test.ts` (3 pass) ✅;
  `bun run test:coverage` (1157 pass, 0 fail) ✅. `bun run security:gate` llegó al audit y bloqueó
  por dos vulnerabilidades transitivas preexistentes; quedan registradas en GOV.2, no ocultas ni
  corregidas fuera de alcance. Insight decisivo: `INS-2026-005`; `INS-2026-004` evitó confundir
  coverage con capacidad real de detectar regresiones.

<a id="plan-orden-gov-2"></a>
- [x] **GOV.2 — 🔍 Resolver audit de dependencias high sin actualización ciega.** (2026-08-17) Hallazgo del gate
  GOV.1: `bun audit` reporta `fast-uri >=3.0.0 <3.1.5` vía Stryker/Ajv y
  `brace-expansion >=4.0.0 <5.0.9` vía Stryker/minimatch y glob/minimatch. Evaluar actualización
  compatible y correr suite + mutation shards relevantes; no usar `bun update --latest` a ciegas.

  **Resolución mínima:** no se actualizaron Stryker, Ajv, Glob ni Minimatch. `package.json` fija
  overrides de `fast-uri: 3.1.5` y `brace-expansion: 5.0.9`; ambos permanecen dentro de los rangos
  que sus padres ya aceptaban (`ajv@8.18.0` → `fast-uri ^3.0.1`; `minimatch@10.2.5` →
  `brace-expansion ^5.0.5`). `bun.lock` confirma únicamente esos dos saltos de parche. Advisories
  cerrados: `GHSA-7p8r-x3mc-p8w7` y `GHSA-rgw5-rvv9-x895`.

  **Evidencia:** `bun pm ls --all` → `fast-uri@3.1.5`/`brace-expansion@5.0.9`; `bun audit
  --audit-level high` ✅; `bunx tsc --noEmit` ✅; `bun run test:coverage` (1157 pass, 0 fail) ✅;
  `bun run security:gate` completo ✅; `bun run mutation:qa` arrancó Stryker, ejecutó 429 mutantes
  y terminó en 4m01s con score 46.79% ✅. La fuente primaria (GitHub Advisory Database) y el
  registry npm confirman las primeras versiones corregidas. Insight aplicado: `INS-2026-005` —
  cambio acotado, sin actualización multi-capa.

<a id="plan-orden-gov-3"></a>
- [x] **GOV.3 — 🔍 Evaluar advisory moderate de `qs` sin mezclar alcance.** (2026-08-17) El audit total posterior
  a GOV.2 conserva `GHSA-q8mj-m7cp-5q26`: `qs@6.15.1` llega fijado exactamente por
  `typed-rest-client@2.3.1` dentro de Stryker. No bloquea `security:gate` (`high+`), pero debe
  evaluarse por separado antes de forzar un override sobre una dependencia con versión exacta.

  **Resolución mínima:** `package.json` añade `qs: 6.15.3` a los overrides existentes. Se conserva
  `@stryker-mutator/core@9.6.1` y `typed-rest-client@2.3.1`: actualizar este último a `3.x` rompería
  el rango `~2.3.0` declarado por Stryker y ampliaría el alcance. `bun.lock` cambia únicamente
  `qs 6.15.1 → 6.15.3`, sus dependencias internas (`side-channel ^1.1.1` y
  `es-define-property ^1.0.1`) y el registro del override. El override corrige la resolución de este
  repositorio, pero no modifica el manifest upstream de `typed-rest-client`; debe reevaluarse al
  actualizar Stryker o cuando ese cliente publique/adopte una versión compatible sin el pin vulnerable.

  **Evidencia:** `bun run agent:preflight -- --item GOV.3 --agent codex` ✅; baseline
  `bunx tsc --noEmit` ✅; `bun pm ls --all` → `typed-rest-client@2.3.1` y `qs@6.15.3`; `bun audit`
  → cero vulnerabilidades ✅; `bun run security:gate` completo (1157 pass, 0 fail, audit limpio) ✅;
  `bun run mutation:qa` ejecutó el consumidor real Stryker, 429 mutantes en 4m00s, score 46.79% ✅.
  Knowledge radar: sin insights aplicables; no se promovió ni inventó conocimiento.

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **GOV.5 — Cerrar un ítem cuesta más que hacerlo.** (GO de Carlos 2026-11-27) Evidencia de 2026-11-26: cerrar
  USO.49 tomó ~6 intentos de commit (`plan:render` exige `plan:reconcile`, y tras cerrar hay que reabrir/recerrar
  para cambiar texto; `agent:live-gate` exige ruta en la misma línea de "Gate en vivo:" con navegador/Playwright;
  provenance exige `Spec:` al final exacto de línea; preflight rechaza ítems fuera del plan; el hook niega al cerebro
  un fix de una línea en `scripts/`/`src/`). Alcance: `analizar` mide qué hook atrapó un error real y cuál solo frenó;
  propuesta a Carlos (un comando de cierre + poda) antes de tocar hooks.
  2026-11-27: análisis en `docs/done/specs/GOV.5-analisis.md`; GO de Carlos a la propuesta. Se ejecuta en GOV.5.1 (podas)
  y GOV.5.2 (`item:close`). Se quedan secretos, tsc, candado, evidencia real y `plan:render --check`.
  Sin delegación: padre; hijos GOV.5.1 y GOV.5.2 cerrados.
- [x] **GOV.5.1 — Podas de los controles de cierre.** (GO de Carlos 2026-11-27) Cierre pendiente idempotente (editar
  un ítem recién cerrado sin reabrir), `Spec:` en cualquier lugar de la línea de procedencia, evidencia en vivo por
  cada ítem cerrado (no `.some()`) y en cualquier línea del cierre, preflight sin ítem para diagnóstico, Biome
  formatea las rutas staged, `ledger:gate` fuera del pre-commit, hook del cerebro por líneas acumuladas.
  Hecho: los siete cambios, con test cada uno (67 pass en las 6 suites; `agent-preflight.test.ts` nuevo). Un SHA de
  cierre que git ya registra sigue probándose (test con SHA falsificado). Decisión del cerebro: un cierre sin "Gate en
  vivo" no exige evidencia propia (el padre que se cierra con su hijo); `qa` lo marcó P1 contra una lectura estricta
  del spec y se mantiene: el control nuevo atrapa dos cierres "en vivo" con un solo archivo. Reglas al día en
  `AGENTS.md`, `CLAUDE.md` y `NEXT.md`.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/GOV.5.1.md
- [x] **GOV.5.2 — `bun run item:close`.** (GO de Carlos 2026-11-27) Un comando cierra el ítem: valida todo junto
  antes de los checks caros, genera las líneas de cierre/evidencia/procedencia, reconcilia una vez y commitea por
  rutas explícitas. Va después de GOV.5.1.
  Hecho: `scripts/item-close.ts` (`bun run item:close`): valida ítem, candado, rutas, procedencia y evidencia y
  reporta todos los errores juntos; escribe las líneas de cierre sin duplicarlas; borra el spec; formatea con Biome
  antes del commit (el autoformato del pre-commit con `git commit -- <rutas>` dejaba el índice real sin formatear);
  reconcilia, commitea sin `--no-verify` y sube. 8 tests (`scripts/item-close.test.ts`). Este cierre lo hizo el
  propio comando.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/GOV.5.2.md
- [x] **GOV.4 — El cerebro no gasta su cupo en trabajo que es de Codex.** (Carlos, 2026-11-19: "¿cómo evito que eso
  vuelva a pasar? ya sucedió una vez… quiero evidencia") Evidencia: la sesión de USO.21 (201 turnos de Opus, 36,3 M de
  contexto releído) gastó el 49 % en Bash del cerebro, 17 % en navegador, 8 % en sus Edit y solo 7 % en delegar;
  `cost-report` 19-11: Claude US$ 53 con 8 corridas de Codex frente a US$ 33 el 17-11 con 34. Causas en el método:
  `rules.md:124` mandaba `Explore` (corregido en MemoriesMD `14dc514`), `brain-no-code.js` permite fixes chicos sin
  tope, `subagent-budget.js` no mira el tipo de subagente y nada cuenta turnos. Plan con GO de Carlos ("go"): tres
  controles en hooks, spec `docs/specs/GOV.4.md`. Solo rigen en este repo (hooks del proyecto).
  Hecho: `subagent-budget.js` niega `Explore`/`general-purpose`/`Plan`/`fork`/sin tipo y manda a `delegate leer`
  (escape `ORCHESTOS_ALLOW_CLAUDE_SUBAGENT=1`); `brain-no-code.js` permite 2 Edit chicos del cerebro desde la última
  delegación de escritura y niega el 3.º; `context-budget.js` avisa una vez a los 80 turnos del cerebro. En vivo en
  esta sesión: el aviso de 80 turnos saltó solo, `Agent Explore` fue negado y el hook real negó el 3.er Edit y se
  reinició tras `delegate criterio`. Tests 59/59; la contraprueba contra HEAD falla 6.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/GOV.4.md

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **GOV.4.1 — El aviso de /cut sale solo por contexto, no por turnos.** (Carlos, 2026-12-05: "deberías avisarme
  con un 25 % de contexto, no antes") El hook avisó a 80 turnos con 16 % de contexto. Quitar `warnOnTurns` de
  `.claude/hooks/context-budget.js` y sus tests; queda el aviso por tokens (250 K = 25 % de 1M).
  Hecho 2026-12-05: −138 líneas; `context-budget.test.ts` 1/0.
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5 · Spec: docs/specs/GOV.4.1.md
