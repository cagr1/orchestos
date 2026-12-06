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
NORTE.1.3 `eddc7c74` (el verde mira la web); NORTE.1.4 `ede554b6`+`781e83d1` (espera 130 min, mata lo que lanzó).
NORTE: 3 `pass` falso; 4 fail (tope de NORTE + `claude -p` huérfano); **5 pass válido 1/3** (`2026-12-06T00-17`);
6 pausada por el límite de 5 h de Claude (no cuenta). Gentle Shell revisado: aporta solo el navegador como
herramienta del agente, que OrchestOS ya tiene solo para el chat (`15fbf64d`, PLAN.md VER.1).

## Orden

1. **NORTE.1** corrida 7 tras el reinicio del cupo de Claude (22:20 Guayaquil; ~6,75 USD y ~28 min cada una): `bun
   run norte` en segundo plano hasta 3 pasadas seguidas (5 cuenta como 1); cada fallo = ítem.
2. **VER.1** + **VER.3** (specs con `/effort high`): VER.1 empieza por dar al ejecutor las herramientas
   `preview_*` de `src/mcp/preview.ts`; recorrer la página y capturar por pantalla. Luego **VER.5** →
   **VER.2**/**VER.4** → **VER.6** → **USO.80**.
3. **USO.82**, **USO.81**, **USO.78.1**, **USO.59**, **USO.60**, **USO.70**/**70.4** — si NORTE.1 los toca.

Trampas: `plan:reconcile` y el pre-commit corren las migraciones sobre `~/.orchestos/db.sqlite` real; `delegate` en
primer plano muere al tope de 10 min del Bash; el preflight del ejecutor lee el ítem de lo commiteado (commitear
PLAN.md antes de delegar); las sesiones con proyecto viven en Dev, no en Chat.
Fix chico del cerebro: `Edit`, nunca Bash (el hook lo niega); tope 40 líneas por delegación. `delegate qa` pide un
archivo spec (en `/tmp` sirve), no una pregunta. Tras push de código: `test:coverage` y `gh run list` antes de seguir.

## Decisiones pendientes de Carlos

- USO.78.1: Solo/Team en Chat sin proyecto.
- PROC.3: `brain-no-code.js` de bloqueo a aviso (recomendación: sí; Claude no relaja hooks sobre sí mismo).
- Sin respuesta desde antes: ¿quitó él `erp-piloto` (12-03 10:36)?; el 12-02 un `pkill -f "codex exec"` pudo cortar
  otro Codex suyo; la lección `5d053a98` pasó a `retired`; pruebas a mano del 11-23; `roster.conf` a gpt-6.2-sol.

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)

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
