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

Hecho 2026-12-05 (sesión 2): USO.86 `ab49ee96` + 86.1 `98f636f4` (solo Manual retiene la tarea del chat), PROC.2
`aded8790` (CI es la puerta, cobertura congelada) + arranque 9,8k→7,7k tokens `98e1244b` (vault `ef9c5d1`), USO.85
`004f6654` (tope por inactividad, techo 2 h), NORTE.1 `a88e3391` (temporal) y `46b6d21a` (aprobaciones = intervención).
NORTE.1 corrida 2 = fail por USO.87; su proyecto queda en `result.temp_dir` de `~/.orchestos/e2e/norte1/2026-12-05T19-56/`.
Antes: PROC.1, PODA.1, USO.83.1, USO.84, GOV.4.1, NORTE.1 script (ver git). Carlos: pausar DREAMING en la app.

## Orden

1. **USO.87** (GO 12-05; spec listo, sin ejecutar: `docs/specs/USO.87.md`) → `delegate mecanico` en segundo plano,
   gates propios, `test:coverage`, `qa`, `bun run build:app`.
2. **NORTE.1** corrida 3 — `bun run norte` en segundo plano (90 min, gasta cupo) hasta 3 pasadas seguidas; cada fallo
   se abre como ítem. Con la primera verde, podar `scripts/ui-gate/` (PROC.1 fila 19).
3. **USO.82**, **USO.81**, **USO.78.1**, **USO.59**, **USO.60** — si NORTE.1 los toca.
4. **VER.1** + **VER.3** → **VER.5** → **VER.2**/**VER.4** → **VER.6** (rumbo y fuentes: `docs/specs/VER-rumbo.md`;
   `/effort high` para los specs de VER.1, VER.2 y VER.3) → **USO.80**; **PROC.3** cuando Carlos decida los hooks
   que gobiernan a Claude; **USO.70**/**70.4** si NORTE.1 los toca.

Trampas de esta sesión: `plan:reconcile` y el pre-commit corren las migraciones sobre `~/.orchestos/db.sqlite` real;
`delegate` en primer plano muere al tope de 10 min del Bash (usar segundo plano); el ítem debe existir en PLAN.md
antes de delegar (el preflight lo exige); las sesiones con proyecto viven en Dev, no en Chat.
Fix chico del cerebro: `Edit`, nunca Bash (el hook lo niega); tope 40 líneas por delegación. `delegate qa` pide un
archivo spec (en `/tmp` sirve), no una pregunta. Tras push de código: `test:coverage` y `gh run list` antes de seguir.

## Decisiones pendientes de Carlos

- Usuario principal "sabe qué quiere y no programa bien", diff como modo avanzado (USO.84). Recomendación: sí.
- USO.78.1: Solo/Team en Chat sin proyecto.
- Sin respuesta desde antes: ¿quitó él `erp-piloto` (12-03 10:36)?; el 12-02 un `pkill -f "codex exec"` pudo cortar
  otro Codex suyo; la lección `5d053a98` pasó a `retired`; pruebas a mano del 11-23; `roster.conf` a gpt-6.2-sol.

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
