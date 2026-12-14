# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar, mandarlo al chat y ver el cambio (NORTE.2). Ensayo
automático antes de llamar a Carlos: `node scripts/live/norte2-ensayo.mjs <out>` (A ≤ 15 min, B ≤ 3, C ≤ 10).
13-12 (Opus): arranque con el lote de NEXT.md (PROC.5 `28912160`); PLAN.md solo lo abierto (`4f27d6d7`); chat con el
lote en contexto (USO.98 `9485f121`); al retomar, solo lo que cambió (USO.96 `d7819aef`, QA Codex `3f48884b`); una
sesión, un worktree (PROC.6 `facb0b72`, vault `136b8e7`); CI verde tras `740412e3` y `ddba4b08`.
14-12 (Opus): verificar build/test/lint en sandbox sin tumbar Preview (USO.97 `52f239a1`, QA Codex 3 rondas);
Files con la fuente del chat (`eb56d84e`); cambios sin commit entre turnos (USO.96.1 `b086624d`, en vivo Claude y Codex);
lote con "Next action" inequívoca (USO.98.1 `bd028056`); cuenta de Codex = `~/.codex` también en Settings (USO.92
`07384b92`) y su último fallo de update visible tras recargar; `bun run test:changed` ~8 s (USO.91.2); −50 s
de esperas en tests (USO.91.3); CSS y diff por carácter como VS Code (USO.94.1); CI
rojo por VIS.7 arreglado (`db5f0fb6`). Astra (UI): actividad en Dev, VIS.7/7.1 (`d335900e`, `0e8873da`), detalle en
`docs/done/bloque-VIS.md`; propuestas siguientes en `docs/reference/actividad-dev.md`.
Limpieza 14-12: worktrees cerrados (vis7, metodo-worktrees, files-inter, vis6-run con parche en
`~/.orchestos/backups/vis6-run-2026-12-14/`); `agent.worktreeOnly` activo; vault subido.

## Orden — todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. Ensayo 9 pasa A/B/C (12-14). Siguiente: Carlos trabaja desde OrchestOS; cada fricción → ítem en PLAN.md.
   NORTE.2.6a delegado a `criterio` el 12-14 con la plantilla nueva de `delegate` (vault `1afb389`), en el worktree
   `norte2-cierre`, sin commitear: al retomar, leer `/tmp/n26-exec.out`, correr gates propios + `qa` y cerrar.
   Investigación (nadie tiene un vigilante completo): `docs/done/evidence/NORTE.2.6/investigacion-2026-12-14.md`.
   Medir USO.90/91 en Windows (máquina de Carlos).
2. **NORTE.2 en vivo con Carlos**, al final, tras corregir los errores iniciales. Reservar esta sesión para
   detectar y corregir los últimos fallos con el flujo completo.
3. **USO.74.2** (rewind con archivos): tras NORTE.2 en vivo (`PLAN.md`); falta su spec. NORTE.2.6 sigue condicionado
   al GO de la plantilla de `delegate`.

## Decisiones pendientes de Carlos
- USO.99 (`docs/specs/USO.99.md`): la tarea arranca con memoria de sus dependencias + commits; recomendado GO.
- GO a la plantilla de `delegate` (`~/.agent-method/bin/delegate:120`): caso no cubierto → reversible y no producto,
  lo más simple y anotarlo en "Supuestos"; producto/permiso/destructivo, devolver con opciones. INS-2026-039.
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
