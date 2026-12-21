# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code.** **Prioridad (Carlos 12-17): cerrar los errores de las pruebas.**
Cerrado 12-21: bloque NAT completo (`docs/done/bloque-NAT.md`): NAT.3.1 (`d94b1afc`), NAT.5.4 (`32465b10`), NAT.5.2
(`abe0ca82`), NAT.5.3 (`3d59fcb4`), NAT.4.1 (`6bdc91df`). Antes: lote 12-19/20 (`docs/done/bloque-USO.md`).
Excel/texto/PDF los escribe cualquier agente por código (probado en vivo con Claude: `.xlsx` con fórmulas); la
verificación solo comprueba que existan salvo criterio ejecutable. **Principio NAT (Carlos 12-18, GO):** guiar a los agentes con meta verificable, no
apretarlos; el CLI corre como nativo y cada diferencia justifica qué protege (`docs/done/evidence/DIAG-harness-macro-astra.md`).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
0b. **NORTE.2.18, lo primero (GO 12-21): inspección profunda.** Spec `docs/specs/NORTE.2.18.md`. Instrumento
   listo y probado. Seguir: `bun scripts/norte/compare.mjs --date 2026-12-21` (reanuda; en segundo plano, mirar antes la
   cuota semanal: 47 % el 12-21) → puntuación a ciegas → fichas por paso → arreglos. Resultados e indicios:
   `docs/done/evidence/NORTE.2.18-inspeccion.md`. Base de las
   corridas: `~/.orchestos/e2e/compare/base-prueba6b.bundle` (no borrar). `prueba6b` y su copia se eliminaron el 12-21 a
   pedido de Carlos; `prueba6` queda (fotos originales). **Carlos repetirá la web desde cero para medir el tiempo**: brief en
   `docs/done/evidence/PRUEBA6-pedido.md`; referencia, la primera versión del 12-21: 34 min (15:09 → 15:43), con tres intervenciones.
   NORTE.2.16 y 2.17 están integrados y medidos (`PLAN.md`); de 2.16 queda: el servidor de la página no vuelve solo tras
   Update, textos intermedios en inglés, y buscar `recovered:` para hallar la causa del cuelgue de `verify_web`.
1. **USO.93: una corrida limpia.** Prueba6 (12-21) entregó la web (`prueba6b`), pero con tres intervenciones; los 4
   fallos están corregidos (`docs/done/evidence/PRUEBA6-resultado.md`). Falta una corrida con dos tareas encadenadas que
   termine sola. Propuesta: los datos reales de la web (precios, dirección, horario), que hoy son inventados.
   - A observar: tarjeta "Queued" → corriendo con su franja; el orquestador abre la web en su turno automático.
   - Abierto: el mismo modelo revisó las imágenes que hizo; el criterio visual sin web queda "unverified"; el panel
     Files no se refresca al integrar una tarea.
   - Pendiente: `node scripts/ui-gate/run.mjs ver2-live` (actualizado en NAT.5.3, sin corrida completa).
   - Monitor de contexto sin medir en `agentic` multironda y Codex app-server (`tool-call.ts:746`,
     `codex-app-server.ts:1400`); franja de 93.1 vacía si Codex solo edita.
2. Pendiente fuera del repo: `delegate` encuadra a `astra` como ejecutor ("no invoques codex/claude"); el cambio
   (prompt de cerebro par) va en `MemoriesMD/method/bin/delegate` cuando se libere su candado.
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
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
