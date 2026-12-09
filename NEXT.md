# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08, GO): ver la web en vivo, señalar con el puntero, mandarlo al chat y ver el cambio; el
one-shot sin intervención da AI slop. Referencias: `docs/specs/VIS-referencias.md` (Orca Design Mode, Claude
desktop Preview). NORTE.1 retirado (0/3); lo reemplaza NORTE.2 (web desde cero, vuelta señalar→cambio < 2 min).
12-09: VIS.3 `a8eb9caa` (antes/después del elemento al terminar el turno de Dev o integrarse su tarea), VIS.4.1/4.2
`40034ba3`, 4.3/4.4 `724ebe6d`, 4.6 `c4eaf157`, 4.5 `9c52c201` (VIS.4 cerrado); pie con solo números (CLI
`90bf9aee`, servers `e4f957d3`); bloque de Design feedback sin estilos `ca4547f1`. CI verde hasta `0484b83f`.
Cupo de Claude: 7 días reinicia 12-10 16:00 UTC → ejecución en Codex.

## Orden — todo en `/effort medium`
1. ~~USO.89 a/b~~ hecho 12-08.
2. ~~VIS.3, VIS.4.1–4.6~~ hechos 12-09 (Browser como ADE: Figma, atrás/adelante, bandeja flotante, elegir agente,
   pestaña, menú ⋯). Prueba en vivo: `/tmp/vis3-live/*.mjs` (HOME temporal + Vite; `run.mjs` hace turno real Haiku).
3. **VER.1.1** → **VER.1.2** (el ejecutor verifica su propia web: menos vueltas de errores básicos).
4. **NORTE.2** con Carlos, en vivo.
5. VER.3/5/2/4/6, USO.80/82/81/78.1/59/60/70 — solo si una vuelta real los toca.

Feedback de UI de Carlos ("Design Feedback" con Selector/Text/Feedback): verificar en código, corregir con captura.
Sin investigar: `ui:gate chat-context` y `chat-roles` fallan en lo que hace el agente real (contexto del chat,
crear la tarea), no en la UI. Sesiones de Dev con proyecto no pasan por el adaptador falso de los flows (usar turno
real corto con Haiku, como `dev-rewind`).
Pendiente sin ítem: cupo de Claude solo se refresca con pestaña abierta → sondeo del servidor cada 60 s.
Trampa (12-09): en Dev el agente puede proponer una tarea en vez de editar; todo lo que espere "el cambio" debe
cubrir turno con ediciones Y tarea integrada (VIS.3). Codex reporta timeouts de `worktree-contract` en su sandbox;
en local pasan (3514/0): no es regresión.

Al delegar: commitear `PLAN.md` y el spec antes (el preflight del ejecutor lee lo commiteado); `delegate` en
primer plano muere al tope de 10 min del Bash; `delegate qa` pide un archivo spec (en `/tmp` sirve). Tras push de
código: `test:coverage` y `gh run list`. `plan:reconcile` y el pre-commit migran `~/.orchestos/db.sqlite` real.

## Decisiones pendientes de Carlos
- Caché del motor API (12-09): `src/providers/anthropic.ts` sin `cache_control` ni tokens de caché; pesa poco
  (CLI antes que API). ¿Ítem o se deja? Recomendación: ítem solo si se usará el motor API.
- Claude CLI `next` (2.1.340) no se ofrece como update: OrchestOS compara con `latest` (2.1.337 = instalada). Correcto.
- Edit en Dev retrocede solo la conversación; ¿también restaurar los archivos que tocaron los turnos descartados?
- `orchestos.config.yaml` sin commitear (no es del cerebro, probablemente Settings): auxiliary → gpt-6.2-sol sin
  esfuerzo, `executor_judgment: null`. ¿Se commitea?
- `roster.conf`: criterio/qa/analizar de gpt-6.1-sol a gpt-6.2-sol (sin decidir desde el 11-23).

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Árbol sucio = tarea `pending` + "Commit & Run"; nada hardcodeado en quién ejecutó; Memory mecánica, sin LLM.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 (Opus) en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`
  (prueba en vivo de VER.1.1; la 8 se sirve con `npx vite preview` desde una copia con `node_modules`).
