# Cerrados de PROC

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **PROC.1 — El proceso no pesa más que el producto.** (revisión crítica, problema 4) Filas 13–21 de
  `docs/done/specs/PODA-1-medicion.md`: mutación fuera del árbol, nocturnas y review nocturno apagados (0 corridas válidas
  en 7 noches; 77 de 88 abortadas), DREAMING y `runs-summary.json` fuera, pre-commit con `tsc`, secretos y Biome (el
  resto pasa a aviso o sale), `item:close` simple. Cada trampa que se repita se vuelve check o se quita su causa;
  `NEXT.md` ≤ 60 líneas y sin "Trampas" (hecho el 2026-12-04). Se ejecuta por fila con GO de Carlos; no espera a
  NORTE.1 porque abarata cada ítem que sigue.
  Hecho 2026-12-04: fila 13 (GO de Carlos; mutación fuera: 24 configs, 31 scripts, shard, workflow, deps Stryker, aviso
  del startup-guard; vuelve con `git revert`), filas 14–15 (LaunchAgents de ui-gates y review descargados y
  `launchctl disable`; plists intactos). Fila 16 (2026-12-05): fuera del pre-commit `dreaming:export`, el script, `DREAMING.md` y
  `runs-summary.json`; la tarea programada `orchestos-dreaming` archivada el 2026-12-07 con GO de Carlos
  (`~/.claude/scheduled-tasks.archive/orchestos-dreaming-20261207`; vuelve moviendo la carpeta).
  Fila 17 (2026-12-05, GO de Carlos, `57ea6505`): el pre-commit bloquea solo por hooks, candado, `tsc`, secretos y
  Biome; plan-gate, live-gate y text-gate avisan; presupuestos a `lint`. `item:close` pasa a atajo
  opcional (`AGENTS.md`). Fila 19 (podar `scripts/ui-gate/`) va con NORTE.1.
  Sin delegación: reglas y docs; el código de cada fila lo ejecutaron Luna y Sol (ver sus commits).
- [x] **PROC.2 — Los tests sirven al producto, no al revés.** (Carlos, 2026-12-05: "¿hacer demasiados test o mutations
  está sobrecargando el sistema?… go con esto") Medido hoy: 360 de 767 archivos TS son test (47 %); T3 Code 22 %
  (6.431/28.781), Orca 11 % (4.334/38.832). Ambos corren en su pre-commit solo `lint-staged`/`vp staged`, sin
  mutación; lo pesado va en CI (Orca ~57 workflows con e2e). Esta semana los fallos reales los encontraron NORTE.1
  (USO.85, USO.86) y la revisión qa (prompt de USO.86); la suite unitaria ninguno: su único rojo (USO.86.1) fue un
  fixture atado al comportamiento viejo. Con la suite verde, QA aprobó La Cosecha sin imágenes. El fix de USO.86
  (15 líneas) costó 3 rondas de delegación: el cerebro escribió con Bash, el hook lo negó sin decir que `Edit` ≤20
  líneas sí pasa. Decisión:
  1. CI (`tsc` + lint + `test:coverage`, ~3,5 min) es la puerta; rojo se arregla hacia adelante.
  2. El peso de la verificación pasa a NORTE.1 (prompt → web → capturas).
  3. Test roto por un cambio de comportamiento intencional que no protegía nada: se borra o se reescribe, no se parchea.
  4. Umbrales de cobertura congelados (no suben); se bajan solo si un borrado del punto 3 lo exige.
  5. Mutación, nocturnas y review nocturno siguen fuera hasta NORTE.1 3/3; vuelven solo si se escapa un fallo real.
  6. Fuera el aviso de ui-gates nocturnos del startup-guard y el rechazo por Bash del hook dice cómo hacer un fix chico
     (`docs/specs/PROC.2.md`).
  Hecho 2026-12-05: reglas en `AGENTS.md` § Gates y tests, `CLAUDE.md`, `CONTEXT.md` y `check-coverage.ts`; fuera
  `scripts/nightly-pause.json` (sin lectores). Hooks: 45/0, test nuevo rojo sin el cambio; `test:coverage` 3421/0.
  Ejecutado por: mecanico (hooks), Opus 5.5 (reglas); revisó qa (Codex: hooks conformes); verificó Opus 5.5
  Peso de arranque (Carlos, 12-05: "mira por qué Claude pesa 9,7k tokens"): 21.684 → 16.960 caracteres (~9,8k → 7,7k
  tokens; el guard ya no avisa). Mismas reglas sin historia: `rules.md` global 9.701 → 7.138 (historia en
  `method/detail/historia.md` del vault), `CLAUDE.md` 4.112 → 3.345 (historia en `docs/done/claude-md-historia.md`),
  `MEMORY.md` 7.871 → 6.477 (6 memorias a `archive/`: repetían reglas escritas o estaban viejas, p. ej. "nunca
  `--no-verify`").
- [x] **PROC.3 — Fuera los hooks que controlan autoría y bloquean trabajo normal.** (Carlos, 2026-12-05: "sin hooks
  que nos prohíben hacer cosas normales"; `VER-rumbo.md` §3: se controla el resultado, no quién teclea) Inventario de
  `.claude/settings.json`: `brain-no-code.js` (211 líneas) negó hoy un Edit de 26 líneas de USO.87 y en USO.86 un fix
  de 15 líneas costó 3 rondas (PROC.2) → pasa a aviso; la regla de delegar sigue escrita y `cost-report` la mide.
  `writer-lock` corre dos veces por herramienta (global `~/.claude/hooks/writer-lock.js` y `scripts/writer-lock.mjs`,
  mismo `agent-writer.lock`) → queda uno. `subagent-budget.js` (202 líneas) solo cuenta `Agent`, no `delegate` →
  medir si bloqueó algo real o sale. Hooks de Orca en los 15 eventos: los instala Orca, no este repo. Los hooks que
  gobiernan al propio Claude los cambia Carlos (Claude no relaja controles sobre sí mismo); el resto, el cerebro.
  GO de Carlos (2026-12-07): `brain-no-code.js` pasa a aviso — "si el edit es corto el cerebro puede escribir el
  código; se pierde más tiempo escribiendo un spec". Sin decisiones abiertas: los tres puntos se ejecutan.
- [x] **PROC.3.1 — `brain-no-code.js` avisa, no bloquea.** El 12-07 negó un Edit de 1 línea en
  `.claude/hooks/startup-guard.js` (regla de `.claude/hooks/` siempre negado, `brain-no-code.js:162`) y costó una
  delegación. Aviso por `systemMessage`/`additionalContext`, sin `deny`.
  Hecho 2026-12-07: sin `permissionDecision`; fuera la regla de `.claude/hooks/`; el contador de la sesión sigue
  sumando y avisa pasadas 40 líneas. Tests de hooks 52/0; `typecheck` 0. En vivo: el cerebro editó
  `brain-no-code.js` con `Edit` sin bloqueo; `Write` a `src/x.ts` da el aviso y ningún `deny`.
  Ejecutado por: gpt-6-luna (mecanico) + Opus 5.5 (texto del aviso); verificó Opus 5.5
- [x] **PROC.3.2 — Un solo `writer-lock`; `subagent-budget.js` fuera.** Hecho 2026-12-07: del PreToolUse sale
  `scripts/writer-lock.mjs` (queda el global `~/.claude/hooks/writer-lock.js`, que además mira árbol limpio e
  inactividad; el `.mjs` sigue en el pre-commit para Codex/OpenCode). `subagent-budget.js` medido: 0 denegaciones
  reales en 127 transcripts (11-23 → 12-07) → fuera hook, test, estado y `.gitignore`; el tope de 2 queda escrito en
  las reglas globales. Tests de hooks 44/0; `typecheck` 0.
  Ejecutado por: Opus 5.5
- [x] **PROC.4 — Fuera el aviso "statusLine de Claude no pasa por OrchestOS".** (arranque 2026-12-07; salió en
  cada sesión sin que nadie pudiera actuar) Orca reescribe `statusLine` en `~/.claude/settings.json` al arrancar, y la
  cuota de Claude ya llega por fuente propia (`refreshClaudeUsageLive` → `orchestos-usage.json`); el archivo del tee
  está parado desde el 2026-11-13 y la cuota siguió llegando. Quitar el aviso del startup-guard y de la barra de estado;
  la cuota vieja ya la avisa `missingData`.
  Hecho 2026-12-07: −157 líneas en 8 archivos (`claude-statusline-wiring.js` borrado); test nuevo "no avisa cuando
  Orca administra statusLine" (rojo con el código anterior). `typecheck` 0; `test:coverage` 3431/0; el guard con
  `{}` no imprime nada. Diff solo de borrado, revisado por el cerebro. En vivo (dashboard real, app recompilada): el
  panel de Claude muestra 5 h y semanal sin el aviso (captura revisada por el cerebro; git ignora los `.png` de
  evidencia).
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **PROC.5 — El arranque de sesión lee el lote de `NEXT.md`, no solo PLAN.md.** (Carlos, 2026-12-13: "inicio
  doloroso cada sesión") `/cut` deja el orden del lote en `NEXT.md`, pero el hook `SessionStart` inyecta `bun run
  next` (solo la DB de PLAN.md) y `AGENTS.md`/protocolo no mandan leer `NEXT.md`: cada sesión elige de la lista
  completa. Patrón de Anthropic (*Effective harnesses for long-running agents*): al arrancar, leer progreso + git log
  + lista de pendientes. Arreglo: `bun run next` imprime primero las secciones de lote de `NEXT.md` (Rumbo, Orden,
  Decisiones pendientes) y después los ítems listos; una sola puerta para Claude (hook) y cualquier otro agente
  (`AGENTS.md`, protocolo). Test que falla si la salida no trae el lote.
  Hecho 2026-12-13: `scripts/next.ts` (`batchFromNext`, `nextOutput`) imprime Rumbo/Orden/Decisiones de `NEXT.md`
  antes de los ítems listos; hook, `AGENTS.md` § Regla cero, protocolo paso 1 y preflight apuntan ahí; trampas de
  `NEXT.md` → `docs/reference/gotchas.md`; `/cut` (vault `method/commands/cut.md`) fija esos encabezados. Test
  "bun run next del repo trae el lote" rojo sin el lote, verde con él; `##` dentro de bloque de código (hallazgo de
  qa) con test. `tsc` 0; `next.test` + `session-resume-hook.test` 10/0.
  Ejecutado por: Opus 5.5 (fix chico); revisó gpt (qa)

Movidos desde `PLAN.md` el 2026-12-15.

- [x] **PROC.6 — Una sesión, un worktree: nadie espera a otra sesión.** (Carlos, 2026-12-13: "siempre estamos
  esperando que el otro agente termine y eso no es orquestar") Con un árbol y un escritor, Claude y Codex se
  turnaban (el arreglo de CI rojo, delegaciones y búsquedas quedaron bloqueados). Estándar verificado: Claude Code
  (code.claude.com/docs/en/worktrees), Codex (developers.openai.com/codex/app/worktrees), Cursor
  (cursor.com/docs/configuration/worktrees): worktree por sesión.
  Hecho 2026-12-13: método (vault `method/`): `rules.md` § Una sesión, un worktree; `writer-lock.js` niega editar o
  commitear en el árbol principal de los repos con `agent.worktreeOnly` (salvo `pull/merge --ff-only`), tests 42/0;
  `/cut` integra con `pull --rebase` + `push HEAD:<principal>`; `host-codex.md`. Repo: `AGENTS.md` § Git y
  `CLAUDE.md` (push desde el worktree); `bun run next` llena la DB propia del worktree desde su `PLAN.md` (salía
  vacío), test rojo→verde en `plan-worktree-home.test.ts`. Esta misma sesión pasó a un worktree (`EnterWorktree`).
  Ejecutado por: Opus 5.5

- [x] **MUT.1 — Shards de mutación pasan de 3 h.** (nocturnas 2026-11-14 y 2026-11-15 rojas) `runtime-boundaries`
  (2h11 el 11-12), `executors-codex-engines` (2h30), `executors-codex-server-c` (2h35) y `-b` (2h53) crecieron con la
  suite hasta el `timeout-minutes: 180`; uno además perdió el runner. Hecho: reparto por mutantes ejecutables medidos
  en los reportes del 11-12: `runtime-boundaries` → `-sandbox` (467) y `-checks` (415); `codex-engines` → `codex.ts`
  (239) y `-b` `external.ts` (307); `codex-app-server.ts` 346-fin → b 346-492 (182), c 493-645 (203), d 646-882
  (159), e 883-fin (201). Los cortes en 492 y 882 no los cruza ningún mutante ejecutable (en 882 solo 2
  `CompileError`). Test nuevo: los rangos cubren el archivo sin huecos ni solapes (verificado que falla con un hueco).
  Falta: la nocturna del 2026-11-16 en verde con todos los shards bajo ~1h30.
  2026-11-18: nocturna del 11-17 (run 44075536272) 14/15 verdes; `executors-routing-b` cancelado al llegar a 3 h
  (antes 2h14–2h29; 793 mutantes, dry run de 49 s). Esa corrida arrancó antes de MUT.2 (`52c93ccb`), sin muestreo.
  Corte por mutantes ejecutables del reporte del 11-16: `routing-b` = `step-event.ts` (295); `routing-d` nuevo =
  `chat-adapters.ts` (96) + `task-engines.ts` (77). Test de particiones 11/0.

  Poda 12-16 (auditoría `analizar` Codex, commits verificados por Opus): Obsoleto: PROC.1 retiró shards, Stryker y el workflow de mutación (`889bf8db`).

- [x] **PROC.7 — El método se cumple por código y se sabe si mejora.** (GO de Carlos 12-23) `bun run method:report` da por mes los fallos
  escapados por 10 cierres, CI rojo y re-delegaciones, con la lista de casos. Punto de partida: noviembre 0,8 (18 de 224), diciembre parcial
  0,9 (17 de 179); CI rojo 2,5 % y 6,4 %. Es un piso: 85 arreglos más no se pueden atribuir a un ítem. Los 307 arreglos desde noviembre están en
  `docs/method-escapes.jsonl`; en una muestra ciega de 10, dos revisores coincidieron en 5 y las diferencias fueron siempre con "duda".
  Re-delegaciones: 9 de 60 specs, solo desde el 12-14 (antes no hay registro); ahora `delegate` anota cada envío. Paradas evitables: se quitó,
  porque los transcripts de Claude anteriores al 11-23 ya no existen y no se puede separar con fiabilidad.
  El cierre de un ítem con código de producto sin comprobante de `gate:evidence --out` ni `No visto en vivo: <motivo>` avisa; con
  `ORCHESTOS_CLOSURE_GATE=block` falla (probado en rojo y verde en un clon). Sigue en PROC.7.1.
  Primer caso, NORTE.2.19 visto en el dashboard con CLIs reales: `create_task` rechazado y corregido deja una sola tarea, y OpenCode escribe en su
  carpeta temporal sin pedir permiso: `docs/done/evidence/NORTE.2.19-live.json`, `scripts/live/norte2.19-arreglos.mjs`.
  qa: 8 hallazgos, 5 corregidos; descartados el generador que empieza por `*`, los subdirectorios de `docs/done/` y los trailers en párrafo propio.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 · Spec: docs/specs/PROC.7.md
