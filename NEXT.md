# NEXT — Norte: de un prompt a una web verificada

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo

Un recorrido: prompt → web funcionando y verificada, sin salir del chat; nada que no lo sirva hasta que NORTE.1 pase
3 veces seguidas (revisión crítica del 12-04, `docs/specs/PODA-1-medicion.md`; esencia en `AGENTS.md`). Cómo se
verifica: `docs/specs/VER-rumbo.md` — determinista antes que juicio, la verificación es herramienta del agente, el
juez LLM solo para lo que no se ejecuta.
12-08: NORTE.1.5 `5efe531b`, MET.1.1 `d1bd376d`, MET.1.2 `b2e378c9`, MET.1.3 `393084ea` (probados en vivo; detalle en
`PLAN.md`). NORTE 10–11 con Luna: fail (EPERM arreglado `7a8b2723`; luego 3 QA fail con la web en una tarea).

## Recomendación para Opus (2026-12-08)
Mantener NORTE.1 y los cuatro roles. Adelantar una prueba de VER.5 antes de la próxima corrida completa.
- **VER.5** — En una web guardada de NORTE, comprobar en el navegador qué hace un botón. En una copia, romper solo su acción y conservar su aspecto. Evaluar ambas con el mismo criterio y guardar los dos veredictos del QA actual. Repetir tras VER.1 y VER.3. La mejora queda demostrada si QA aprueba la original y detecta la acción rota que antes dejó pasar.
- **MET.1.4** — Propuesta para el spec: el orquestador decide si conviene dividir la tarea según sus dependencias. El criterio de éxito es que el recorrido pedido funcione en la entrega integrada, tanto con un ejecutor como con varios.

## Orden — todo en `/effort medium` (no queda spec que pida high salvo VER.2)

1. **NORTE.1** (0/3), una a la vez; `bun run norte` ya exige la config, el ejecutor configurado y cupo (NORTE.1.5;
   el horario pico no se mira: el exceso del 12-07 fue Opus escribiendo código); cada fallo = ítem. Si `leftovers` > 0, mirar
   `leftover_commands` en su `result.json`. Antes de la próxima: **MET.1.4** (GO 12-08; spec por escribir desde `docs/specs/MET.1.4-mapa.md`: hoy el chat crea
   una tarea por turno, `create_task` no lleva dependencias y el auto-run no encadena; serial por decisión, sin
   paralelismo) — con Luna, una sola tarea con toda la web no pasa QA (corrida 11).
2. **VER.1.1** → **VER.1.2** → **VER.3.1** → **VER.3.2**: `delegate criterio docs/specs/<ID>.md` en segundo plano,
   uno a la vez; el cerebro corre los gates y la prueba en vivo de cada spec, y cierra con un commit por ítem.
3. **VER.5** (medir recall y escapes) → **VER.2** (spec en `/effort high`) / **VER.4** → **VER.6** → **USO.80**.
4. **USO.82**, **USO.81**, **USO.78.1**, **USO.59**, **USO.60**, **USO.70**/**70.4** — si NORTE.1 los toca.

Al delegar: commitear `PLAN.md` y el spec antes (el preflight del ejecutor lee lo commiteado); `delegate` en
primer plano muere al tope de 10 min del Bash; `delegate qa` pide un archivo spec (en `/tmp` sirve). Tras push de
código: `test:coverage` y `gh run list` antes de seguir. `plan:reconcile` y el pre-commit migran
`~/.orchestos/db.sqlite` real. Las sesiones con proyecto viven en Dev, no en Chat.

## Decisiones pendientes de Carlos

- `roster.conf`: criterio/qa/analizar de gpt-6.1-sol a gpt-6.2-sol (sin decidir desde el 11-23).
- Modelo de NORTE (`PLAN.md` § Decisiones pendientes).

## Sin explicar

- Cupo de 7 días de Claude: 71 % → 25 % entre las 09:51 y las 10:13 del 12-08, con ~1 USD gastado (`PLAN.md`
  corrida 11).
- Settings › Tasks, columna Agent: resuelve con la config actual, no con lo que ejecutó (`tasks.ts:171`).

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)

- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes

- Árbol sucio = tarea `pending` + "Commit & Run" en el hilo (revisado 2026-12-01: tiene salida reversible).
- Nada hardcodeado en quién ejecutó una tarea; Memory = entrada mecánica por tarea, sin LLM.

## Entorno

- Dashboard 4242: log en `/tmp/orchestos-dashboard.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (commit base `04e635b`); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 (Opus) en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`
  (prueba en vivo de VER.1.1; la 8 se sirve con `npx vite preview` desde una copia con `node_modules`).
