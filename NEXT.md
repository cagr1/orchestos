# NEXT — Norte: de un prompt a una web verificada

Un solo presente. Orden e ítems: `PLAN.md` § "Norte". Reglas: `AGENTS.md`. Lo cerrado: `docs/done/` y git.
`NEXT.md` anterior, con sus trampas: `docs/done/next-hasta-2026-12-04.md` (histórico). Este archivo no pasa de 60
líneas ni lleva "Trampas": una trampa que se repite se vuelve check o se quita su causa (PROC.1).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo 2026-12-04

GO de Carlos al plan de la revisión crítica (`~/Projects/MemoriesMD/outputs/2026-12-04-orchestos-revision-critica.md`),
con medición propia en `docs/specs/PODA-1-medicion.md`. La esencia del 2026-12-01 no cambia (`AGENTS.md` § Esencia).
Cambia el foco: un recorrido (prompt → web funcionando y verificada, sin salir del chat) y nada que no lo sirva hasta
que NORTE.1 pase 3 veces seguidas. Lo demás está congelado en `PLAN.md`, no borrado.

Estado: USO.78 cerrado (`a4262390`; CI verde; en vivo `docs/done/evidence/USO.78-live.log`; `test:coverage` 3461/0).
`PLAN.md` pasó de 1.617 a 386 líneas: 117 cerrados a `docs/done/bloque-*.md`. Hecho después: USO.83 `a486d6b5`,
PODA.1a `85fbea22` (−2.319 líneas), mutación fuera `889bf8db`, nocturnas apagadas (`launchctl disable`). Siguiente:
PROC.1 filas 16–17 y PODA.1 cerrados (2026-12-05). USO.83.1 cerrado. PROC.1, GOV.4.1 y USO.84 cerrados. NORTE.1: script listo (`bun run norte`), línea base 1 = fail → USO.86
(diagnóstico) y USO.85 (decisión de Carlos: tope por inactividad). La Cosecha conserva sus 2 commits `chore(tasks)` y su `tasks.yaml` como registro de dónde falló el sistema
(Carlos, 2026-12-05): no se limpian. Carlos: pausar DREAMING en la app.

## Orden

1. **USO.83** — internos de OrchestOS en el repo del usuario (daño a terceros: primero).
2. **PROC.1** y **PODA.1** — por fila, con GO de Carlos; abaratan todo lo que sigue.
3. **NORTE.1** — prueba de punta a punta repetible; su línea base ordena lo demás. Su primera corrida es el gate en
   vivo de USO.59 y USO.60.
4. **USO.82**, **USO.81**, **USO.78.1** — tropiezos ya vistos en ese recorrido.
5. **VER.1** → **USO.80** → **VER.2**. Effort (Carlos, 2026-12-04): `/effort high` solo para escribir los specs de
   VER.1 y VER.2; todo lo demás en medium.
6. **USO.70** / **USO.70.4** — solo la fila que NORTE.1 toque.

## Decisiones pendientes de Carlos

- Usuario principal "sabe qué quiere y no programa bien", con el diff como modo avanzado (`VISION.md` y la esencia
  de `AGENTS.md` dicen cosas distintas). Recomendación: sí.
- Editor y terminal de Dev: se quedan como modo avanzado. Recomendación: sí; OCR y PDF salen (PODA.1 filas 6–7).
- Mutación: aparcada fuera del árbol hasta después de NORTE.1 (PROC.1 fila 13). Recomendación: sí.
- Filas de `docs/specs/PODA-1-medicion.md` con GO.
- USO.83: ¿OrchestOS commitea sus tareas en la historia del usuario? USO.78.1: Solo/Team en Chat sin proyecto.
- Sin respuesta desde antes: ¿quitó él `erp-piloto` (12-03 10:36)?; el 12-02 un `pkill -f "codex exec"` pudo cortar
  otro Codex suyo; la lección `5d053a98` pasó a `retired` (reversible con `setInstinctStatus`); pruebas a mano del
  11-23 (Copy largo, selección en Dev, effort = Model routing); `roster.conf` a gpt-6.2-sol.

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)

- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; pausas por cupo, contexto, rondas, 3 intentos y error del juez.
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes

- Árbol sucio = tarea `pending` + "Commit & Run" en el hilo (revisado 2026-12-01: tiene salida reversible).
- Nada hardcodeado en quién ejecutó una tarea; Memory = entrada mecánica por tarea, sin LLM.
- Peso de `main.js` aceptado; no se reabre sin síntoma medido.

## Entorno

- Dashboard 4242: log en `/tmp/orchestos-dashboard.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (commit base `04e635b`); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
