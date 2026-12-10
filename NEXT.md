# NEXT — Codo a codo: señalar en el navegador e iterar

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08): ver la web en vivo, señalar con el puntero, mandarlo al chat y ver el cambio. NORTE.2:
web desde cero, primera versión rápida, vuelta señalar→cambio < 2 min. Antes de llamar a Carlos, el ensayo
automático (`node scripts/live/norte2-ensayo.mjs <out>`, agentes Codex; A ≤ 15 min, B ≤ 3, C ≤ 10, A falla → corta;
`--smoke` sin cupo) tiene que pasar A, B y C. Principio: OrchestOS es capa leve; sin topes de reloj al agente.
12-10 (sesión 2): 2.7 `44d783c2`; 2.9 `ffc9cf8c`; 2.8 `af5dcc9d` (Sol); 2.10 `18bc0cd4`+`dc2492f6`; 2.11/2.12
`1430c6c2`; ensayo falla rápido `548cb615`; ensayos 4–5 `42d65180`, `47a67270`; USO.89 anotado `788b0ac2`.

## Orden — todo en `/effort medium`
1. **NORTE.2.13 — PRIORIDAD ÚNICA (Carlos, 12-10).** El agente cumple (ensayo 5: web en ~3 min, `preview_*` la ve)
   pero la fase no concluye: el panel Browser nunca muestra el servidor. Su `POST /api/dev-processes` (auto-arranque,
   `DevPreviewPanel.tsx:~437`) quedó 786 s sin respuesta y el bucle del panel espera ahí. Reproducir solo ese POST
   (mismo comando que el agente, `npm install && npm run dev`, a la vez) y ver dónde se queda; que el panel tome el
   servidor vivo del agente sin esperar su propio POST. Detalle y evidencia: PLAN NORTE.2.13, `ensayo-5.json`.
   El ensayo ya registra `diagnosis` (requests sin terminar + `/api/health`) al fallar una fase.
2. **NORTE.2.6** sin topes de reloj — spec listo `docs/specs/NORTE.2.6.md` → `delegate criterio` con el árbol limpio.
3. Ensayo 6 completo; si A+B+C pasan → NORTE.2 en vivo con Carlos. Después: agentes en paralelo (`IDEAS.md` #56).

Trampas: no editar `src/` mientras corre un ejecutor delegado o un ensayo (usan el árbol: Sol abortó 2.8 la 1.ª vez).
Esperas en background por archivo o PID, nunca `pgrep -f "<patrón>"` (se encuentra a sí mismo y no termina).
`pkill -f "cli.ts dashboard --port"` mata también el 4242 de Carlos: matar por PID. `grep`/`find` del shell de Claude
Code son funciones: usar `/usr/bin/grep` si fallan. Tras push de código: `test:coverage` siempre (2.10 dejó CI rojo).
Subagentes o agentes de prueba Claude suben su cupo → arneses y delegación con Codex. PNG de
`docs/done/evidence/` en `.gitignore`: evidencia en `.json`/`.log`. `worktree-contract` y `task-report` a veces
vencen los 5 s bajo carga: repetir la cobertura antes de tratarlo como regresión. Preflight del ejecutor no acepta
IDs anidados (NORTE.2.x): usa el padre. `delegate` en primer plano muere al tope de 10 min del Bash: en background.

## Decisiones pendientes de Carlos
- Rama `fix/cli-standalone-update` (`1d29a2bd`, CLI.4) sin integrar. ¿Se trae a master?
- Caché del motor API (`src/providers/anthropic.ts` sin `cache_control`). Recomendación: ítem solo si se usa el motor API.
- Edit en Dev retrocede solo la conversación; ¿también restaurar los archivos de los turnos descartados?
- `roster.conf`: criterio/qa/analizar de gpt-6.1-sol a gpt-6.2-sol (sin decidir desde el 11-23).
- `orchestos.config.yaml` sin commitear (auxiliary → gpt-6.2-sol): no afecta NORTE.2; queda así (Carlos, 12-10).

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
