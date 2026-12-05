# Cerrados de CMD

Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo).

- [x] **CMD.1 — Los comandos propios de cada CLI se usan desde el composer.** (cerrado 2026-11-17) (Carlos, 2026-11-17) Hoy el menú `/`
  del composer solo tiene 4 comandos de OrchestOS (`AgentComposer.tsx:181`) y cualquier otro `/x` va al CLI como
  texto. Paso 1: sonda real con Claude (`claude -p`), Codex (`app-server`) y OpenCode (servidor HTTP) de qué comandos
  se pueden listar y ejecutar en el modo en que OrchestOS los usa. Paso 2: decisión y spec (capa común + adaptador
  por CLI, `feedback-deteccion-generica-no-por-cli`).
  2026-11-17, paso 1 hecho (sonda de gpt-6.1-sol, `docs/done/evidence/CMD.1-probe.md`; el cerebro verificó con login
  real que `claude -p "/probe"` ejecuta un comando de `.claude/commands` → `PROBE-OK`, US$ 0,002 con Haiku):
  - Claude: `stream-json` publica en `system/init` `slash_commands`, `skills` y `terminal_slash_commands`; el
    `/nombre` va tal cual en el prompt. `/context` corre local sin costo.
  - Codex `app-server`: no hay catálogo de comandos ni `prompts/list`; `/review` como texto no es el contrato. Hay
    RPC `thread/compact/start` y `review/start`.
  - OpenCode: `GET /api/command` lista (`init`, `review`, `goal`…) y `POST /api/session/{id}/command` ejecuta;
    `POST /api/session/{id}/compact` compacta.
  Decisión (cerebro): capa común `CliCommand {name, description, cli, kind: prompt|rpc}` + adaptador por CLI;
  el menú `/` muestra los de OrchestOS y los del CLI activo, agrupados. Claude: descubre de `system/init` y manda
  el texto. Codex: solo `/compact` y `/review` mapeados a su RPC; los prompts guardados quedan fuera hasta tener
  contrato. OpenCode: descubre y ejecuta por su API. Los de terminal (`terminal_slash_commands`, `/login`) no se
  muestran; si un nombre choca con uno de OrchestOS (`/model`, `/usage`, `/rename`, `/archive`), gana OrchestOS.
  Hecho (paso 2): `GET /api/chat/cli-commands` (`src/dashboard/chat-cli-commands.ts`): Claude descubre con
  `claude -p /context --no-session-persistence` (local, sin costo; caché 5 min) y toma descripciones del frontmatter
  de comandos y skills (enlaces simbólicos incluidos) o de un mapa de internos; Codex: `/compact` →
  `thread/compact/start` por `POST /api/chat/sessions/<id>/cli-command`. Cambios frente a la decisión: OpenCode
  fuera (en Chat abre su propia ventana, donde sus comandos ya funcionan); `/review` de Codex fuera porque sus
  eventos no llegan al streaming del hilo. Pedido de Carlos: comandos del CLI solo en Dev (en Chat se bloquean con
  aviso), menú con altura máxima y descripción breve por comando. El aviso de resultado es efímero bajo el composer:
  persistir un aviso exige un turno activo.
  Texto visible: "Loading…" (grupo del CLI en el menú `/`: la primera carga de Claude tarda ~5 s y un spinner solo no dice qué grupo falta)
  Gate en vivo: navegador del panel, `docs/done/evidence/CMD.1-live.json` (Dev Codex `/compact`, Dev Claude menú y `/context`, Chat bloqueado).
  Ejecutado por: gpt-6.1-sol (criterio) y gpt-6-luna (mecanico) · Spec: docs/specs/CMD.1.md
- [x] **CMD.2 — Mostrar e invocar las skills de Codex desde Dev.** (cerrado 2026-11-17)
  El menú CODEX lista `/compact` y las skills habilitadas del proyecto mediante `skills/list`. El composer envía
  `/nombre argumentos` con la sintaxis de Codex `$nombre argumentos` y restaura el borrador si falla el envío.
  Gate en vivo: Playwright, `docs/done/evidence/CMD.2-live.json` (5/5, app-server real, envío interceptado antes de iniciar el turno).
  Typecheck, lint y 73 pruebas acotadas pasaron.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec: docs/specs/CMD.2.md
- [x] **CMD.3 — `/cut` como comando propio de OrchestOS.** (Carlos, 2026-11-17: "agregar este comando a los
  comandos de OrchestOS"; desarrollar en macOS, probar luego en Windows) Hoy `/cut` es un comando de Claude Code del
  método (`~/.agent-method/commands/cut.md`): cierra el ítem en curso, reescribe `NEXT.md`, commitea por rutas,
  sube y suelta el candado. En OrchestOS debe estar en el menú `/` del composer para cualquier CLI (no solo Claude),
  como comando del producto, no del CLI. Antes del código: decidir si lo ejecuta el agente de la sesión con un prompt
  fijo (genérico para cualquier LLM) o el servidor de forma mecánica (commit/push/handoff sin tokens), y qué hace con
  `NEXT.md` en proyectos que no lo usan. Plan corto y GO de Carlos; probar en Windows dentro de la etapa 3.
  2026-11-19: GO de Carlos. Plan: `/cut` en el menú `/` de Dev (no en Chat). Mitad agente: un prompt fijo genérico
  (de `~/.agent-method/commands/cut.md`) cierra el ítem, escribe el handoff (`NEXT.md` solo si el proyecto ya lo usa;
  si no, el handoff es el último mensaje), commitea por rutas y sube. Mitad mecánica (servidor, sin tokens): comprueba
  `git status` sin cambios y rama igual al remoto, suelta el candado y muestra una tarjeta con el resultado y el botón
  "Continuar en sesión nueva" (pestaña Dev nueva que arranca desde el handoff). Spec: `docs/specs/CMD.3.md`.
  2026-11-19 cerrado: en vivo el cierre por tarea no funcionaba (árbol sucio, "Commit & Run" commitea con
  `chore(tasks)`); Carlos: el agente recibe git + NEXT.md solo en el turno `/cut` (Claude: `--allowedTools` git y
  `Edit/Write(NEXT.md)`; Codex: sandbox con gitdir escribible y red solo en ese turno). Tarjeta se recomprueba al
  cerrar una tarea; handoff contra el HEAD del inicio del turno; "Continue in new session" conserva modelo y esfuerzo.
  Gate en vivo: navegador del app, `docs/done/evidence/CMD.3-live.json` — Claude, Codex app-server y Codex exec
  cierran con commit+push y tarjeta "Session wrapped up". Gates: tsc, 201 tests, lint; `qa` 4 rondas; JSON.parse
  validados con Zod.
  Texto visible: "N uncommitted files" — la tarjeta reporta un estado de git que un ícono no cuenta.
  Texto visible: "Continue in new session" — acción única de la tarjeta; un ícono solo no dice adónde lleva.
  Ejecutado por: gpt-6.1-sol (criterio) · Spec borrado.
