# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar con el puntero, mandarlo al chat y ver el cambio. NORTE.2:
web desde cero, primera versión rápida, vuelta señalar→cambio < 2 min. Antes de llamar a Carlos, el ensayo
automático (`node scripts/live/norte2-ensayo.mjs <out>`, agentes Codex; A ≤ 15 min, B ≤ 3, C ≤ 10, A falla → corta; `--smoke` sin cupo) tiene que pasar
A, B y C. Principio (12-10): OrchestOS es capa leve; nada que juegue contra el agente (sin topes de reloj).
12-10: USO.81 `bf8edbc5`; NORTE.2.1 ensayo `d740bdf9`; 2.4 git al registrar `984c9b7b`; 2.3 Dev edita
`c2243d8b`; 2.2 preview reintenta `a9c037b9`; 2.5 turno sin corte a 2 min `7547703e`; plan 2.6–2.10 `e5d15ac1`,
decisiones `d839c938`. Ensayo 3: A pasa en 3 min 6 s; B y C fallan (causas en PLAN). Roster sin Sonnet (vault `d960d56`).

## Orden — todo en `/effort medium`
1. **NORTE.2.7** Enter con adjunto subiendo se pierde (`AgentComposer.tsx:763`); fix + script acepta cola.
2. **NORTE.2.8** tarea parte de la foto del árbol de Dev (decidido: opción a).
3. **NORTE.2.9** verify-web con Vite sin `build`. 4. **NORTE.2.10** token de `run_in_terminal`, captura en blanco.
5. **NORTE.2.6** sin topes de reloj; inactividad 90 s aviso / 5 min recupera (spec para Sol; inventario de topes:
   rehacer con `delegate leer` si `/tmp/n26-leer.log` no existe).
6. Ensayo 4 completo; si A+B+C pasan → NORTE.2 en vivo con Carlos. Después: agentes en paralelo (`IDEAS.md` #56).

Feedback de UI de Carlos ("Design Feedback"): verificar en código, corregir con captura. Pendiente sin ítem: cupo
de Claude solo se refresca con pestaña abierta → sondeo del servidor cada 60 s.
Trampas: subagentes o agentes de prueba Claude suben su cupo → arneses y delegación con Codex (12-10). PNG de
`docs/done/evidence/` en `.gitignore`: evidencia en `.json`/`.log`. `worktree-contract` y `task-report` a veces
vencen los 5 s bajo carga: repetir la cobertura antes de tratarlo como regresión. Preflight del ejecutor no acepta
IDs anidados (NORTE.2.x): usa el padre.

Al delegar: commitear `PLAN.md` y el spec antes (el preflight del ejecutor lee lo commiteado); `delegate` en
primer plano muere al tope de 10 min del Bash; `delegate qa` pide un archivo spec (en `/tmp` sirve). Tras push de
código: `test:coverage` y `gh run list`. `plan:reconcile` y el pre-commit migran `~/.orchestos/db.sqlite` real.

## Decisiones pendientes de Carlos
- Rama `fix/cli-standalone-update` (`1d29a2bd`, CLI.4: actualizar Codex standalone fuera del home de sesión) sin
  integrar. ¿Se trae a master?
- Caché del motor API (12-09): `src/providers/anthropic.ts` sin `cache_control` ni tokens de caché; pesa poco
  (CLI antes que API). ¿Ítem o se deja? Recomendación: ítem solo si se usará el motor API.
- Edit en Dev retrocede solo la conversación; ¿también restaurar los archivos que tocaron los turnos descartados?
- `orchestos.config.yaml` sin commitear (¿Settings?): auxiliary → gpt-6.2-sol, `executor_judgment: null`. ¿Commit?
- `roster.conf`: criterio/qa/analizar de gpt-6.1-sol a gpt-6.2-sol (sin decidir desde el 11-23).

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
