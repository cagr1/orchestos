# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en curso o una regresión;
lo demás → `IDEAS.md` sin ID. **Objetivo:** igualar a Claude Code. **Prioridad (12-17):** los errores de las pruebas.
Cerrado 12-22: NORTE.2.18 (`0c2fbbba`); Back, Forward y Reload del Browser (`95d59dff`); NORTE.2.19 en parte: `chat`, `tools` y `shared`
podados, los cinco pedidos ≤ 1,5 × (`9cb9d5cb`, CI verde); NORTE.2.20 en parte: captura
de ~9 a 5,6 s y pedido 1 en 21–23 s, como Claude Code solo (22 s) (`2c32079b`); el comparador ya no se detiene por cupo.
La web de prueba buena es `prueba6c`, ya registrada; `historia.html` y su enlace siguen sin commit allí. Carlos adelantó los cuatro
ítems del Browser: van tras NORTE.2.16. Al llegar a la etapa 3, proponerle qué ítems borrar o pasar a `IDEAS.md`, con motivo.
**Principio NAT (12-18):** guiar con meta verificable, no apretar (`docs/done/evidence/DIAG-harness-macro-astra.md`).

## Orden — el de `PLAN.md` § Orden; todo en `/effort medium`
0. Worktree propio (`claude -w <nombre>`, `codex --worktree`) y `bun install`; se integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **PRIMERO — responder a Carlos con datos e investigación (12-22), antes de escribir código:** ¿la revisión de OrchestOS vale el tiempo
   que cuesta? Su hipótesis: Claude Code solo confía en su respuesta; nosotros revisamos, tardamos más y aun así a veces sale mal.
   - Datos: con lo guardado en `~/.orchestos/e2e/compare/`, cuántas capturas encontraron un fallo que luego se corrigió y cuántas solo
     confirmaron; tiempo de cada una. Calidad de A y B a ciegas (hoy el comparador no mide calidad).
   - Prueba propuesta: fallos visuales plantados (contraste, desborde, menú roto, estilo pobre); medir cuáles detecta la captura actual.
   - Investigación: cómo verifican Claude Code, Cursor y Codex, y qué dicen los estudios de autoverificación. Fuentes citadas.
   - Cierre: opinión con recomendación: qué revisar siempre, qué según riesgo, qué quitar; y una meta nacida de Claude Code solo.
   Los topes de 5 y 8 s los puso un agente sin base externa: no son meta de Carlos. La meta es igualar a Claude Code solo.
   **NORTE.2.20, lo que falta** (`docs/done/evidence/NORTE.2.20-arreglo.md`): `bun scripts/norte/compare.mjs --side A --only 4 --date 2026-12-29`;
   Claude Code solo, 31 s. El comparador ya no se detiene por cupo.
   Luego **NORTE.2.19, lo que falta:** `chat`, `tools` y `shared` podados (`docs/done/evidence/NORTE.2.19-poda.md`). Para `task`, `run` y
   `gen`: añadir a `scripts/norte/compare.mjs` un pedido que delegue, medir antes, podar, medir después. No borrar
   `base-prueba6b.bundle`.
2. **NORTE.2.16, lo que falta:** el servidor no vuelve tras Update; textos en inglés; ~10 pasadas de captura; dos proyectos
   con el mismo puerto; buscar `recovered:`.
3. **Browser (Carlos, 12-22, adelantado):** USO.110 → USO.111 → USO.107 → USO.112.
4. **USO.93: una corrida limpia** con dos tareas encadenadas (`docs/done/evidence/PRUEBA6-resultado.md`). Propuesta: los datos
   reales de la web. Si Carlos repite la web desde cero, primero su desglose (`PRUEBA6-pedido.md`; referencia 34 min).
   Abierto: criterio visual sin web "unverified"; Files no se refresca al integrar; `ui-gate ver2-live` sin corrida
   completa; contexto sin medir en `agentic` y Codex app-server; franja vacía si Codex solo edita.
5. **2027-01-03, fin de la promo 2x:** avisar a Carlos y revertir el reparto (`~/.agent-method/roster.conf`).
6. **Etapa 3:** VER.5 (D1 a, D2 a, D3 **b**) → VER.4 → VER.6 + LRN.2. **Etapa 4:** UX.3 → USO.66. **Etapa 5:**
   NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados. **Windows** (USO.91, WIN.*): cuando haya máquina.

## Decisiones pendientes
- ¿Borrar 4 worktrees del 12-17/18 ya integrados? `nat-codex-manual-roots`, `nat-reparto-capacidad`,
  `ver-juez-imagenes`, `ver-rol-orquestador`.
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` junto a USO.107 (Browser).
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
