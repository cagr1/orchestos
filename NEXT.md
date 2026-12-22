# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code.** **Prioridad (Carlos 12-17): cerrar los errores de las pruebas.**
Cerrado 12-21: NORTE.2.17 (`6eef237f`), bloque NAT. Integrado en NORTE.2.18: revisión visual en una llamada
(`3d9e6c66`), aviso de contexto y velocidad como gate (`6ec0c986`), terminal del orquestador (`67758292`). Sigue abierto
NORTE.2.16 (`c89437e6`): el atasco del navegador se reprodujo bajo Bun con capturas de página completa.
Excel/texto/PDF los escribe cualquier agente por código (probado en vivo con Claude: `.xlsx` con fórmulas); la
verificación solo comprueba que existan salvo criterio ejecutable. **Principio NAT (Carlos 12-18, GO):** guiar a los agentes con meta verificable, no
apretarlos; el CLI corre como nativo y cada diferencia justifica qué protege (`docs/done/evidence/DIAG-harness-macro-astra.md`).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
0b. **Primero, si Carlos ya repitió la web desde cero** (proyecto nuevo, brief `docs/done/evidence/PRUEBA6-pedido.md`):
   desglose por paso desde los registros. Referencia: 34 min con tres intervenciones. No medir nada mientras él prueba.
0c. **NORTE.2.18, inspección profunda.** Corridas completas; tabla y hallazgos en
   `docs/done/evidence/NORTE.2.18-inspeccion.md`. Retoque: 58 → 23 s. Foto: 270 → 47 s. **Sigue: el pedido 2 (página nueva, 3,2 × más
   lento)**: medir las esperas entre comprobaciones, juez y orquestador (~70 s) y recortarlas; que el turno final reciba
   la evidencia (`task-report.ts:213`). Luego puntuación a ciegas. Medir: `bun scripts/norte/compare.mjs --only 2 --side A
   --date <nueva>` y `bun scripts/norte/report.mjs <nueva> 2026-12-21`. Pendiente menor: publicar desde el chat en
   Auto-edit se deniega en vez de preguntar (falta la tarjeta).
   Base: `~/.orchestos/e2e/compare/base-prueba6b.bundle` (no borrar).
0c2. **NORTE.2.19, tras la página nueva:** podar las instrucciones a los agentes por grupos y repetir los cinco pedidos;
   si nada empeora, se borran. Regla y pasos en `PLAN.md`.
0d. **NORTE.2.16, lo que falta:** el servidor de la página no vuelve solo tras Update; textos intermedios en inglés;
   ~10 pasadas de captura por pedido; dos proyectos con build y el mismo puerto; buscar `recovered:` (cuelgue).
1. **USO.93: una corrida limpia.** Prueba6 (12-21) entregó la web, pero con tres intervenciones; los 4
   fallos están corregidos (`docs/done/evidence/PRUEBA6-resultado.md`). Falta una corrida con dos tareas encadenadas que
   termine sola. Propuesta: los datos reales de la web (precios, dirección, horario), que hoy son inventados.
   - A observar: tarjeta "Queued" → corriendo con su franja; el orquestador abre la web en su turno automático.
   - Abierto: el mismo modelo revisó las imágenes que hizo; el criterio visual sin web queda "unverified"; el panel
     Files no se refresca al integrar una tarea.
   - Pendiente: `node scripts/ui-gate/run.mjs ver2-live` (actualizado en NAT.5.3, sin corrida completa).
   - Monitor de contexto sin medir en `agentic` multironda y Codex app-server (`tool-call.ts:746`,
     `codex-app-server.ts:1400`); franja de 93.1 vacía si Codex solo edita.
2. **El 2027-01-03 acaba la promo 2x de Anthropic:** avisar a Carlos y volver al reparto de modelos anotado en
   `~/.agent-method/roster.conf` (`delegate` también lo recuerda desde ese día).
3. **Etapa 3:** VER.5 (GO 12-17: D1 a, D2 a,
   D3 **b**) → VER.4 → VER.6 + LRN.2. VER.5.4 en PLAN.
4. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
5. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
6. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- ¿Borrar 4 worktrees del 12-17/18 ya integrados? `nat-codex-manual-roots`, `nat-reparto-capacidad`,
  `ver-juez-imagenes`, `ver-rol-orquestador`.
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` etapa 4, junto a USO.107.
- ¿Borrar los rastros de prueba 12-17/18? Mensajes "PRUEBA-DESAPARECE" (chat general y prueba1), 2 sesiones
  "Prueba de OrchestOS (USO.93.1)", tareas `chat-7a5c66af`/`chat-cd32d858` y en prueba1 `notes/live-check*.md`,
  `notes/{followup,verifier}-check.md` y `notes/integration-check*.md`.
- GO para pasar "notas de versión" (`IDEAS.md`) a `PLAN.md`; recomendación: tras el lote de arreglos.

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
- Dashboard 4242: log en `/tmp/dashboard-4242.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
