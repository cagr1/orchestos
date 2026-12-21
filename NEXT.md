# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code.** **Prioridad (Carlos 12-17): cerrar los errores de las pruebas.**
Cerrado 12-19: VER.5.3 (aprobación sin respuesta se rechaza a los 10 min, con aviso); tarjeta de tarea que falló antes de enrutar ya no muestra `unknown/unknown` ni el aviso de Full access inferido (sin probar en vivo: las tarjetas viejas quedaron guardadas con el dato anterior); Run ya no reinicia `retry_count` si quedan intentos (solo al agotarse, como pedía USO.49); `create_task` le dice al orquestador si la tarea arranca sola o espera al usuario (se ve en Prueba6); el monitor de contexto ya no compara la suma de turnos con la ventana (el 209k/128k de DeepSeek era eso); juez y ejecutor esperan 60 s y reintentan si el binario del CLI falta (el auto-update de Claude Code lo quita ~40 s). Cerrado 12-20: Apply vuelve a correr los checks si la base se movió (409 con motivo, resultado en History; `docs/done/evidence/USO.93.4-bordes/`); setup que cambia versionados y derivado sin seguimiento no se reproducen (tests de guarda); Apply en modo foto sin commit es la decisión NORTE.2.8. Cerrado 12-18: USO.93.2–93.4 (`6dcde0d5`, `92197541`, `cb81cf0e`); USO.109 (`fbe0234c` + `a6f77ce7`: Codex en vivo en Manual, el candado de la tarea se suelta); NAT.1 hilo de Codex no efímero, la imagen llega al proyecto (`4082a57a`); foto del proyecto con
`.orchestos/` ignorado (`84d15666`); reparto por capacidad: tarea que pide imágenes va a Codex (`dfd1e18c`).
Excel/texto/PDF los escribe cualquier agente por código (probado en vivo con Claude: `.xlsx` con fórmulas); la
verificación solo comprueba que existan salvo criterio ejecutable. **Principio NAT (Carlos 12-18, GO):** guiar a los agentes con meta verificable, no
apretarlos; el CLI corre como nativo y cada diferencia justifica qué protege (`docs/done/evidence/DIAG-harness-macro-astra.md`).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Lote de arreglos antes de relanzar Prueba6** (Carlos 12-18: "terminar los arreglos para volver a probar todo").
   Pedido de Prueba6 en `docs/done/evidence/PRUEBA6-pedido.md`; fotos en `prueba6/fotos/`. 1–5 cerrados (Rumbo). En orden:
   6. **Errores de las pruebas**: la franja de 93.1 sin actividad de Codex — observar en Prueba6: Codex sí emite
      `agent_activity`, pero solo con comando abierto o tras 90 s quieto (igual Claude); si solo edita, queda vacía;
      monitor de contexto sin medir en `agentic` multironda y Codex app-server (el dato por turno existe y no llega al
      harness: `tool-call.ts:746`, `codex-app-server.ts:1400`; hallazgo qa 12-19);
   7. **NAT.3.1 → NAT.5** (`PLAN.md`), en orden (NAT.2–NAT.4 y NAT.5.1 cerrados 12-21; NAT.3.1 espera la decisión de abajo; sigue NAT.5.2).
   Después: Prueba6 en carpeta vacía, que cierra USO.93.
2. Pendiente fuera del repo: `delegate` encuadra a `astra` como ejecutor ("no invoques codex/claude"); el cambio
   (prompt de cerebro par) va en `MemoriesMD/method/bin/delegate` cuando se libere su candado.
3. **Etapa 3:** VER.5 (GO 12-17: D1 a, D2 a,
   D3 **b**) → VER.4 → VER.6 + LRN.2. VER.5.4 en PLAN.
4. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
5. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
6. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- **Secretos en Codex y OpenCode** (NAT.2, `docs/done/evidence/NAT.2/frontera.md`): en `full` y `auto-edit` ambos leen
  `~/.aws/…` y siguen symlinks hacia secretos; Claude no (su `denyRead`). Escribir fuera del proyecto es igual en los
  tres (USO.109). ¿Igualar la protección de secretos para Codex/OpenCode o aceptarlo como en su terminal nativa?
  Recomendación: igualar, porque es la única diferencia entre CLIs que no protege nada a propósito.
- **NAT.3.1: ¿las reglas `allow` del propio usuario valen dentro de una tarea supervisada?** En su terminal sí:
  Claude no pregunta lo que el usuario ya permitió. Si valen, NAT.3.1 solo tiene que cerrar el cambio de modo de los
  subagentes; si no, hay que ignorar los settings del usuario en tareas supervisadas (pierde paridad con el nativo).
  Recomendación: que valgan; supervisado protege lo que el usuario no decidió.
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
