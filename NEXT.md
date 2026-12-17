# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code** — una copia exacta de una web de Awwwards salió en OrchestOS (12-15, Carlos).
Cerrado 12-17 tarde (sesión Opus): prueba con DeepSeek — OpenCode resuelve su modelo en el proceso de tarea
(`f08c5c93`); `dom` y capturas esperan a que termine un loader (`a0b3a8b7`); uso de OpenCode en la barra inferior,
GO 12-17 (`44fb386d`); spec de VER.5 (`a9cfbbfc`). Antes (12-17): VER.2 (`bc328185`), cerrar = podar (`2e2880df`),
paneles 220 px (`52c75eba`), aviso flotante (`43635f6c`).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Etapa 3:** VER.5.2 (reintentar = verificar primero) → VER.5.3 (aprobación pendiente colgada) → VER.5 (GO
   12-17: D1 a, D2 a, D3 **b** — la cifra solo en `result.json`, es métrica interna) → VER.4 → VER.6 + LRN.2.
   Criterio de Carlos (12-17): revisión sin restricciones de más; un fallo del verificador no se cobra al ejecutor ni
   en tokens (INS-2026-042). VER.5.1 cerrado: `docs/done/bloque-VER.md`.
2. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
3. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
4. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- **Retomar aquí (pausa 12-17):** VER.5.2 a medias — Codex detenido por Carlos; diff parcial sin commitear en el
  worktree `.claude/worktrees/ver-pausa-raiz` (5 archivos: harness-worktree-resume.test, cli.ts, tasks.test,
  graph-runner.ts, LEDGER; copia en `/tmp/ver52-parcial.diff`). Spec: `docs/specs/VER.5.2.md`. Re-delegar o revisar.
- **Prueba5 con OpenCode/DeepSeek** (pedido de Carlos 12-17), dos preguntas con recomendación: (1) tarea — carpeta
  vacía y por chat "web de una cafetería: inicio, carta y contacto con formulario" (3 páginas, prueba VER.5.1);
  alternativas: copiar Prueba4 con otra página, o la dicta Carlos. (2) actualizar el dashboard :4242 (pull ff-only,
  build, reinicio) para que corra con VER.5.1 — recomendado sí.
- Prueba4: la tarea FAQ quedó `paused` (retry 5) con el trabajo de DeepSeek en su worktree; sirve para la prueba en
  vivo de VER.5.2 (relanzar → `done` sin llamar al agente).
- Prueba4: ¿restaurar su config (sus ejecutores quedaron en OpenCode/DeepSeek; copia en `/tmp/prueba4-config.bak`)? ¿Borrar
  el "hola" que la sesión 12-17 mandó por error a la sesión de SiteAnalitica?
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` etapa 4, junto a USO.107.

## Sin probar en vivo (se abre ítem solo si NORTE.2 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- VER.3.2 con juez Codex leyendo capturas.
- UX.2a con turno real de agente y vista Dev; VER.3.1b Install real y estado Missing; USO.99 con agente real.
- Gate `model-routing` desfasado desde MET.1.3 (12-08): espera 4 tarjetas y su navegación a Settings › Model routing
  quedó vieja (cae en la página del proyecto). No es regresión de producto.
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
