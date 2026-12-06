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

Hecho 2026-12-05 (sesión 3): rumbo de verificación `docs/specs/VER-rumbo.md` (`07f31a1a`: por qué no entrega buen
código, cómo lo hacen Stripe/Spotify/OpenAI/Anthropic/StrongDM/Cursor, VER.3–6 y PROC.3); USO.87 `e8e51574`;
NORTE.1.3 `eddc7c74` (el verde mira la web); NORTE.1.4 `ede554b6` (espera 130 min, mata lo que lanzó).
NORTE corridas: 3 = `pass` falso (blancos por imágenes diferidas; no contaba la web); 4 = fail (el ejecutor gastó 90
min armando su propia verificación visual; quedó un `claude -p` huérfano 1 h 31 min); 5 = en curso al cerrar
(`/tmp/norte-run5.log`, `~/.orchestos/e2e/norte1/`). Antes: sesión 2 y anteriores en git.

## Orden

1. **NORTE.1** corrida 5: leer `result.json` (`web`, `leftovers`) y `pgrep -f orchestos-norte-` vacío → cerrar
   NORTE.1.4. Seguir hasta 3 pasadas seguidas (`bun run norte` en segundo plano, ≤130 min); cada fallo = ítem.
2. **VER.1** + **VER.3** (specs con `/effort high`): `verify` también como herramienta del ejecutor; recorrer la
   página y capturar por pantalla. Luego **VER.5** → **VER.2**/**VER.4** → **VER.6** → **USO.80**.
3. **USO.82**, **USO.81**, **USO.78.1**, **USO.59**, **USO.60** — si NORTE.1 los toca; **PROC.3** cuando Carlos
   decida `brain-no-code.js` (aviso en vez de bloqueo); **USO.70**/**70.4** si NORTE.1 los toca.

Trampas: `plan:reconcile` y el pre-commit corren las migraciones sobre `~/.orchestos/db.sqlite` real; `delegate` en
primer plano muere al tope de 10 min del Bash; el preflight del ejecutor lee el ítem de lo commiteado (commitear
PLAN.md antes de delegar); las sesiones con proyecto viven en Dev, no en Chat.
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
