# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code** — una copia exacta de una web de Awwwards salió en OrchestOS (12-15, Carlos).
Cerrado 12-17 23h: Update ya no falla con "port 4242 is still in use" (`b56efd39`); Carlos reinició y anduvo.
Cerrado 12-18: USO.93.2 (`6dcde0d5`, rescatado del worktree borrado, 4 defectos de `qa` corregidos, en vivo) y
USO.93.3 (`92197541`, fallo del verificador pausa sin cobrar, en vivo). Abierto USO.109 con GO y spec (`ee5295ba`).
Cerrado 12-17 noche: Prueba5 (sitio aprobado e integrado), `ecede1da`, USO.93 con GO (`a1a765c1`), USO.93.1 (`19d7e4da`).
**Prioridad de Carlos (12-17): cerrar los errores que van saliendo en las pruebas.**

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **USO.93** (`docs/specs/USO.93-orquestacion-visible.md`, GO 12-17): 93.1, 93.2 y 93.3 cerrados (12-18, en vivo).
   Sigue **93.4** lo aprobado entra solo si pasan gates, base vigente y sin conflictos.
   Luego **USO.109** (GO 12-18, spec `docs/specs/USO.109-spec.md`): ningún CLI encerrado en su proyecto; mismas
   capacidades para todos.
2. **Errores de las pruebas, sin ítem aún:** Run desde el dashboard pone `retry_count` en 0 aunque el intento ya se
   gastó (`tasks.ts:697`, hallazgo `qa` 93.3); el primer turno dice "Todavía no se ha ejecutado… o te pedirá
   aprobarla" aunque la tarea arrancó sola (12-18); DeepSeek en la tarea del sitio llegó a 209k/128k de contexto
   (`prueba5/runs/2026-12-18-01-52.log`); "QA no pudo revisar: claude not found in PATH" (00:44Z) sin causa
   (`~/.local/bin` estaba en el PATH); la franja de 93.1 no muestra actividad de Codex (no emite `agent_activity`).
3. **Etapa 3:** Prueba6 (mismo pedido sin instrucciones, carpeta vacía) → VER.5.3 → VER.5 (GO 12-17: D1 a, D2 a,
   D3 **b**) → VER.4 → VER.6 + LRN.2. VER.5.4 en PLAN.
4. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
5. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
6. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` etapa 4, junto a USO.107.
- ¿Borrar los rastros de prueba de la sesión 12-17? Mensajes "PRUEBA-DESAPARECE" (chat general "Tu eres una
  agente…" y prueba1), 2 sesiones "Prueba de OrchestOS (USO.93.1)", `prueba1/notes/live-check*.md`, y de 12-18
  `prueba1/notes/{followup,verifier}-check.md` con sus tareas `chat-7a5c66af` y `chat-cd32d858`.
- GO para pasar "notas de versión" (`IDEAS.md`) a `PLAN.md`; recomendación: tras USO.109.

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
