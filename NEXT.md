# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar, mandarlo al chat y ver el cambio (NORTE.2). Ensayo
automático antes de llamar a Carlos: `node scripts/live/norte2-ensayo.mjs <out>` (A ≤ 15 min, B ≤ 3, C ≤ 10).
12-11: USO.90 cerrado (90.1 `315b4f1b`, 90.2+90.4 `11bec780`, 90.3 `764596e6`: tests sin restos, Storage con Test
projects / Missing folders, 1,68 GB limpiados); USO.91.1 `16d08700` (`test:fast` 70 s); USO.92 update de Codex
bajo Orca `10380da6`; preflight `1e30f14f`; iconos `1e42b7aa`, `271a8727`, `cfd235ca`. Tarde 12-11: USO.94 editor y diff
como VS Code `b3c3535d` (gate nuevo `editor-languages`, capturas en `docs/done/evidence/USO.94/`); feedback de
Carlos en vivo: editor con fondo propio en 4 temas + pie con ruta completa `dc8366e4`, input de Chat/Dev a 14 px
`bb541178`; CI rojo por orden de readdir `26533dde`; gate `chat-context` alineado a NORTE.2.3 `efc5ef09`.

## Orden — todo en `/effort medium`
0. **VIS.6.4** — disposición y edición continua (VIS.6 §4 + prueba integrada a 1280/1440 con agente real). Arranque
   parcial en worktree `/private/tmp/vis6-run.qka9Na/four` (ResizableAside, dev-browser; spec y notas en
   `.git/vis6-pausa/`). Worktree `two` ya integrado: se puede borrar. Cerrados 12-12: 6.2 `8188e181`, 6.3 `027ace16`,
   USO.95 prompt ↔ herramientas `2fa252f5`; CI verde.
   Roster: Codex sin cupo 12-12 → `DELEGATE_ROSTER=.git/roster-claude.conf` (Opus QA y delicado, Sonnet mecánico,
   Haiku leer; Carlos). Con Codex de vuelta, QA = Sol 6.2 medium (Carlos). Ver "Clear…" de Settings → Browser en vivo
   (en captura se ve relleno, quizá foco).
1. **USO.93** — micro-interacciones: grabar Orca y Claude Desktop con agente trabajando; primer lote estado del
   agente (sidebar + pestaña) y entrada de bloques en el hilo.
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
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
