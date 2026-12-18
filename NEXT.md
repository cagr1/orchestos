# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code.** **Prioridad (Carlos 12-17): cerrar los errores de las pruebas.**
Cerrado 12-18: USO.93.2–93.4 (`6dcde0d5`, `92197541`, `cb81cf0e`); USO.109 código + Claude en vivo (`fbe0234c`,
sigue abierto); NAT.1 hilo de Codex no efímero, la imagen llega al proyecto (`4082a57a`); foto del proyecto con
`.orchestos/` ignorado (`84d15666`). **Principio NAT (Carlos 12-18, GO):** guiar a los agentes con meta verificable, no
apretarlos; el CLI corre como nativo y cada diferencia justifica qué protege (`docs/done/evidence/DIAG-harness-macro-astra.md`).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Lote de arreglos antes de relanzar Prueba6** (Carlos 12-18: "terminar los arreglos para volver a probar todo").
   Pedido de Prueba6 en `docs/done/evidence/PRUEBA6-pedido.md`; fotos en `prueba6/fotos/`. En este orden:
   1. ~~Foto del proyecto con `.orchestos/` ya en `.gitignore` (git 2.50)~~ — cerrado 12-18 (`sandbox.ts`, test).
   2. **Reparto por capacidad** (NAT): una tarea que necesita generar imágenes va a un CLI que las genere; hoy va
      por `executor_level` y cayó en Claude dos veces (prueba6 12-18). Si ningún CLI puede, se dice antes de lanzar.
   3. **Codex en tareas Manual sin escritura en `~`** (hueco de USO.109): `app-server` `taskTurn` no recibe
      `writable_roots` (`codex-app-server.ts:1337`, `codex.ts:904`). Cerrar USO.109 con Codex en vivo y soltar el
      candado de la tarea al terminar.
   4. **VER.5.3** — una aprobación pendiente no cuelga la tarea en silencio.
   5. **Tarjeta de tarea fallida antes de arrancar**: muestra `unknown/unknown` y "Full access: API can't ask per
      action yet" (`taskCards.ts:237`) aunque el motor era Claude.
   6. **Errores de las pruebas**: `retry_count` a 0 al dar Run (`tasks.ts:697`); primer turno "Todavía no se ha
      ejecutado…" con la tarea ya arrancada; DeepSeek a 209k/128k de contexto (`prueba5/runs/2026-12-18-01-52.log`);
      "QA no pudo revisar: claude not found in PATH"; la franja de 93.1 sin actividad de Codex (`agent_activity`);
      93.4: Apply en modo foto no deja commit y History no revierte; bordes del re-check (setup que cambia
      versionados, derivado sin seguimiento como `unexpected`, History sin re-check por Apply).
   7. **NAT.2 → NAT.5** (`PLAN.md`), en orden.
   Después: Prueba6 en carpeta vacía, que cierra USO.93.
2. Pendiente fuera del repo: `delegate` encuadra a `astra` como ejecutor ("no invoques codex/claude"); el cambio
   (prompt de cerebro par) va en `MemoriesMD/method/bin/delegate` cuando se libere su candado.
3. **Etapa 3:** VER.5 (GO 12-17: D1 a, D2 a,
   D3 **b**) → VER.4 → VER.6 + LRN.2. VER.5.4 en PLAN.
4. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
5. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
6. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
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
