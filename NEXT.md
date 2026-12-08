# NEXT — Norte: de un prompt a una web verificada

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo
Codo a codo (Carlos, 12-08, GO): ver la web en vivo, señalar con el puntero, mandarlo al chat y ver el cambio; el
one-shot sin intervención da AI slop. Referencias: `docs/specs/VIS-referencias.md` (Orca Design Mode, Claude
desktop Preview). NORTE.1 retirado (0/3); lo reemplaza NORTE.2 (web desde cero, vuelta señalar→cambio < 2 min).
12-08: MET.1 cerrado (MET.1.4 `a39691ab`: el chat parte el trabajo en cadena serial).

## Orden — todo en `/effort medium`
1. **VIS.1** (spec `docs/specs/VIS.1.md`) → **VIS.2** (proxy mismo origen + selector; spec por escribir) → **VIS.3**.
   `delegate criterio docs/specs/<ID>.md` en segundo plano, uno a la vez; el cerebro corre gates y prueba en vivo.
2. **VER.1.1** → **VER.1.2** (el ejecutor verifica su propia web: menos vueltas de errores básicos).
3. **NORTE.2** con Carlos, en vivo.
4. VER.3/5/2/4/6, USO.80/82/81/78.1/59/60/70 — solo si una vuelta real los toca.

Al delegar: commitear `PLAN.md` y el spec antes (el preflight del ejecutor lee lo commiteado); `delegate` en
primer plano muere al tope de 10 min del Bash; `delegate qa` pide un archivo spec (en `/tmp` sirve). Tras push de
código: `test:coverage` y `gh run list` antes de seguir. `plan:reconcile` y el pre-commit migran
`~/.orchestos/db.sqlite` real. Las sesiones con proyecto viven en Dev, no en Chat.

## Decisiones pendientes de Carlos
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
