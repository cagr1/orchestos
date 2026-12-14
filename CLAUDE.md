# OrchestOS — Instrucciones para Claude / LLMs

Motivos, incidentes y versiones anteriores de cada regla: `docs/done/claude-md-historia.md` (histórico).

## Regla cero — vale para cualquier LLM (estricta)

Este archivo, `PLAN.md` y `AGENTS.md` aplican igual a Claude, Codex, DeepSeek, opencode o cualquier modelo/CLI. Orden
obligatorio en `docs/agent-work-protocol.md`. Antes de tocar código:

    bun run agent:preflight -- --item <ID> --agent claude

Ningún botón, config o pantalla se entrega sin verificarlo en vivo (dashboard real, no mocks); si no se pudo, se dice.

## Identidad git — prohibido modificar

Nunca `git config user.email|user.name` (ni `--local`/`--global`) salvo pedido explícito. Correcta: `cagr1` /
`cagr_14@hotmail.com`; cambiarla rompe el mapa de contribuciones de GitHub.

## Reglas generales

- **Push tras cada commit**, desde el worktree de la sesión: `git pull --rebase origin master` y
  `git push --no-verify origin HEAD:master`, sin pedirlo (Carlos, 2026-11-13: los tests van
  después, ver `AGENTS.md` § Gates y tests). Fuera de eso, sin `--no-verify`; nunca `--force`; no crear ni borrar
  ramas remotas sin confirmación.
- **Memoria evolutiva**: toda mejora de proceso, hallazgo o regla se persiste en el mismo turno: `PLAN.md` (cadenas
  activas y evidencia), `AGENTS.md`/`CLAUDE.md` (reglas), `CONTEXT.md` (arquitectura/estado). Al cambiar una regla,
  su versión anterior va al histórico.
- **Plan antes de cambios grandes**: si toca varios módulos o redefine un comportamiento central, plan corto (alcance,
  pasos, qué queda fuera) y GO de Carlos. Fixes de un archivo/función no lo necesitan.

## Hooks de git

`bun run hooks:install` instala ambos. pre-commit (`scripts/pre-commit.sh`) bloquea solo por hooks desincronizados,
candado, `typecheck`, `security:secrets` y Biome; `plan-gate`, `agent:live-gate` y `ui:text-gate` avisan; `PLAN.md`
staged se reconcilia con la DB. Los presupuestos (`boundary-budget`, `mock.module`, CSS, nombre propio) corren en
`bun run lint`, en CI. pre-push (`scripts/pre-push.sh`): `tsc`, lint y `bun run test:coverage`. Los `ui:gate` corren a
pedido. Gates en vivo con home temporal: `bun run gate:evidence -- --label <gate-id> -- <comando>`.

## Verificar contra CI, no contra tu máquina

- El comando exacto del workflow: `bun run test:coverage`, nunca `bun test` a secas. Estado: `gh run list --workflow
  CI`; CI rojo es prioridad.
- Lo que dependa de un binario del sistema va detrás de una sonda inyectable (`ToolchainProbe`), nunca un spawn directo
  en el test.
- Umbrales de `scripts/check-coverage.ts`: congelados (PROC.2, 2026-12-05).
- Bun no ve cambios a `process.env` en runtime (`os.homedir()`, `Bun.spawn` sin `env`): pasar el env o escribir la
  config en el fixture.
- Fixtures con `git commit` llevan identidad propia (`git -c user.name=… -c user.email=… commit`). El pre-push corre con
  HOME temporal, PATH mínimo y `user.useConfigOnly = true`.

## Higiene de contexto

Carga declarada en `.claude/settings.json` (`disableClaudeAiConnectors`, `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`) y en
`~/.claude/settings.json` (`skillOverrides`, `enabledPlugins` `<plugin>@synced: false`). `.claude/hooks/startup-guard.js`
avisa al arrancar si hay conectores no declarados, plugins fuera de la allowlist o peso sobre 9k tokens; el cerebro lo
dice antes de trabajar, una vez. Detalle: `docs/specs/CTX-GUARD.md`.
