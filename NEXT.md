# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Objetivo (Carlos, 12-15): igualar a Claude Code.** La misma petición ("clona exosat.com") dio en Claude Code una
copia casi literal y en OrchestOS una aproximación. Causa: el agente recibía capacidades falsas y no podía ver el
original. 15-12 (Opus + Codex + Sonnet): hilo sin "Thought" vacío y con "Worked for" (USO.101 `45e79f47`); el agente
ve sitios públicos en el Preview y sabe su red real, Claude Dev con WebFetch/WebSearch (USO.102 `a8d8a764`);
PROMPT.1 cerrado — política de turno única y todo el texto para modelos en `src/prompts/` con tests de equivalencia y
de contrato (1a `d50c1865`, 1b `dcb4a21c`, 1c `b8436186`, 1d `498a5a7e`); cupo que refleja el uso en Orca/Claude
Code (USO.104). Análisis: `docs/reference/prompts-en-codigo-2026-12-15.md`.
15-12 tarde (Opus): "Thinking…" y su tiempo en una línea (`f862ee4e`); CI verde, los tests de prompts borran sus
temporales (`8c4124a5`); cada proyecto en su propio puerto, también entre IPv4 e IPv6 (USO.105 `3f4b4ff2`); el
Browser levanta el servidor con un clic y abre la página sola (USO.106 `ef51dfcd`, Codex + Opus, gate `uso106-servers`).
15-12 noche (Opus + Codex): test intermitente de `generic-cli` con reloj inyectado (USO.103 `43e8902e`); la tarjeta
no pierde pasos al relanzar, cursor por `id` (NORTE.2.6c `115cbeed`); un reintento tras 5 min de inactividad en
Claude, Codex exec, app-server y OpenCode (NORTE.2.6b `23bdc81a`, `a5012da9`, `b9d95f77`; sin prueba en vivo).
15-12 cierre (Opus): poda de docs — PLAN sin cerrados, specs y auditorías a `docs/done/`, un `PRODUCT.md`
(`6ddb6108`); `IDEAS.md` con 8 ideas con criterio (`4ecdfb06`); cruce vault ↔ OrchestOS de skills y herramientas
(`docs/reference/vault-cruce-2026-12-15.md`, `d0fdbf30`); revisión UX de Carlos → UX.1/2a/2b/3 (`c7ddfb8e`).

## Orden — todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **USO.105.1** (6 defectos de puertos reproducidos por QA Codex: carrera entre proyectos, Restart, regex que
   reescribe lo que no es puerto, comillas/`--bind`, repetir el comando reinicia, fallo a mitad de reemplazo).
   Luego **UX.1** con **USO.108** (reparto de espacio en Dev + aviso de versión en la barra de estado) →
   **UX.2a** (línea de actividad) → **UX.3** (dictado, whisper.cpp local) → UX.2b. Spec: `docs/specs/UX.md`
   (revisión UX de Carlos 12-15, GO). Con GO aparte: **USO.107** (el agente opera el Preview).
2. Carlos trabaja desde OrchestOS; cada fricción → ítem en PLAN.md, antes que lo demás.
   **Repetir exosat en OrchestOS** (proyecto nuevo, mismo pedido) y comparar capturas con lo de Claude Code; cada
   diferencia → ítem. Tras actualizar el árbol principal: `bun run build:app` y reiniciar el dashboard.
3. Medir USO.90/91 en Windows (máquina de Carlos).
4. **NORTE.2 en vivo con Carlos**, al final, tras corregir los errores iniciales. Reservar esta sesión para
   detectar y corregir los últimos fallos con el flujo completo.
5. **USO.74.2** (rewind con archivos): tras NORTE.2 en vivo (`PLAN.md`); falta su spec.

## Decisiones pendientes
- GO a USO.107 (herramientas del navegador del agente).
- USO.99 (`docs/specs/USO.99.md`): la tarea arranca con memoria de sus dependencias + commits; recomendado GO.
- Orden de las iteraciones de UI de Astra (`docs/reference/actividad-dev.md`): recomendado 1 Intervenir (cola
  visible) → 3 Contexto → 2 Revisar (exige checkpoints, ligado a USO.74.2) → 4 Modelos.

## Sin probar en vivo (se abre ítem solo si NORTE.1 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
