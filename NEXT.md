# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code** — una copia exacta de una web de Awwwards salió en OrchestOS (12-15, Carlos).
Últimos cierres: USO.101/102/103/104/105/105.1/106, PROMPT.1, NORTE.2.6b/6c; poda 12-16 (USO.59/60/82 hechos,
MUT.1 obsoleto) y PLAN reordenado por etapas con 4 cruces fusionados (USO.80→UX.2b, VER.2→VER.3.1,
LRN.2→VER.6, USO.66→USO.107). Detalle en git y `docs/done/`.

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Etapa 1:** USO.70.4 (cierra USO.70) → USO.108 (implementado por Codex en el worktree `uso105-1`, sin commit:
   falta revisión del cerebro, qa y gate en vivo con clon atrasado).
2. **Etapa 2:** UX.1 en tres partes (`docs/specs/UX.1.md`: 1c → 1a → 1b) → UX.2a → UX.2b + USO.80.
3. **Etapa 3:** USO.99 (si hay GO) → VER.3 (3.1 + VER.2, 3.2) → VER.5 → VER.4 → VER.6 + LRN.2.
4. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (con GO).
5. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
6. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- GO a USO.99 (recomendado) y a USO.107 + USO.66 — `PLAN.md` § Decisiones pendientes.

## Sin probar en vivo (se abre ítem solo si NORTE.2 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
