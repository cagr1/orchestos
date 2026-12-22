# CLAUDE.md — historia de las reglas (archivado 2026-10-22, CTX-GUARD.3)

Texto íntegro de `CLAUDE.md` antes de la poda. Las reglas vigentes siguen en `CLAUDE.md`; aquí quedan los incidentes
y motivos que las originaron. Histórico: no es orden vigente.

# OrchestOS — Instrucciones para Claude / LLMs

## Regla cero — vale para CUALQUIER LLM, no solo Claude (2026-08-17, ESTRICTA)

Este archivo, `PLAN.md` y `AGENTS.md` no son sugerencias para un asistente en particular.
Aplican por igual a Claude, Codex, DeepSeek, opencode o cualquier otro modelo/CLI que
trabaje en este repo. La fuente común y el orden obligatorio viven en
`docs/agent-work-protocol.md`. **Antes de tocar código**, ejecutar:

    bun run agent:preflight -- --item <ID> --agent claude

El preflight no sustituye leer las reglas: valida que el ítem exista y siga abierto, muestra el
working tree y bloquea hooks ausentes o desincronizados.

Motivo real, incidente 2026-08-17: el hook `.git/hooks/pre-commit` (no versionado por
git) estuvo 11 días desincronizado de su fuente (`scripts/pre-commit.sh`) — el paso de
`security:secrets` se agregó a la fuente el 29-jul y nadie reinstaló el hook, así que
todos los commits pasaron sin ese chequeo, en silencio, sin error visible. Es el mismo
patrón de fondo que el "botón que no hace nada" en el dashboard: una regla escrita que
nadie hace cumplir mecánicamente deja de existir en la práctica. Corregido con un
self-check en el propio pre-commit (compara `scripts/*.sh` vs `.git/hooks/*`, aborta el
commit si difieren).

**No se admite más "interfaz que no aporta":** ningún botón, config o pantalla se
entrega sin verificar en vivo (dashboard real corriendo, no mocks) que hace lo que dice
que hace — ver `feedback-verificar-gates-en-vivo` y `feedback-dashboard-no-solo-cli` en
memoria. Si una feature no se puede verificar en el momento, se dice explícitamente en
vez de reportarse como lista.

## Identidad git — PROHIBIDO modificar

El email y nombre de git ya están configurados globalmente y son correctos.
**Nunca ejecutes** ninguno de estos comandos, ni local ni global:

```
git config user.email  ...    # PROHIBIDO
git config user.name   ...    # PROHIBIDO
git config --local ...        # PROHIBIDO salvo que el usuario lo pida explícitamente
git config --global ...       # PROHIBIDO salvo que el usuario lo pida explícitamente
```

La configuración correcta es:
- `user.email = cagr_14@hotmail.com`
- `user.name  = cagr1`

Modificarla rompe el mapa de contribuciones de GitHub silenciosamente.
Si necesitas saber el email activo, usa `git config user.email` (solo lectura).

## Reglas generales

- No uses `--no-verify` en commits salvo que el usuario lo pida.
- No hagas `git push --force` salvo instrucción explícita.
- No crees ni borres ramas remotas sin confirmación del usuario.
- **Memoria evolutiva obligatoria:** toda mejora de proceso, hallazgo, decisión técnica o regla
  transversal descubierta durante el trabajo debe persistirse en el mismo turno. Usa `PLAN.md` para
  cadenas activas y evidencia de ejecución, `AGENTS.md`/`CLAUDE.md` para reglas que deben obedecer los
  LLM y `CONTEXT.md` para memoria estable de arquitectura/estado. Nunca dejes conocimiento operativo
  importante solo en la conversación; al actualizar una regla, conserva el historial y no la elimines
  silenciosamente.
- **Push automático (autorización permanente, 2026-07-08):** hacer `git push origin master` automáticamente después de cada 2-3 commits locales, sin esperar a que Carlos lo pida. No aplica a fixes durante debugging activo (commits que se van a amendear/squashear) ni si hay un motivo explícito para retener el push (ej. cambio a mitad de verificar algo). Esta autorización cubre `git push` normal, NO `--force` (eso sigue requiriendo pedido explícito, regla de arriba).

## Planificar antes de cambios grandes (regla 2026-07-17)

Si el pedido implica tocar múltiples módulos/capas o cambia un comportamiento central del sistema
(ej. el routing de modelo/motor, el flujo de auto-creación de tareas del chat) — **no arrancar a
codear archivo por archivo en caliente**. Primero presentar un plan corto (alcance, pasos
concretos, qué queda explícitamente fuera de esta pasada) y esperar confirmación o ajuste de
Carlos. Motivo real: la cascada de selección de motor (local→CLI→API, Bloque E.16) se empezó a
implementar sin plan compartido — Carlos cortó a mitad de camino porque el tamaño del cambio lo
ameritaba. Fixes puntuales de un solo archivo/función (como la mayoría del Bloque E de este Mes)
NO necesitan este paso — la señal es "¿esto toca más de un módulo o redefine un comportamiento
central?", no el conteo de líneas. Ver también la regla de scope-lock más arriba en PLAN.md.

## Hooks de git

El proyecto tiene dos hooks. Si clonas el repo en otra máquina, instala **ambos**:

    bun run hooks:install

- **pre-commit** (`scripts/pre-commit.sh`) — `tsc --noEmit`, `security:secrets`, `ledger:gate`
  y el export de `runs-summary.json`. Rápido, corre en cada commit.
- **pre-push** (`scripts/pre-push.sh`, 2026-08-01) — corre `bun run test:coverage`, el
  comando **exacto** del workflow de CI (~20s).
- Al cambiar el chat (`src/dashboard/handlers/chat*`, el chat del frontend, `src/run/executors/`), el
  pre-push corre automáticamente `chat-streaming` y `codex-live`, con 1 reintento por latencia real.
  Al cerrar un ítem de chat, usar `bun run gate:evidence -- --label <ítem>-chat-live -- bun run ui:gate chat-streaming codex-live`
  y citar esa evidencia.

Los gates en vivo del harness con home temporal se ejecutan mediante
`bun run gate:evidence -- --label <gate-id> -- <comando>`. La regla y sus límites están en
`AGENTS.md` § "Evidencia de gates reales del harness"; aplica a cualquier LLM y evita borrar la
serie histórica junto con el tmpdir.

## Verificar contra CI, no contra tu máquina (regla 2026-08-01)

Al tocar algo que CI ejercita, correr **el comando exacto del workflow** (`bun run
test:coverage`), nunca `bun test` a secas — el gate de cobertura vive dentro de ese
script y `bun test` no lo toca. Motivo real: CI estuvo verde por última vez el
2026-07-13 y rojo en el **100%** de los pushes desde el 2026-07-29, por dos bugs que
solo se manifestaban fuera del Mac:

1. Un test afirmaba que `cargo` no estaba disponible — o sea, afirmaba sobre el PATH
   del host. El Mac no tiene Rust, `ubuntu-latest` sí lo trae preinstalado. Cualquier
   cosa que dependa de un binario del sistema va detrás de una **sonda inyectable**
   (`ToolchainProbe` en `src/detect/roadmap-profile.ts`), nunca de un spawn directo
   dentro del test.
2. El trinquete de cobertura se calibró contra el número del Mac. La cobertura **no es
   igual entre entornos** (Mac 74.08%/60.42% vs CI 72.98%/59.71%), porque según qué
   binarios existan se ejecutan ramas distintas. Los umbrales de
   `scripts/check-coverage.ts` se calibran contra el número del **log de CI**, con
   margen, y solo suben.

3. (CI.5, 2026-09-24) Bun **no ve** cambios a `process.env` hechos en runtime: ni `os.homedir()` tras
   `process.env.HOME = …`, ni `Bun.spawn`/`spawnSync` sin `env` explícito. Un test que los muta lee el host
   real del Mac. Pasar el env al spawn, o escribir la config en el fixture temporal.

4. (2026-10-05) Fixtures que hacen `git commit` llevan identidad propia (`git -c user.name=… -c user.email=… commit`).
   El Mac la tiene global y el pre-push pasa; el runner de CI no, y falla con "empty ident name". CI estuvo rojo
   desde 3409a86 (I.7.2) durante 7 pushes sin que nadie lo viera: para saber el estado de CI mirar
   `gh run list --workflow CI`, no los workflows `UI gate`/`Secret Check`, que pueden estar verdes con CI rojo.

5. (CI.14, 2026-10-06) El pre-push corre `test:coverage` con HOME temporal, PATH mínimo (`bun`, `node`, `git` +
   sistema) y un gitconfig global con solo `user.useConfigOnly = true`. `GIT_CONFIG_GLOBAL=/dev/null` NO basta: en el
   Mac git deduce la identidad del usuario del sistema y el commit sin identidad pasa igual. Ese entorno destapó un bug
   real: el perfil de Seatbelt comparaba rutas sin resolver symlinks (`/var` → `/private/var`). Mutation Shards: cada
   shard corre solo los tests cuya clausura de imports alcanza sus archivos mutados (`scripts/mutation-test-shard.ts`);
   un test lento nuevo en `src/__tests__` ya no cuesta en todos los shards. El startup-guard avisa si la última corrida
   completada de CI/Mutation/Secret Check/UI gate no es `success`.

Corolario que costó semanas: un CI que falla siempre deja de dar señal. Si CI está
rojo, arreglarlo es prioridad — no ruido de fondo. Y `Mutation Shards` rojo casi nunca
es un problema de mutación: Stryker aborta con "failed tests in the initial test run"
cuando la suite normal falla.

## Higiene de contexto — config declarada, arranque avisado (2026-09-11)

Medición cruda 2026-09-11: tab nuevo y limpio en OrchestOS = **57,035 tokens** antes del
primer tool call (~46,000 de system prompt + skills bundled del binario, 3,999 de
`MEMORY.md` del proyecto, 2,600 de `~/.claude/CLAUDE.md`, 1,677 de este archivo, ~2,000 de
MCP, ~580 de hooks). Detalle completo en `docs/specs/CTX-GUARD.md`.

Dos canales de carga que `enabledPlugins`/`mcpServers` del proyecto **no** cubren, porque no
pasan por ahí:

1. **Conectores de cuenta `claude.ai *`** (Figma, Vercel, Supabase, Mintlify, Gmail, Drive,
   Calendar). Los sirve la cuenta de claude.ai, no el repo — `claude mcp remove "claude.ai
   Figma"` responde literalmente `No MCP server named "claude.ai Figma"` mientras el conector
   sigue conectado. La única llave real es `disabledMcpServers` en `.claude/settings.json`.
2. **~30 skills bundled del binario**, que cargan su descripción en toda sesión sin pasar por
   `enabledPlugins`. Llave: env `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`. `knowledge-radar` y
   `knowledge-promote` no son skills bundled (son commands en `~/.claude/commands/*.md`) y
   sobreviven a ese flag.

**La config vive en `.claude/settings.json` versionado, no en la cuenta ni en la memoria de
nadie.** Ese archivo ya trae `disabledMcpServers` con los 7 conectores y `env` con
`CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`, así que viaja con el repo a cualquier terminal y
cualquier máquina sin que nadie tenga que reconfigurar nada a mano.

Regla de aviso, pedida textualmente por Carlos: si una sesión arranca pesada, el cerebro lo
dice **antes** de leer archivos o de trabajar — no después, y una sola vez, solo cuando hay
algo que avisar. El diente mecánico que hace esto real, en el mismo espíritu que la "Regla
cero" de arriba con el pre-commit desincronizado 11 días en silencio, es
`.claude/hooks/startup-guard.js` (spec en `docs/specs/CTX-GUARD.md`): corre en
`SessionStart`, detecta conectores no declarados, env de
skills bundled ausente, plugins fuera de la allowlist y peso de arranque sobre 9,000 tokens
estimados; si no hay ningún hallazgo no imprime nada — un aviso que aparece en cada sesión es
el mismo mal que este guard cura.


---

# CLAUDE.md — texto íntegro antes de la poda del 2026-12-05 (PROC.2, peso de arranque)

# OrchestOS — Instrucciones para Claude / LLMs

Motivos e incidentes detrás de cada regla: `docs/done/claude-md-historia.md` (histórico).

## Regla cero — vale para cualquier LLM (estricta)

Este archivo, `PLAN.md` y `AGENTS.md` aplican igual a Claude, Codex, DeepSeek, opencode o cualquier modelo/CLI. Orden
obligatorio en `docs/agent-work-protocol.md`. Antes de tocar código:

    bun run agent:preflight -- --item <ID> --agent claude

Ningún botón, config o pantalla se entrega sin verificarlo en vivo (dashboard real, no mocks). Si no se pudo verificar,
se dice en vez de reportarlo como listo.

## Identidad git — prohibido modificar

Nunca `git config user.email|user.name`, ni `--local`/`--global` salvo pedido explícito. Correcta: `cagr1` /
`cagr_14@hotmail.com`. Cambiarla rompe el mapa de contribuciones de GitHub.

## Reglas generales

- Sin `--no-verify` ni `git push --force` salvo pedido. No crear ni borrar ramas remotas sin confirmación.
- **Memoria evolutiva:** toda mejora de proceso, hallazgo o regla se persiste en el mismo turno: `PLAN.md` (cadenas
  activas y evidencia), `AGENTS.md`/`CLAUDE.md` (reglas), `CONTEXT.md` (arquitectura/estado). Al cambiar una regla se
  conserva su historial.
- **Push automático:** `git push origin master` tras **cada commit**, sin pedirlo y sin importar lo chico que sea el
  cambio. **Etapa de pruebas definitivas (Carlos, 2026-11-13): push con `--no-verify`, sin esperar el pre-push; los
  tests van después.** Antes de eso: el pre-push va en segundo plano (Carlos, 2026-11-10: cada cambio queda en el repo). Antes: cada 2 commits
  (2026-11-06); antes aún "cada 2-3 commits, no durante debugging activo". Nunca `--force`.
- **Plan antes de cambios grandes:** si toca varios módulos o redefine un comportamiento central, plan corto (alcance,
  pasos, qué queda fuera) y esperar GO de Carlos. Fixes de un archivo/función no lo necesitan.

## Hooks de git

`bun run hooks:install` instala ambos. pre-commit (`scripts/pre-commit.sh`) bloquea solo por hooks desincronizados,
candado, `typecheck`, `security:secrets` y Biome; `plan-gate`, `agent:live-gate` y `ui:text-gate` avisan, y PLAN.md
staged se reconcilia con la DB (PROC.1 fila 17, 2026-12-05; antes 15 pasos que bloqueaban). Los presupuestos
(`boundary-budget`, `mock.module`, CSS, nombre propio) corren en `bun run lint`, en CI. pre-push (`scripts/pre-push.sh`):
`tsc`, lint y `bun run test:coverage`. Los `ui:gate` corren a pedido; la nocturna está apagada desde 2026-12-04
(PROC.1). Antes (hasta 2026-11-08) el pre-push corría 17 flujos + chat-gates. Gates en vivo con home temporal:
`bun run gate:evidence -- --label <gate-id> -- <comando>` (`AGENTS.md` § "Gates y tests").

## Verificar contra CI, no contra tu máquina

- Correr el comando exacto del workflow, `bun run test:coverage`, nunca `bun test` a secas.
- Lo que dependa de un binario del sistema va detrás de una sonda inyectable (`ToolchainProbe`), nunca un spawn directo
  en el test.
- Umbrales de `scripts/check-coverage.ts`: congelados (PROC.2, 2026-12-05; antes solo subían).
- Bun no ve cambios a `process.env` en runtime (`os.homedir()`, `Bun.spawn` sin `env`): pasar el env o escribir la
  config en el fixture.
- Fixtures con `git commit` llevan identidad propia (`git -c user.name=… -c user.email=… commit`).
- El pre-push corre con HOME temporal, PATH mínimo y gitconfig con `user.useConfigOnly = true`.
- Estado de CI: `gh run list --workflow CI`. CI rojo es prioridad. `Mutation Shards` rojo suele ser la suite normal
  fallando, no mutación.

## Higiene de contexto

La config de carga vive en `.claude/settings.json` versionado (`disableClaudeAiConnectors`,
`CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`) y en `~/.claude/settings.json` (`skillOverrides` para skills de cuenta,
`enabledPlugins` `<plugin>@synced: false` para plugins sincronizados), no en la cuenta. `.claude/hooks/startup-guard.js` avisa al arrancar si hay
conectores no declarados, plugins fuera de la allowlist o peso sobre 9k tokens; si avisa, el cerebro lo dice antes de
trabajar, una vez. Detalle: `docs/specs/CTX-GUARD.md`.

## AGENTS.md — fix chico del cerebro (versión hasta 2026-12-07)

"…lo edita él (hasta 20 líneas por edición y 40 acumuladas desde la última delegación, nunca `.claude/hooks/`; hasta
2026-11-27 el tope era 2 Edits, GOV.5.1) y `qa` revisa el diff. En Claude Code lo hace cumplir
`.claude/hooks/brain-no-code.js` (AT.22)." · "Fix chico del cerebro: con `Edit` (≤20 líneas por edición, 40 por
delegación); por Bash el hook lo niega siempre." Hasta 2026-11-11 el cerebro no escribía nada de código; Carlos sumó
la excepción el 2026-11-10 (reglas globales) y el 2026-11-11 (aquí). Cambió el 2026-12-07 (PROC.3.1): el hook negó
un Edit de 1 línea en `.claude/hooks/` y Carlos pidió que avise en vez de bloquear.

**Push tras cada commit (hasta 2026-12-13)**: "`git push --no-verify origin master`, sin pedirlo" desde el árbol
principal, con un escritor por árbol. Cambió el 2026-12-13 (PROC.6): las sesiones de Claude y Codex se turnaban por
el candado; ahora cada sesión trabaja en su worktree e integra con `pull --rebase` + `push HEAD:master`.

**Cerrar un ítem (hasta 2026-12-17)**: "`[x]` + "Hecho:" con evidencia en `PLAN.md`"; el `[x]` quedaba en el plan
hasta una poda manual. Cambió el 2026-12-17 (Carlos): VER.2, VER.3 y VER.3.2 seguían en `PLAN.md` como `[x]` tras
cerrarse y confundían a Carlos y a los agentes. Ahora cerrar = podar de `PLAN.md` y llevar la entrada a
`docs/done/bloque-<PREFIJO>.md`; el pre-commit bloquea un `[x]` en `PLAN.md`.

## 2026-12-21 — poda de `AGENTS.md` (GO de Carlos)

Versión anterior íntegra: `git show 3d9e6c66:AGENTS.md`. Se quitó historia e instrucciones repetidas. Cambian tres reglas:
los docs y el plan ya no llevan commit propio salvo al abrir y cortar el lote; se delega por tamaño o capacidad que falta
(antes "la dificultad cambia el ejecutor, nunca quién escribe"); y la velocidad pasa a ser gate con
`scripts/norte/report.mjs`. En el protocolo, TypeScript/backend ya no exige `test:coverage` antes del push.
