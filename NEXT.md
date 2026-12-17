# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code** — una copia exacta de una web de Awwwards salió en OrchestOS (12-15, Carlos).
Cerrado 12-16/17 (sesión Opus; Codex Sol/Luna ejecutan): VER.3.2 en vivo 13/13 y VER.3 cerrado (`746469b1`,
`6484267e`; fix: miniaturas con token); falso "overloaded" tras un corte que Claude Code reintentó (`e8b49303`);
aviso de actualización "OrchestOS 0.N" sin hashes (`b9e49144`); IDEAS: pestañas en el panel derecho y comparar
harnesses (`b62e6075`). Antes: USO.80, VER.3.1, OpenCode elegible (`d69ca4d1`), UX.1, UX.2a/b, VER.3.1b, USO.99.

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Prueba con DeepSeek (Carlos, 12-16):** ejecutor `opencode` + `deepseek-v4.1-flash-free` en un proyecto de
   prueba (Prueba4; OpenCode sin sandbox de archivos). Sin elección de esfuerzo: `opencode models` no da variantes.
2. **Etapa 3:** VER.2 (spec con evidencia de La Cosecha + GO de Carlos antes de código) → VER.5 → VER.4 → VER.6 + LRN.2.
3. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
4. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
5. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` etapa 4, junto a USO.107.
- GO del spec de VER.2 (`docs/specs/VER.2.md`, decisiones D1–D3).

## Sin probar en vivo (se abre ítem solo si NORTE.2 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- VER.3.2 con juez Codex leyendo capturas.
- UX.2a con turno real de agente y vista Dev; VER.3.1b Install real y estado Missing; USO.99 con agente real.
- Gate `model-routing` desfasado desde MET.1.3 (12-08): espera 4 tarjetas y su navegación a Settings › Model routing
  quedó vieja (cae en la página del proyecto). No es regresión de producto.
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
