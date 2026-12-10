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
12-10 (sesión 3): 2.13 `513c2b13`; 2.6 partido `ebb809da`; ensayo 6 pasa. 12-10 (sesión 2): 2.7 `44d783c2`; 2.9 `ffc9cf8c`; 2.8 `af5dcc9d` (Sol); 2.10 `18bc0cd4`+`dc2492f6`; 2.11/2.12
`1430c6c2`; ensayo falla rápido `548cb615`; ensayos 4–5 `42d65180`, `47a67270`; USO.89 anotado `788b0ac2`.

## Orden — todo en `/effort medium`
1. **NORTE.2 en vivo con Carlos.** Ensayo 6 pasó A (2 min 14 s), B (44 s) y C (3 min 43 s, QA pass):
   `docs/done/evidence/NORTE.2.1/ensayo-6.json`. 2.13 cerrado `513c2b13` (el panel adopta el servidor del agente).
2. **NORTE.2.6** (2.6a: quitar topes, aviso 90 s, detener a 5 min) — spec `docs/specs/NORTE.2.6.md`. Ejecutor paró
   5 veces por casos no cubiertos: la plantilla de `delegate` (`~/.agent-method/bin/delegate:120`, "para y
   repórtalo") prevalece sobre la regla de ambigüedad del spec. Decisión de Carlos pendiente (abajo). Luego 2.6b.
3. Anotado: el agente deja 4 terminales de dev abiertas (install/dev repetidos). Después: paralelo (`IDEAS.md` #56).

Trampas: no editar `src/` mientras corre un ejecutor delegado o un ensayo (usan el árbol: Sol abortó 2.8 la 1.ª vez).
Esperas en background por archivo o PID, nunca `pgrep -f "<patrón>"` (se encuentra a sí mismo y no termina).
`pkill -f "cli.ts dashboard --port"` mata también el 4242 de Carlos: matar por PID. `grep`/`find` del shell de Claude
Code son funciones: usar `/usr/bin/grep` si fallan. Tras push de código: `test:coverage` siempre (2.10 dejó CI rojo).
Subagentes o agentes de prueba Claude suben su cupo → arneses y delegación con Codex. PNG de
`docs/done/evidence/` en `.gitignore`: evidencia en `.json`/`.log`. `worktree-contract` y `task-report` a veces
vencen los 5 s bajo carga: repetir la cobertura antes de tratarlo como regresión. Preflight del ejecutor no acepta
IDs anidados (NORTE.2.x): usa el padre. `delegate` en primer plano muere al tope de 10 min del Bash: en background.

## Decisiones pendientes de Carlos
- NORTE.2.6: (1, recomendado) plantilla de `delegate`: caso no cubierto → elegir lo más simple, anotar y seguir;
  parar solo si rompe "No tocar" o borra datos; (2) lo implementa el cerebro; (3) seguir completando el spec.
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
