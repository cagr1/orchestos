# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar, mandarlo al chat y ver el cambio (NORTE.2). Ensayo
automático antes de llamar a Carlos: `node scripts/live/norte2-ensayo.mjs <out>` (A ≤ 15 min, B ≤ 3, C ≤ 10).
13-12: USO.93 lotes 2 (bloques del turno en vivo `226db73a`), 3a (Send↔Stop `c332dd37`), 3b (`IconSwap`, Copy→check
`2dfe8c04`), 3c (reduced-motion en todo, test `lib/reduced-motion.test.ts` `73cd043d`); USO.89 cerrado (CLI roto →
"Not installed correctly" + Reinstall `74db41bd`, evidencia `2366dcfb`); USO.78.1 en código `c618f177`; USO.95 nota
"not this chat" retirada `c0c49573`; gate nuevo `ui:gate turn-blocks`.

## Orden — todo en `/effort medium`
0. Roster temporal Claude (`DELEGATE_ROSTER=.git/roster-claude.conf`) mientras Codex no tenga cupo. Rojos previos:
   `shell-look`/`chat-streaming` (anillo de contexto, ventanas 1M), `chat-turn-details` (esfuerzo de Codex),
   `chat-settings` intermitente.
1. **USO.93** — queda: icono final en vivo, mensaje que viaja, paneles con ancho animado (choca con "solo
   opacity/transform") y popover de updates de CLI (ver PLAN). USO.78.1: ver Solo/Team en vivo y cerrarlo.
2. **NORTE.2 en vivo con Carlos**; luego NORTE.2.6 (spec listo, espera GO de la plantilla de `delegate`) y USO.74.2.
3. Abiertos menores: USO.94 nits (selector CSS en `<style>`, resaltado por carácter); USO.91.2 (`test:changed`), USO.91.3 (16 archivos = 60 % del tiempo), USO.92 (guardar salida
   del update, cuenta de Orca en Codex), medir todo lo de USO.90/91 en Windows.

Trampas: la suite local es `bun run test:fast` (paralelo, ~70 s); `test:coverage` (serie, ~6 min) solo al cerrar
cambios de marco y en CI. Specs de ejecutor: tests de los archivos que tocan, nunca la suite completa para iterar.
Bun 1.3.14 con `--parallel` no ejecuta lo que sigue a un `await import()` de nivel superior (usar `require`/estático).
`.orchestos/handoff.md` es una foto: tras commitear, `bun run agent:handoff` antes de delegar (un ejecutor paró por
cambios ya commiteados). No editar `src/` mientras corre un ejecutor delegado o un ensayo. Matar el 4242 por PID; si
el dashboard se arranca dentro de Orca hereda su `CODEX_HOME`. `delegate` siempre en background. PNG de
`docs/done/evidence/` en `.gitignore`. Spec para `criterio`: dar el principio y "caso no cubierto → lo más
simple y anotarlo"; uno rígido (selectores exactos) lo hizo parar dos veces. `qa` exige spec en archivo, no texto.

## Decisiones pendientes de Carlos
- USO.97: herramienta para build/test/lint sin tumbar el dev server; recomendado sí, solo comandos del perfil.
- USO.96 (PLAN): "qué cambió desde tu último turno" en vez de repetir el estado; necesita plan corto + GO.
- GO a la plantilla de `delegate` (`~/.agent-method/bin/delegate:120`, método de todos los proyectos): caso no
  cubierto → si es reversible y no es decisión de producto, elegir lo más simple, seguir y anotarlo en "Supuestos";
  si es producto/permiso/destructivo, hacer el resto y devolver esa parte con opciones y recomendación.
  Evidencia: INS-2026-039 (Copilot `--no-ask-user`, guía de Anthropic, Devin; T3/Orca sin política publicada).
- Rama `fix/cli-standalone-update` (`1d29a2bd`, CLI.4): USO.92 (`10380da6`) ya resuelve el update de Codex bajo
  Orca en master; recomendado borrarla tras comparar (borrar rama remota = confirmación de Carlos).

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- USO.89 en Windows (`EACCES`/`.cmd`).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
