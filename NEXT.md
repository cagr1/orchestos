# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar, mandarlo al chat y ver el cambio (NORTE.2). Ensayo
automático antes de llamar a Carlos: `node scripts/live/norte2-ensayo.mjs <out>` (A ≤ 15 min, B ≤ 3, C ≤ 10).
14/15-12 (Opus): scroll del chat medido tras pintar (VIS.7.3 `6f405733`); el script del proyecto instala en la
terminal de Dev, que tiene red (NORTE.2.15 `c359bd71`); ensayo 9 pasa A 3:05, B 0:37, C 2:52 y cierra NORTE.2.1/2.2/
2.3/2.5 (`ea73fcc1`); vigilante de inactividad sin topes de reloj (NORTE.2.6a `7eeb2fd3`, CI `3040d69c`, QA Codex
3 rondas); plantilla de `delegate`: lo reversible no cubierto se resuelve y se anota en "Supuestos" (vault `1afb389`,
sin subir: el vault tiene cambios de Carlos sin commitear). Investigación de vigilancia:
`docs/done/evidence/NORTE.2.6/investigacion-2026-12-14.md`. Astra (UI): propuestas en `docs/reference/actividad-dev.md`.

## Orden — todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. Carlos trabaja desde OrchestOS; cada fricción → ítem en PLAN.md, antes que lo demás.
   **Objetivo (Carlos, 12-15): igualar a Claude Code** — la misma petición ("clona exosat.com") dio en Claude Code una
   copia casi literal y en OrchestOS una aproximación. USO.101/102 hechos. Sigue **PROMPT.1** (GO a todas las fases):
   1a política de turno única + prompt de chat desde plantillas (delegado, `docs/specs/PROMPT.1a.md`); 1b descripciones
   MCP/API (incluye `create_task` "requiere aprobación" que contradice el camino automático); 1c contratos de tarea y
   reintentos; 1d juez, generación y resúmenes. Tras 1a: repetir exosat en OrchestOS y comparar con Claude Code.
   Estado 12-15: 1a (`d50c1865`) y 1b (`dcb4a21c`) hechos. 1c detenido a medias (cupo de Codex al 98 %): spec
   `docs/specs/PROMPT.1c.md`, avance en `docs/specs/PROMPT.1c.parcial.patch` (`git apply`, sin verificar; luego
   re-delegar el resto). Después 1d.
2. NORTE.2.6c (cursor de pasos de la tarjeta al relanzar), luego NORTE.2.6b (reintento tras 5 min; cerrar sus
   huecos en `docs/specs/NORTE.2.6b.md` antes de delegar). Medir USO.90/91 en Windows (máquina de Carlos).
3. **NORTE.2 en vivo con Carlos**, al final, tras corregir los errores iniciales. Reservar esta sesión para
   detectar y corregir los últimos fallos con el flujo completo.
4. **USO.74.2** (rewind con archivos): tras NORTE.2 en vivo (`PLAN.md`); falta su spec.

## Decisiones pendientes de Carlos
- USO.99 (`docs/specs/USO.99.md`): la tarea arranca con memoria de sus dependencias + commits; recomendado GO.
- Orden de las iteraciones de UI de Astra (`docs/reference/actividad-dev.md`): recomendado 1 Intervenir (cola
  visible) → 3 Contexto → 2 Revisar (exige checkpoints, ligado a USO.74.2) → 4 Modelos.

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)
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
