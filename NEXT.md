# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08, GO): ver la web en vivo, señalar con el puntero, mandarlo al chat y ver el cambio; el
one-shot sin intervención da AI slop. Referencias: `docs/specs/VIS-referencias.md` (Orca Design Mode, Claude
desktop Preview). NORTE.1 retirado (0/3); lo reemplaza NORTE.2 (web desde cero, vuelta señalar→cambio < 2 min).
12-08: VIS.2.1 `a0bf2072`, USO.89 `cef81ffb`, VIS.2.2 `0d443055` (Select en el Preview → bloque al composer).
Señalamientos de Carlos cerrados 12-08 tarde: aviso de versión como notificación `b3dbb3d6`, acento propio de
Graphite/Carbon `d6aec1b4`, modelo y esfuerzo separados `09526210`, Edit en el mismo mensaje (Chat `e91ca567`, Dev
`f29f9f86`), resize sin línea `71bb8e2d`, pestañas de Dev en la barra superior `a08ede0e`/`208a8035`, divisor del
inspector hasta arriba `210b816f`, alertas sin borde rojo `ef64a4f9`, colores de git en el explorador `83ab948b`.
Cupo de Claude: 7 días reinicia 12-10 16:00 UTC → ejecución en Codex.

## Orden — todo en `/effort medium`
1. ~~USO.89 a/b~~ hecho 12-08.
2. **VIS.2.3** (captura recortada del elemento; spec por escribir) → **VIS.3**. `delegate criterio
   docs/specs/<ID>.md` en segundo plano, uno a la vez; el cerebro corre gates y prueba en vivo (`/tmp/vis22-live/run.mjs`:
   HOME temporal + Vite + Browser + Select; si `/tmp` se limpió, rehacer desde `docs/done/evidence/VIS.2.2/`).
3. **VER.1.1** → **VER.1.2** (el ejecutor verifica su propia web: menos vueltas de errores básicos).
4. **NORTE.2** con Carlos, en vivo.
5. VER.3/5/2/4/6, USO.80/82/81/78.1/59/60/70 — solo si una vuelta real los toca.

Carlos manda feedback de UI con su herramienta (bloques "Design Feedback" con Selector/Text/Feedback): cada punto se
verifica en código y se corrige con captura; si choca con archivos del ejecutor, se anota y va después.
Sin investigar: `ui:gate chat-context` y `chat-roles` fallan en lo que hace el agente real (contexto del chat,
crear la tarea), no en la UI. Sesiones de Dev con proyecto no pasan por el adaptador falso de los flows (usar turno
real corto con Haiku, como `dev-rewind`).
Pendiente sin ítem: el cupo de Claude solo se refresca con una pestaña abierta (sondeo del navegador); propuesta:
sondeo del servidor cada 60 s + antigüedad visible si > 2 min.

Al delegar: commitear `PLAN.md` y el spec antes (el preflight del ejecutor lee lo commiteado); `delegate` en
primer plano muere al tope de 10 min del Bash; `delegate qa` pide un archivo spec (en `/tmp` sirve). Tras push de
código: `test:coverage` y `gh run list` antes de seguir. `plan:reconcile` y el pre-commit migran
`~/.orchestos/db.sqlite` real. Las sesiones con proyecto viven en Dev, no en Chat.

## Decisiones pendientes de Carlos
- Edit en Dev retrocede solo la conversación; ¿también restaurar los archivos que tocaron los turnos descartados?
- `roster.conf`: criterio/qa/analizar de gpt-6.1-sol a gpt-6.2-sol (sin decidir desde el 11-23).

## Sin explicar
- Cupo de 7 días de Claude: 71 % → 25 % en 22 min del 12-08 con ~1 USD gastado. Settings › Tasks › Agent resuelve
  con la config actual, no con lo que ejecutó (`tasks.ts:171`).

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Árbol sucio = tarea `pending` + "Commit & Run" en el hilo (revisado 2026-12-01: tiene salida reversible).
- Nada hardcodeado en quién ejecutó una tarea; Memory = entrada mecánica por tarea, sin LLM. Horario pico: no se mira.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dashboard.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 (Opus) en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`
  (prueba en vivo de VER.1.1; la 8 se sirve con `npx vite preview` desde una copia con `node_modules`).
