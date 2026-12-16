---
type: execution-plan
project: orchestos
created: 2026-05-26
owner: Carlos Gallardo
status: etapa-2--uso-real
---

# OrchestOS — Plan activo

Historial completado → ver [DONE.md](DONE.md).
Ideas pendientes → ver [IDEAS.md](IDEAS.md).

## Rumbo

## Restricción de producto: harness liviano — decisión de Carlos (2026-09-17)

**Pedido textual:** *"quiero un harness o orquestador light sin ahogar el trabajo de los agentes
cerebro"*. Origen: usando Orca, Carlos observa que consume ~2 GB de RAM y concluye que OrchestOS
no debe ir por ahí.

**Medición del 2026-09-17, no estimación** (`ps -o rss=`, ambos corriendo en la misma máquina):

| Proceso | RSS |
| --- | --- |
| OrchestOS (`bun run src/cli.ts dashboard`) | **121 MB** |
| Orca (suma de sus procesos, en ese momento) | **1,270 MB** |

OrchestOS ya es ~10× más liviano. **Eso deja de ser una casualidad y pasa a ser un invariante que
se defiende:** toda propuesta que agregue un runtime residente (swarms, memoria vectorial, índice
persistente, servidor extra) declara su costo en RAM antes de entrar, y se compara contra estos
121 MB. Es el mismo criterio con el que `docs/done/ideas-2026-07.md #64` deja a Serena MCP condicionada a medición
antes/después en vez de adoptarla por fe.

**"Sin ahogar al cerebro" es la otra mitad y limita lo anterior:** liviano no puede significar
recortarle contexto, herramientas o criterio al modelo que piensa. El ahorro sale de *dónde corre
el trabajo* (delegar al ejecutor, que gasta su propio contexto y su propio cupo — medido: 145,664
tokens de Luna que nunca entraron en el contexto del cerebro), no de podar al cerebro.

**Libertad con verificación — decisión de Carlos (2026-12-01).** *"Quiero un ADE para agentes con supervisión
humana pero con reglas que permitan llegar a un resultado verificado sin sofocar al agente"*, y que transmita su forma
de desarrollar. Las restricciones de hace un año eran necesarias con agentes menos capaces; hoy estorban. Regla para
todo control, existente o nuevo: **guía y verifica; nunca bloquea sin salida ni descarta trabajo**. Límite duro solo
donde hay daño real (rutas protegidas, secretos, acciones irreversibles); lo demás es aviso, dato para QA o corrección
en la misma sesión. La esencia se queda: equipo por tarea, memoria, contexto, QA con evidencia, revisión humana del
diff. Vara: Orca, T3, bb (getbb.app) — capas sobre el CLI donde el agente itera libre y el humano revisa. Antes
(2026-11-23): "los controles se quedan, falla la calibración"; esta decisión la amplía a todos los controles.

## Norte — de un prompt a una web verificada

- [ ] **NORTE.2 — Una web desde cero, codo a codo.** Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  - [x] **NORTE.2.1 — Ensayo automático antes de hacerlo con Carlos.** (Carlos, 2026-12-10: "no probarlo a medias")
    Script que recorre proyecto vacío → primera versión → señalar → cambio → primera tarea, con agentes Codex, y
    deja tiempos y fallos. Spec: `docs/done/specs/NORTE.2.1.md`.
    Ensayo 1 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-1.log`): A falla a los 20 min — el agente de Dev propuso
    una tarea en vez de editar; la tarea hizo la web (done, QA pass con build y verificación web) pero el Browser se
    quedó en `localhost:3000` "Run your dev server…": nadie levanta el servidor. B no corrió. C: USO.59 y USO.60
    pasan (git solo, tarea done + QA pass en ~2 min); el banner "not a git repository" siguió visible con `.git` ya
    creado. Enter envió siempre (USO.82 no aparece). Script corregido: la tarea arranca sola, sin botón Run.
    Ensayo 3 (12-10, tras 2.2–2.5): **A pasa en 3 min 6 s** (edita directo, Browser carga solo). B falla (2.7);
    C falla (2.8, 2.9). Evidencia: `docs/done/evidence/NORTE.2.1/ensayo-3.json`.
  - [x] **NORTE.2.2 — Vista previa automática.** OrchestOS levanta el servidor de desarrollo del proyecto y el
    Browser lo carga solo. GO de Carlos 2026-12-10. Corrección (12-10): el arranque ya existía al abrir el Browser
    (`DevPreviewPanel.tsx` → `/api/dev-processes/command`, `dev-processes.ts` `projectDevCommand` con install); fallaba
    porque en un proyecto vacío no hay comando y no reintentaba. Hecho: reintenta cada 1,5 s con el Browser activo
    hasta ver un proceso vivo con URL o un comando. Test `NORTE.2.2` (rojo sin el arreglo), 7/7. Falta: gate en vivo
    (ensayo 2). Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos
  - [x] **NORTE.2.3 — En Dev el agente edita, no propone tarea.** Salvo que se le pida una tarea. GO de Carlos 2026-12-10.
    Hecho (código): turno de Dev (`mode: 'code'`, con proyecto, no `/cut`) con `approvalMode` `auto-edit`/`full` →
    Codex `workspace-write` (también en hilos ya creados, por turno) y Claude `Edit,Write` (+`Bash` en `full`) con
    `acceptEdits`; `supervised` y Chat siguen en solo lectura. Prompt: edita directo, `create_task` solo si se pide.
    Tests: 4 nuevos (rojo antes), 85/85; `tsc` 0; `docs/done/evidence/NORTE.2.3/gates.json`. Falta: gate en vivo
    (ensayo 2 de NORTE.2.1). Spec: `docs/done/specs/NORTE.2.3.md`.
    Ejecutado por: gpt-6.1-sol (criterio) · revisó el cerebro (claude-opus-5-5)
  - [x] **NORTE.2.6 — Sin tope de reloj; vigilar inactividad.** (Carlos, 12-10: "un límite de tiempo es jugar CONTRA
    el agente") Quitar todo tope total sobre trabajo de agente (chat, tareas, app-server de Codex, CLI genérico,
    OpenCode server; inventario en `/tmp/n26-leer.log`, rehacer si se perdió). Inactividad = sin eventos del agente,
    sin contar un comando abierto. Decidido (Carlos, 12-10, "5 min es mucho"): **aviso a los 90 s** sin eventos,
    **recuperación a los 5 min** (terminar el proceso y reintentar una vez en la misma sesión con "continúa donde
    quedaste"; si vuelve a colgarse, detenido con el motivo a la vista). Un comando abierto no cuenta: se muestra
    "comando en curso".
    12-10: el ejecutor paró 3 veces por huecos del spec; `analizar` halló 12 más. Se entrega en dos: 2.6a (este,
    spec `docs/specs/NORTE.2.6.md`) quita topes, avisa a 90 s y **detiene** a 5 min con motivo; el reintento va en 2.6b.
    5 paradas del ejecutor sin editar (criterio ×4, criterio-alt ×1), cada una por un caso no cubierto: la plantilla
    de `delegate` ("si debes decidir algo que el spec no cubre, para") prevalece sobre la regla de ambigüedad del
    spec. No bloquea NORTE.2 (2.5 da 30 min al turno que edita). Pendiente de Carlos: cómo seguir.
    Hecho 12-15 (2.6a): vigilante común `src/run/executors/agent-idle.ts` en chat, tareas (Claude, Codex exec y
    app-server, OpenCode CLI y server, CLI genérico) y `orchestos run --task`; sin topes totales (fuera
    `chatTurnTimeoutMs`, el máximo de 2 h y el plazo de 10 min del cliente); aviso `No activity · m:ss` a 90 s,
    `Command running` con comando abierto, detención a 5 min con `No agent activity for 5 min` (tarea: pausa tipada;
    app-server: solo `turn/interrupt` del turno). Aprobación pendiente no cuenta. QA conserva su timeout
    (`external.timeoutMs` sigue en la config). Migración 50 (`agent_activity` en pasos) probada sobre copia de la DB
    real: 951 pasos conservados, `integrity_check` ok. Gates del cerebro: `tsc` 0, `test:coverage` 3743/0,
    `test:changed` 1973/0, UI en vivo `chat-timeout` 7/7 con capturas miradas (`docs/done/evidence/NORTE.2.6-live.json`).
    Investigación previa (nadie tiene vigilante completo): `docs/done/evidence/NORTE.2.6/investigacion-2026-12-14.md`.
    Límite aceptado: con Claude, `result` cierra el turno a 60 s aunque llegue salida después (comportamiento previo).
    Ejecutado por: gpt-6.2-sol (criterio, 3 corridas; la 1 cortada por cupo) · cerebro: lanzamiento liquidado en el
    sondeo del cliente (`launchOutcome`) · revisión qa (gpt-6.1-sol): 3 rondas, 7 defectos corregidos
  - [x] **NORTE.2.14 — Un solo servidor por proyecto; el Browser no lo arranca solo.** (Carlos, 12-10: "al abrir el
    browser levanta el servidor; lo normal es un botón"; en el ensayo 6 quedaron 4 pestañas de terminal.) Referentes
    (INS-2026-038; investigación `delegate investigar` + docs leídas 12-10): Claude Code Desktop define el servidor
    como configuración con nombre (`.claude/launch.json`), lo inicia el agente o el usuario desde un menú "Dev
    servers" del Browser, se adjunta uno vivo por URL y `autoPort` resuelve el puerto; Replit usa botón Run + `.replit`;
    ningún referente documentado lo arranca por abrir el preview. Orca: sus docs no lo cubren (no verificado).
    Plan (GO pendiente):
    1. Browser sin auto-arranque: servidor vivo → se muestra; si no, botón Start con el comando detectado, y
       Start/Stop en el encabezado (`DevPreviewPanel.tsx`).
    2. Un solo servidor por proyecto, identificado por nombre (`dev`), no por el texto del comando: agente y botón
       arrancan el mismo; arrancarlo de nuevo lo reemplaza en la misma pestaña (`dev-processes.ts`).
    3. `run_in_terminal` del agente pasa a ser solo para el servidor (nombre y descripción de la herramienta); los
       comandos de una vez (install, build, test) el agente ya los corre con su propio shell, plegados en el hilo.
    Fuera: varios servidores (frontend + API), `autoPort`, archivo de configuración propio. Se miden en vivo con
    Carlos antes de sumarlos.
    Hecho (GO Carlos 12-10): `dev-processes.ts` un proceso por proyecto, reemplazo en la misma entrada (generation,
    arranques en serie, Stop espera el reemplazo, fallo de arranque no deja `code: null`); `describeDevStart` avisa
    "Replaced by"; `DevPreviewPanel.tsx` sin POST al abrir, Start (centro o línea de estado), sigue al servidor
    nuevo; `OpenCodeTerminal.tsx` evento `start`; `App.tsx` re-etiqueta; `run_in_terminal` solo servidor en modo
    edición (`chat-context.ts`; el chat de solo lectura de Claude no cambia). Tests NORTE.2.14 rojos sin el arreglo.
    qa (gpt-6.1-sol): 7 defectos, corregidos con test cada uno de los de backend y el de seguimiento del Browser.
    Gate en vivo: `docs/done/evidence/NORTE.2.14/live.json` (sin auto-arranque, Start, reemplazo en la misma
    pestaña, Browser en el servidor nuevo; capturas miradas). Sin delegación (plantilla de `delegate` en decisión).
    Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): 7 defectos, corregidos
  Ensayo 9 (12-14, tras VIS.7.3 y NORTE.2.15, `docs/done/evidence/NORTE.2.1/ensayo-9.json`): A 3 min 5 s (edita
  directo, una sola terminal `npm install && npm run dev`), B 37 s, C 2 min 52 s (done, QA pass). Gate en vivo de
  2.1, 2.2, 2.3 y 2.5: cerrados. Visto y anotado: en B una captura del agente en el chat salió en blanco (la tomó
  antes de pintar); no bloquea.
  - [x] **NORTE.2.15 — Sin red, el agente no instala y el Browser queda en blanco.** (ensayo 7, 12-14) NORTE.2.14
    mandó la instalación a la shell del agente; la de Codex (`workspace-write`) no tiene red: `npm install` →
    `ENOTCACHED`, el agente improvisó un servidor estático con React por CDN y el Browser quedó en la primera carga
    rota (sin recarga en vivo). Hecho: `withDependencies` (`dev-processes.ts`) antepone `<pm> install &&` en la
    terminal de Dev (con red) a un script real de `package.json` sin `node_modules`; `npm install && npm run dev` y
    `npm run dev` son el mismo servidor (no reinicia). Descripción de `run_in_terminal` al día. Tests `NORTE.2.15` (4,
    rojo sin el arreglo), 17/17. Ensayo 8: A en 2 min 11 s con una sola terminal; B falló por el ensayo (título con
    `<br>`, comparado ahora por texto visible). Las "4 terminales" del ensayo 6 ya no salen desde 2.14.
    Evidencia: `docs/done/evidence/NORTE.2.1/ensayo-7.json`, `ensayo-8.json`.
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): 3 rondas,
    6 defectos corregidos
  - [x] **NORTE.2.6c — La tarjeta de tarea puede perder pasos al relanzar.** (qa ronda 2 de 2.6a) `TaskCard.tsx`
    guardaba `since=<último seq>` y `clearRunSteps` reinicia `seq` en 1 al relanzar: los pasos del intento nuevo no
    llegaban. Hecho: el cursor es `run_steps.id` (AUTOINCREMENT, no se reutiliza) en `getRunSteps`, la API y la
    tarjeta. Test `NORTE.2.6c` en `run-steps.test.ts`, rojo 2 de 9 con el código anterior. qa Codex: 2 hallazgos
    corregidos (`aud19` pasaba un `seq` como cursor; `Math.max(...)` con miles de pasos). No reproducido en vivo: la
    carrera dura milisegundos. Ejecutado por: Opus.
  - [x] **NORTE.2.6b — Reintento único tras 5 min de inactividad.** Spec con huecos cerrados (analizar Codex 12-15;
    reanudación de OpenCode server verificada en vivo): `docs/done/specs/NORTE.2.6b.md`.
    - [x] **2.6b.1** — Reglas comunes (presupuesto, costos, texto) + Claude external + Codex exec. Helper
      `recoverAgentTurn` (`agent-recovery.ts`): un reintento por inactividad (`--resume` / `exec resume` con
      `continueTurnPrompt`, plantilla en `src/prompts/run/continue.md`; sin ID, prompt original) y aparte un
      reemplazo de sesión expirada; segundo silencio → `No agent activity for 5 min (2 attempts)`; uso sumado por
      intento, `(partial)` si falta alguno. Tests con proceso falso (`fixtures/cli-recovery.ts`) en tarea y chat.
      Ejecutado por Codex (criterio); revisado por Opus (el prompt quedaba literal en código, movido); gates: tsc,
      lint, `test:changed` 1919/0. Sin prueba en vivo: exige 5 min de silencio real de un CLI.
    - [x] **2.6b.2** — Codex app-server (interrupt + `turn/start` en el mismo hilo; proceso mudo para todos). Al
      vencer: el `turnId` pasa a retirado (sus eventos no cuentan), `turn/interrupt` con ventana de 2 s para ACK +
      terminal; luego un turno nuevo en el mismo hilo vía `recoverAgentTurn`. Sin ACK, o con todos los turnos
      activos vencidos, se mata el app-server y no se reintenta. Hilo sin `turnId`: hilo nuevo con el prompt
      original. Chat y `taskTurn`. Ejecutado por Codex (criterio); revisado por Opus; gates en el host: tsc, lint,
      `test:changed` 1293/0, suite app-server 3/3 sin fallos. Sin prueba en vivo (5 min de silencio real).
    - [x] **2.6b.3** — OpenCode run (`--session`) y server (mismo ID tras reiniciar `serve`). Run: `sessionID` del
      NDJSON, reintento con `--session`; sesión rechazada → reemplazo. Server: `serve` nuevo con la misma contraseña y
      `cwd`, exige mensaje nuevo completado; uso deduplicado por mensaje (`opencode-usage.ts`). Ejecutado por Codex
      (criterio); revisado por Opus; gates en el host: tsc, lint, `test:changed` 1109/0. Sin prueba en vivo.
  - [x] **NORTE.2.7 — Enter con un adjunto subiendo se pierde (causa de USO.82).** (ensayo 3, fase B)
    Enter o Send con subida en curso o modelos cargando deja fila "Pending" (X cancela; se cancela al cambiar de
    hilo) y sale al quedar listo, a la cola si el turno sigue (`sendMustWait`, reemplaza el ref de CI.25). El
    ensayo acepta Queued/Pending como envío. Test `NORTE.2.7` en `AgentComposer.test.ts`. Gate en vivo: subida
    retenida, 0 POST durante la subida, POST con `fileIds` al terminar; si la subida falla, 0 POST y borrador
    intacto (hallazgo de `qa`), `docs/done/evidence/NORTE.2.7-live.json`.
  - [x] **NORTE.2.8 — La tarea no parte de lo hecho en Dev.** (ensayo 3, fase C) El worktree sale de HEAD
    (`sandbox.ts:213`); lo editado en Dev sin commitear queda fuera (`harness.ts:268`) → "no changes" ×2 y paused.
    La regla "árbol sucio = pending + Commit & Run" solo se aplica en modo manual (`chat.ts:1581`). Decidido (Carlos,
    12-10, opción a): la tarea parte de lo que se ve en Dev — foto del estado actual (incluidos archivos sin commitear,
    p. ej. `git stash create` + no rastreados) como base del worktree, sin commitear en la rama del usuario. Reemplaza
    la regla de NEXT "Árbol sucio = pending + Commit & Run".
    Al aceptar (Carlos, 12-10): si partió de una foto, sus cambios se aplican sin commit sobre el árbol del usuario;
    de HEAD limpio, como hoy. Hecho: foto con índice temporal (`commit-tree`, sin tocar índice ni rama
    del usuario) como fork point; al aceptar, `git apply --3way` del diff foto→tarea; conflicto conserva rama y
    worktree. 5 tests en `sandbox-setup.test.ts` (rojos antes). Sin commit no hay "Undo" en la tarjeta. Gate en vivo:
    fase C del ensayo 4. Evidencia: `docs/done/evidence/NORTE.2.8-live.json`.
  - [x] **NORTE.2.9 — verify-web sirve un Vite sin script `build` como estático** (`src/verify/web.ts:49,54`) → JSX
    crudo, página vacía. Hecho: sin script `build` y con `vite`, compila con `node_modules/.bin/vite build --outDir
    dist` (el `--outDir` fija dónde busca `outputDir()`, hallazgo de `qa`). Test `NORTE.2.9` en `web.test.ts`. Gate en
    vivo: el Vite del ensayo 3 pasa con la página real, también con `build.outDir` propio,
    `docs/done/evidence/NORTE.2.9/live.log`. Fuera: con script `build` y `outDir` propio sigue sin encontrarse.
  - [x] **NORTE.2.10 — Herramientas del agente en Dev:** `run_in_terminal` falló "por falta de token del dashboard"
    (con token, como el arnés) y `preview_screenshot` devolvió una captura en blanco (ensayo 3, `A.png`).
    Causa: Codex lanza el servidor MCP con entorno mínimo; sin `ORCHESTOS_HOME`/`ORCHESTOS_DASHBOARD_TOKEN` leía otro
    token. Hecho: `env` explícito en las tres configuraciones MCP (`adapters.ts`); test `NORTE.2.10`. La captura en
    blanco era real: la página había caído (`lucide-react` sin `Instagram`); la siguiente salió bien. Gate en vivo:
    ensayo 4.
  Ensayo 4 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-4.json`): A pasa en 2 min 31 s (envío en cola y
  `run_in_terminal` funcionan); B y C fallan:
  - [x] **NORTE.2.11 — Una terminal nueva le quita la pestaña al chat.** (fase C) Cada proceso nuevo abre su pestaña
    y la activa (`App.tsx:~770`, `setDevTabs`); el composer queda oculto y el usuario pierde el hilo. Lo obvio de un
    ADE: la pestaña nueva se abre sin robar el foco si la abrió el agente o el Browser. Hecho: `run_in_terminal`
    marca `origin: 'agent'`; solo lo del usuario activa su pestaña. Test en `dev-processes.test.ts`. Gate: ensayo 5.
  - [x] **NORTE.2.12 — Dos servidores del mismo proyecto.** El Browser arranca el script `dev` solo
    (`DevPreviewPanel.tsx:~410`, NORTE.2.2) y el agente también por `run_in_terminal` → 4 terminales y
    `vite:command-lock`. Además, el 5173 de otro proyecto del usuario (La Cosecha) respondió primero: el preview
    mostró otra web. Arreglo: un solo dueño del servidor por proyecto (si hay uno vivo, se reutiliza) y el preview
    no se conforma con un puerto que sirve otro proyecto. Hecho: lo que arranca el agente reemplaza al servidor del
    Browser; `run_in_terminal` espera hasta 15 s y responde la URL real impresa (o la salida si el comando murió),
    no "5173". Test `NORTE.2.12`. Gate: ensayo 5.
  - [x] **NORTE.2.13 — En B nada salió: subida y "Loading models…" colgadas.** (fase B) Con el turno A en curso, el
    feedback quedó en Pending con `element-1.png` subiendo y el composer en "Loading models…" más de 6 min; el
    servidor respondía bien (`/api/chat/cli-models` 0,4 s). Sospecha: fetch del navegador colgados (pool de
    conexiones u otra causa); diagnosticar con una reproducción acotada antes de tocar código.
    Ensayo 5 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-5.json`, límites nuevos): A falla a los 15 min aunque el
    agente terminó en ~3 min — `run_in_terminal` respondió la URL real y su `preview_*` vio la web (2.10/2.12 bien).
    El panel Browser nunca mostró la página (`browserUrl: null`): su `POST /api/dev-processes` (auto-arranque,
    `DevPreviewPanel.tsx:~437`) quedó 786 s sin respuesta y el bucle del panel espera ahí; `/api/health` respondía en
    13 ms. Los GET "pendientes" desde t0 son de la carga anterior a la recarga del ensayo (ruido). Siguiente paso:
    reproducir solo ese POST (mismo comando que el agente, `npm install && npm run dev`, a la vez) y ver dónde se
    queda; y que el panel no bloquee su búsqueda de URL esperando ese POST.
    Causa (12-10, pasos del agente en la DB del ensayo 5): el POST no colgaba — Playwright no emite
    `requestfinished` si la página no lee el cuerpo. 20:58:54 el panel lanza `npm install && npm run dev`; 20:58:55
    el agente lanza `npm run dev`, que por 2.11 reemplaza (mata) al del panel; el panel ve su proceso muerto, dice
    "Dev server exited" y deja de mirar: nunca adopta el 5173 del agente. Hecho: el poll del panel
    (`DevPreviewPanel.tsx`) sigue cada 1 s y toma el último servidor vivo con URL, sea de quien sea; los 90 s solo
    avisan. Ensayo: request terminado = con respuesta; `inflight` se limpia tras el reload. Test `NORTE.2.13` en
    `DevPreviewPanel.test.tsx` (rojo sin el arreglo). Gate en vivo (carrera reproducida, iframe a los 7 s):
    `docs/done/evidence/NORTE.2.13/race-probe.log`. Ensayo 6 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-6.json`):
    A 2 min 14 s, B 44 s, C 3 min 43 s (QA pass); capturas miradas: web en el Browser, cambio señalado aplicado.
    Visto y anotado: el agente deja 4 terminales de dev abiertas (install/dev repetidos) en las pestañas.
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos
  Después de NORTE.2 (Carlos, 12-10): varios agentes en paralelo sin pisarse (`docs/done/ideas-2026-07.md` #56). Hoy corre una
  tarea a la vez; primero se cierran los pendientes de NORTE.2.
  - [x] **NORTE.2.5 — Un turno de Dev que edita no se corta a los 2 min.** (ensayo 2, 12-10: turno de Codex muerto a
    los 121 s sin escribir nada) El tope de 120 s del chat (`handlers/chat.ts`) era para respuestas de texto. Hecho:
    `chatTurnTimeoutMs` (`src/chat/turn-timeout.ts`) da 30 min con `canEdit` (Stop corta antes), 120 s sin; `POST
    /api/chat` sin `idleTimeout` de 60 s (`server.ts`, qa P1). Test `turn-timeout.test.ts`. Falta: gate en vivo (ensayo 3).
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): 2 defectos, corregidos
  - [x] **NORTE.2.4 — Proyecto vacío nace con git.** Banner "not a git repository" en un proyecto vacío y visible
    aun con `.git` creado (lee el estado una vez). Choca con `src/projects/ensure.ts:5` ("registrar nunca implica
    inicializar"). GO de Carlos 2026-12-10.
    Hecho: `ensureProject` llama `ensureGitForEmptyProject` al registrar (solo carpetas con archivos de OrchestOS;
    sin identidad git no falla y queda el botón). Test `NORTE.2.4` en `projects-choose.test.ts` (rojo sin el arreglo).
    Gate en vivo: smoke del ensayo sin banner, `docs/done/evidence/NORTE.2.4/live.log`.
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos

Orden de trabajo (Carlos, 2026-12-04). NORTE.1 da la cifra que ordena lo demás (intervenciones humanas por
corrida); cada fallo que muestre se abre aquí con su evidencia. USO.59 y USO.60 tienen el código hecho y se cierran
con la primera corrida de NORTE.1, que es su gate en vivo. De USO.70 se toma solo la fila que NORTE.1 toque.

- [ ] **USO.91 — La suite tarda 6 min; objetivo: segundos al trabajar y ~1 min completa.** (Carlos, 12-11: "los tests
  se llevan la mayor parte del tiempo, no el producto") Medido 12-11 (`bun test --reporter=junit`, serial): 367
  archivos suman 329 s; 16 archivos son el 60 % (`aud21-task-execution` 34 s, `worktree-contract` 26 s,
  `harness-worktree-resume` 17 s, `aud22-processes` 14 s, `chat-r5-reliability` 13 s…: git real, procesos y
  esperas). `test:coverage` completo: 352 s. Referentes (investigación 12-11, Beck/Fowler/Google/Shopify): el
  ciclo de trabajo en segundos, la suite de commit bajo 10 min, lo lento (git, procesos) separado de lo unitario,
  paralelizar y podar tests redundantes. Bun 1.3.14 trae `--changed`, `--parallel`, `--shard`.
  - [x] **USO.91.1 — `--parallel`.** Probado 12-11: 62 s, pero 292 fallos `no such table` (la DB de tests del
    preload no sobrevive al aislamiento por archivo). Diagnosticar y arreglar el preload; medir en macOS y Windows.
    Hecho 12-11: Bun 1.3.14 en `--parallel` no ejecuta lo que sigue a un `await import()` de nivel superior → el
    preload carga las migraciones con `require` tras fijar `ORCHESTOS_HOME`; `plan-render.test.ts` importa
    `renderPlan` de `src/db/plan-doc.ts` (mismo bug). `bun run test:fast` (`--parallel --timeout 20000`): 3584/0 en
    69 s (serie: 361 s). `test:coverage` en serie sigue verde 3584/0 (coverage con `--parallel` no consolida LCOV en
    1.3.14: queda en serie, en CI). Regla en `AGENTS.md` § Gates y tests. Windows: pendiente medir allá.
    Ejecutado por: criterio (diagnóstico y preload); Opus 5.5 (plan-render, script, regla).
  - [x] **USO.91.2 — Flujo diario con `--changed`** (`bun run test:changed`) y la suite completa en pre-push/CI.
    Hecho 12-14: `test:changed` = `bun test --changed --parallel --timeout 20000` (grafo de imports de lo no
    commiteado). Medido: una línea en `src/chat/next-batch.ts` → 39 archivos, 405 tests, 7,7 s; árbol limpio → 0
    tests, exit 0; `--changed=HEAD~2` → 44 archivos, 8,6 s (suite: 3725 tests, 46 s). Regla en `AGENTS.md` § Gates y
    tests; pre-push y CI sin cambios (suite completa). Ejecutado por: Opus 5.5; Sin delegación: una línea de script.
  - [x] **USO.91.3 — Los 16 archivos lentos:** por archivo, ¿qué esperan (sleep, timeouts, git real)? Bajar
    esperas, mover a una capa "lenta" o borrar lo que repite otro test (con evidencia).
    Hecho 12-14: diagnóstico (Codex `analizar`, serie 393 s): 16 archivos = 240 s (61 %); 4 esperan relojes
    (A), 10 usan git/procesos reales (B), ninguno duplica a otro entero (C). Arreglados los A con plazos inyectables
    (defaults de producción iguales): `cli-updates` 10,1 → 0,16 s, `DevPreviewPanel` 17,0 → 3,3 s,
    `codex-app-server` 14,2 → 7,4 s, `aud21-task-execution` 35,2 → 15,5 s (bucle `--all` extraído a
    `runAllTasks` en `src/cli.ts`; los casos cortos siguen por el CLI). Total −50 s en serie; `test:fast` 3730/0.
    Pendiente (USO.91.4): capa lenta para los B (`worktree-contract`, `harness-worktree-resume`, `sandbox-setup`:
    65 s) fuera del ciclo rápido y dentro de CI. Ejecutado por: criterio (Codex); revisó el diff Opus 5.5.
  - [x] **USO.91.4 — Capa lenta para los tests con git/procesos reales.** Descartado 12-14 (Carlos delegó la
    decisión): `test:changed` ya corre solo lo afectado (8-17 s) y `test:fast` 50-85 s; una capa aparte añade un
    mecanismo más sin ahorro en el ciclo diario. Se reabre si `test:fast` pasa de 2 min.
- [ ] **USO.99 — La tarea arranca con progreso: commits recientes y memoria de sus dependencias.** (mismo análisis)
  `buildPrompt` (`src/run/prompt.ts:17-25`) no recibe memoria, `git log` ni `NEXT.md`; la memoria `task/<id>` que
  guarda `recordTaskMemory` (`src/db/task-memory.ts:49`) nunca llega a un ejecutor. Propuesta: bloque de ~10 líneas
  con tope de tokens (últimos commits sobre el área de la tarea, memoria de sus dependencias). Plan corto antes.
- [x] **USO.105 — Cada proyecto, su propio servidor.** (Carlos, 12-15: "en cada proyecto debería correr su propia
  página pero no lo hace") El puerto lo fijaba el agente (`http-server -p 5173` en prueba3 y Prueba4, sin
  `package.json`) y nada lo comprobaba; un servidor en IPv4 y otro en IPv6 comparten número y `localhost` abría el
  ajeno. Hecho (`src/dashboard/dev-processes.ts`): puerto libre por proyecto (sonda IPv4+IPv6, excluye los de otros
  proyectos), en `PORT`; un puerto fijo ocupado se reescribe y el agente recibe `dev-port-moved.md`; sitio estático
  sin `package.json` → `npx --yes http-server . -p 5173 -c-1`; el paso del chat guarda el comando como target.
  Tests: `dev-processes.test.ts` (USO.105 ×2), `step-event.test.ts`. Gate en vivo: `docs/done/evidence/USO.105/live.log`.
- [x] **USO.105.1 — Seis defectos de USO.105 (QA Codex, 12-15, reproducidos en memoria).** En
  `src/dashboard/dev-processes.ts`: (1) dos proyectos que arrancan a la vez reciben el mismo puerto; (2) Restart reusa
  un puerto que ya tomó otro proyecto; (3) la regex reescribe lo que no es puerto (`mkdir -p 5173 && … -p 8080`);
  (4) `--port "5173"` o `--bind` en `python -m http.server`; (5) repetir el comando tras moverle el puerto reinicia;
  (6) fallo a mitad de reemplazo deja la entrada activa y la búsqueda puede sondear 65536. Hecho (12-16): elegir
  puerto y registrar la entrada en serie entre proyectos (`withPortLock`); Restart y Stop en la cola del proyecto
  (`enqueue`) y Restart vuelve a pedir puerto; el puerto se lee por palabras del comando (`commandSegments`/
  `portToken`: comillas, escapes, comentarios, `2>&1`, `|&`, `&` en segundo plano, solo el comando del servidor) y se
  reescribe en forma canónica; repetir compara también con el comando pedido; sin puerto libre la entrada queda
  cerrada; tope 65535. 3 rondas de qa Codex (14 hallazgos, todos con test). 29/29 en el archivo, suite 3898/0.
  Ejecutado por: Opus.
- [ ] **USO.107 — El agente opera el navegador para verificar.** (Carlos, 12-15) El Preview (Playwright) solo tiene
  navigate/screenshot/console/click. Agregar `preview_scroll` (rueda real, por píxeles o hasta un elemento: Lenis y
  GSAP ScrollTrigger solo reaccionan a eventos reales), `preview_hover` (elemento o coordenadas), `preview_type`
  (campo + Enter opcional) y `preview_resize` (móvil/tablet/escritorio). Plantillas, tests, registro en Claude/Codex/
  API; gate en vivo: bajar hasta una animación de la réplica y verla activa en la captura. GO de Carlos pendiente.
- [ ] **USO.108 — El aviso "Actualización disponible" ya no salta.** Compara HEAD del árbol principal
  (`src/dashboard/handlers/dashboard-build.ts:27`), que desde PROC.6 solo avanza con `git pull`. Propuesta: `git fetch`
  periódico contra `origin/master`, cuántos commits nuevos y botón Actualizar (`pull --ff-only` + reinicio del
  dashboard; si no es seguro, dice por qué). GO de Carlos 12-15, junto con UX.1 (el aviso pasa a la barra de estado).
- [ ] **UX.1 — Un solo reparto de espacio en Dev.** (revisión UX de Carlos, 12-15, GO; `docs/specs/UX.md` § 01)
  Inspector y Browser son dos `ResizableAside` con anchos guardados por separado (`OrcaRightInspector.tsx:521`,
  `App.tsx:3081`, `ResizableAside.tsx:28`): a 1024 se pierde el menú, el aviso de versión tapa la URL y un destino
  caído muestra el 502 en texto plano del proxy (`src/preview/proxy.ts:159`). Una fuente de anchos en el contenedor,
  selector de herramientas solo con iconos (Browser, Terminal, Archivos) que conserva el estado de cada una, reparto
  por breakpoints del spec, aviso de versión en la barra de estado (con USO.108) y superficie "Unavailable" con Retry/
  Start (USO.106). Gate del spec: 1440/1280/1024/979/780/779, arrastre sobre iframe sin recargarlo, 125 % de zoom.
- [ ] **UX.2a — La línea de actividad dice qué hace y sobre qué.** (`docs/specs/UX.md` § 02) Hoy "Reading/Editing/
  Running" sin objetivo y un pulso común (`TurnActivity.tsx:41,181`). Verbo + archivo relativo + tiempo tabular, en
  Chat y Dev; prioridad error > herramienta pendiente > texto > espera; concurrencia "+N"; "Working" si no hay
  clase; sin movimiento al terminar; sin repetir animaciones al reconectar. Gate: turno real que lee, edita, ejecuta
  y responde; etiqueta en pantalla < 250 ms tras el evento; un solo Thinking.
- [ ] **UX.2b — Iconos animados por acción.** (`docs/specs/UX.md` § 02, dirección de arte) Tras UX.2a. Glifos
  vectoriales de 1,5 px por acción (leer, buscar, escribir, editar, ejecutar, navegar), distinguibles en captura
  estática, quietos al terminar, movimiento reducido respetado. Cierra con vídeo.
- [ ] **UX.3 — Dictado en Chat y Dev.** (`docs/specs/UX.md` § 04; `IDEAS.md` #8) Decisiones de Carlos 12-15:
  transcripción local con whisper.cpp (sin enviar audio afuera; "Setup" si falta el motor, detrás de un
  `ToolchainProbe`) y onda con el acento del tema, no colores nuevos. Micrófono junto a enviar; Listening + m:ss +
  onda por energía real + cancelar/confirmar; inserta texto editable, nunca envía solo; Escape conserva el borrador.
  Primer paso: muestra real en macOS y Windows antes de fijar modelo. Gate del spec con micrófono físico.
- [ ] **USO.82 — Enter no envía el mensaje en un navegador nuevo.** (La Cosecha, fallo b) Ni "hola" sale con Enter;
  el botón sí. Sin diagnosticar; puede venir de USO.81. Es el primer contacto de quien no programa.
  2026-12-10: no se reproduce con perfil limpio en Chat ni en Dev (Enter → `POST /api/chat`; `docs/done/evidence/USO.81/live.log`).
  Enter y el botón llaman a `handleSend`; con turno en curso Enter encola en silencio y el botón está deshabilitado
  (`AgentComposer.tsx:856`): candidato si reaparece. Se vuelve a mirar en el ensayo de NORTE.2.
- [ ] **USO.59 — Un proyecto nuevo y vacío no puede crear su primera tarea.** (Carlos, 2026-11-29, Demo Agro) La
  carpeta solo tenía `.orchestos/` y `orchestos.config.yaml`; la tarea falló primero por routing y luego por "not a git
  repository", y Carlos tuvo que pulsar "Initialize git". Arreglo: si el proyecto no es repo y la carpeta solo tiene
  archivos de OrchestOS, se inicializa sola al pedir la tarea; con archivos del usuario sigue el botón.
  `src/run/auto-git-init.ts` (`ensureGitForEmptyProject`) reemplaza `existsSync(.git)` en `chat.ts` (2 sitios) y
  `mcp/server.ts`; sin identidad git devuelve false y queda el botón. Tests: `auto-git-init.test.ts` 5/5;
  `bun test src/mcp src/dashboard/handlers` 241/241; sobre una copia de Demo Agro: commit `Initial commit` con
  `orchestos.config.yaml`, `.orchestos/` excluido. Falta: gate en vivo (Carlos pide la tarea en Demo Agro).
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (test MCP) · revisión qa: sin defectos
- [ ] **USO.60 — La primera tarea de Demo Agro no puede pasar QA.** (Carlos, 2026-11-29; GO) 3 intentos de
  `chat-4931d71d…`, `failed_permanent`: (a) Codex corre tareas sin red (`codex-app-server.ts:1120`
  `networkAccess: false`; `codex.ts` `buildCodexArgs` igual) → `npm install` bloqueado, build/test nunca corren; (b) el
  chat pidió capturas que el ejecutor no puede sacar y `public/img` fuera del contrato (outputs solo archivos exactos);
  (c) tras `output_missing` el juez QA solo ve lo escrito en ese intento (`harness.ts:953`), no los outputs preservados,
  y reprobó catálogo/pedido/tests que ya estaban.
  Hecho: tareas de Codex con red (app-server y `codex exec`; el chat sigue sin red); lockfiles no declarados no cuentan
  como escritura (`isUndeclaredLockfile`, en `readWorktreeDiff` y en la validación de worktree del harness);
  `create_task` pide outputs archivo por archivo (assets y lockfile incluidos) y criterios comprobables desde el
  proyecto, sin capturas; el juez QA recibe los outputs preservados, leídos con `resolveProjectPath` (qa: symlink fuera
  del root, corregido). Tests: `bun run test:coverage` 3296/0. Falta: gate en vivo (relanzar la tarea en Demo Agro).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (lockfile en harness, symlink) · revisión qa: 1 defecto, corregido
- [ ] **VER.3 — Criterios tipados: lo que se puede ejecutar no lo juzga un LLM.** (`VER-rumbo.md` §1 y §2, patrones
  1 y 3) `create_task` emite cada criterio con su forma de prueba: `file`, `command`, `http`, `dom`, `visual` o
  `judgment`. Los cuatro primeros los resuelve código del harness, de barato a caro, y el primer fallo vuelve al agente;
  el juez de `qa.ts` recibe solo `visual` (con las capturas de VER.1) y `judgment`, y no puede aprobar un criterio cuyo
  check determinista falló. La tarjeta muestra por criterio qué lo respalda; lo subjetivo dice "juicio", nunca
  "verificado". Va con o justo después de VER.1. Spec con `/effort high` (mismo motivo que VER.1).
  Specs 2026-12-07 (`/effort xhigh`; GO de Carlos el mismo día): VER.3.1 y VER.3.2.
- [ ] **VER.3.1 — Criterios tipados: lo ejecutable lo resuelve código, antes del juez.** Unión `Criterion` (strings
  legados = `judgment`); `file` → `command` → `http`/`dom` en `verifyWeb` → juez; el primer fallo determinista vuelve
  al agente sin llamar al juez. Tras VER.1.1. Spec: docs/specs/VER.3.1.md
- [ ] **VER.3.2 — El juez ve capturas y la tarjeta dice qué respalda cada criterio.** Capturas y `--add-dir` al
  juez; evidencia de `visual` = una captura dada; etiquetas `Checked`/`Browser`/`Screenshot`/`Judgment` y
  miniaturas. Tras VER.3.1. Spec: docs/specs/VER.3.2.md
- [ ] **VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga.** (`VER-rumbo.md` §2, patrones 4–5: StrongDM,
  Anthropic) Antes de teclear, un rol distinto del ejecutor escribe escenarios de usuario (Playwright) desde el prompt
  y los guarda en `.orchestos/scenarios/<tarea>/`, fuera del worktree y del prompt del ejecutor; corren tras VER.3. El
  ejecutor ve el requisito en prosa, no el script. Diff que toca tests, checks o config de lint, `.skip`/`.only` o
  asserts borrados → aviso en su sesión (parte de VER.2). Spec tras VER.1 y VER.3.
- [ ] **VER.5 — Medir: recall del verificador y escapes.** (`VER-rumbo.md` §4) (a) NORTE siembra fallos conocidos
  sobre un resultado aprobado (borrar una imagen, romper una ruta, quitar un handler, cambiar un texto pedido) y cuenta
  cuántos caza la verificación: ese recall es la cifra. (b) Un "no funciona / falta X" del usuario tras `done` se
  registra contra el run (columna o tabla `escapes`) y se cuenta escapes / tareas `done`. Meta: ≤ 2 % sobre criterios
  verificables. Sin esta cifra, ninguna capa nueva entra (cada capa entra cuando el escape medido muestra su hueco).
- [ ] **VER.6 — El escape se vuelve escenario, no lección en texto.** (`VER-rumbo.md` §3; patrón 9) Hoy
  `src/instincts/graduate.ts` escribe la lección como línea en `AGENTS.md` (6 instintos, 2 verificados). Un escape de
  VER.5 genera un escenario de VER.4 que se queda en el proyecto y corre en cada tarea siguiente; la línea en texto
  queda solo para lo que no se puede ejecutar.
- [ ] **USO.80 — Ver qué rol actúa: color y animación por rol.** (Carlos, 2026-12-04: "hay trabajo corriendo pero el
  usuario o incluso yo no sé quién está actuando") Fila de fases en la tarjeta: Orquestador → Ejecutor → Checks →
  Revisor; la activa se anima con el color de su rol y nombra el modelo ("Codex · reviewing"). Cada rol con color
  propio elegible en Settings › Model routing (paleta corta, tonos apagados; celeste queda como acento; sin
  degradados, regla de UI.24: color solo como estado). Vale también en modo Solo (muestra la fase). Es la base visual
  de USO.79. Spec con evidencia, prototipo y GO.
- [ ] **VER.2 — El contrato verifica comportamiento, no nombres de archivo.** (La Cosecha, fallo l; problema 8) Para
  cumplir los outputs declarados (`src/pages/*.tsx`) el agente creó reexportaciones de 2 líneas y metió todo en un
  `App.tsx` de 15 KB y un `index.css` de 14 KB escritos en pocas líneas. Los outputs declarados pasan a ser guía; la
  prueba es VER.1 más los checks. Aviso al agente, en su sesión, ante un archivo declarado que solo reexporta y ante
  líneas desmedidas (estilo minificado). Spec con evidencia y GO, escrito con `/effort high` (ver VER.1).
- [ ] **USO.70 — Auditoría de controles: libertad con verificación.** (Carlos, 2026-12-01; GO al rumbo, § "Libertad
  con verificación") Inventario de cada punto donde OrchestOS bloquea, veta, descarta o restringe al agente (chat,
  creación de tarea, harness, contrato, QA, merge, prompts, permisos de CLI, sandbox/red): `archivo:línea`, qué hace,
  si es daño real o calibración, y propuesta (quitar / aviso / corrección en sesión / se queda). Ya recalibrados:
  USO.49 (reintento), USO.50 (QA "no verificado"), USO.51 (lectura), USO.61 (outputs). Salida: mapa en
  `docs/specs/USO.70-mapa.md` (26 filas, `310d53d6`). GO de Carlos (2026-12-01) a A+B+C en ese orden; D va en
  USO.69. Se quedan (filas 11–14, 20, 23, 25, 26): rutas protegidas, symlinks, chat de solo lectura con salida a
  tarea, worktree obligatorio, checks del proyecto, topes de costo, aprobaciones. Va antes de USO.69 y LRN.3.
  USO.59 y USO.60: código hecho, solo falta su gate en vivo.
- [ ] **USO.70.4 — Modelo de Codex sin precio avisa, no bloquea.** (sale de USO.70.2, fila 5) `codex.ts:726-731`
  lanza si el modelo no está en el catálogo. Pasar a aviso con costo desconocido exige `usd: number | null` de punta a
  punta (`RunRecord.usd_cost`, `ExecutorOutcome.usd`, CLI, evals, `graph-runner.ts:531`, UI `—`); la primera vuelta
  de USO.70.2 lo intentó y rompió 9 consumidores. Ítem propio; no daña hoy (solo modelos nuevos sin precio).

## Congelados hasta que NORTE.2 pase

Ni se toman ni se descartan (Carlos, 2026-12-04, GO al plan de la revisión crítica). Al descongelar, cada uno se
revisa contra el norte antes de volver al orden. Fuera del plan, también congelados: Electron (`docs/done/ideas-2026-07.md` #41), Rust
y lo que quede en `IDEAS.md`.

- [ ] **USO.74.2 — Rewind que también revierte los archivos (opción de T3).** (Carlos, 2026-12-02: "con todo lo que
  implica"; sin abrir hasta cerrar USO.74) T3 ofrece al editar `Revert and keep changes` (default) o `Revert files too`
  ("restaura los archivos al checkpoint anterior a ese mensaje, incluidas tus ediciones; solo en threads con worktree y
  sin otro thread o sesión activa en el directorio"); Orca solo conserva los archivos. Implica, y hoy no existe:
  (1) un checkpoint por turno del chat (`snapshot_before/after` van en `null`, `chat.ts:~1820`; el harness de tareas sí
  los tiene y tiene revert local, `docs/done/ERP.7.md:43-47`); (2) decidir qué pasa con las tareas que el turno
  descartado creó (worktrees, commits, runs: se cancelan o se conservan); (3) límites explícitos: sin revertir acciones
  externas (red, `git push`, otros directorios) ni la memoria propia del proveedor; (4) bloquear si otro hilo o sesión
  comparte el directorio; (5) guardar el árbol sucio del usuario antes de revertir (nada se pierde sin copia).
  Primero spec con evidencia de cómo lo hace T3 (`apps/server/src/orchestration-v2/CheckpointCaptureService`) y GO de Carlos.
  GO de Carlos 2026-12-10: "como T3: revertir archivos o conservar cambios". Evidencia 12-10 (`delegate investigar`):
  VS Code al editar revierte los archivos de ese turno y los siguientes (doc oficial); Claude Code `/rewind` ofrece
  conversación+código, solo conversación o solo código; Zed quitó checkpoints (usa git); nadie revierte terminal ni
  efectos externos. Orden: después de NORTE.2.14 y del NORTE.2 en vivo. Falta el spec (puntos 1–5 de arriba).
  Con el diff por turno de `docs/specs/UX.md` § 03 (Carlos, 12-15): ambos sobre la misma foto del proyecto al empezar y
  terminar cada turno, no un contrato por motor.
- [ ] **USO.79 — El usuario aprende a repartir roles por evidencia, no por texto.** (Carlos, 2026-12-04: "como
  transmito este conocimiento que incluso a devs nos ha costado saber") Tras USO.78. La tarjeta de la tarea muestra
  lo que aportó cada rol: hallazgos del Revisor ("Codex found 2 issues") y costo por rol ("Opus $0.31 · Codex $0.04").
  Avisos solo en el momento útil: en modo Solo, si una revisión del mismo modelo aprobó algo que después falló
  ("Reviewed by the same model · Try Codex"); con cupo al 80 % ("Codex can execute · Switch"). Nunca tutorial.
  Requiere medir hallazgos y costo por rol por run. Spec con evidencia y GO.
- [ ] **USO.77 — Cambiar de CLI dentro de un chat.** (Carlos, 2026-12-03: "que no me suceda a mí no quiere decir que a
  otra persona no le pueda pasar"; antes el mismo día: idea `#79`) Caso: quedarse sin cupo a mitad del hilo (T3 issue 3797,
  varios usuarios). Hoy el modelo cambia solo dentro del mismo CLI (`AgentComposer.tsx:1532` apagado, `lockedCli` en
  `OrchestDevWorkspace.tsx:977`). T3 v2 lo hace con sesión nueva en el otro CLI (PR 12184, fusionado; 3799 y 14197, no);
  Orca: "Hand off to agent" en el historial, leído poco. Alcance: Chat y Dev; desde el siguiente mensaje; el contexto sale
  del historial de OrchestOS, nunca se le pide al CLI sin cupo, y más que los 10 mensajes de `chat.ts:1384`; al volver a un
  CLI recibe lo que no vio (Codex no guarda cuántos mensajes vio); una línea `Claude → Codex` en el hilo; el selector nunca
  cambia solo (T3 issue 21139). Fuera: OpenCode (terminal) y cambiar a mitad de respuesta. Al cerrar reemplaza la regla
  "una sesión = un CLI" (2026-09-22). Spec antes de delegar.
- [ ] **LRN.3.2 — Un fix de producto manda su lección a `review`.** (2026-12-03) Pedido en LRN.3 y cerrado sin hacerlo
  ni preguntar a Carlos.
- [ ] **USO.69 — Ninguna skill activa por defecto; el usuario elige por proyecto.** (Carlos, 2026-12-01: "en todo ADE
  no trae ninguna skill por default, solo deben estar disponibles") Hoy las de la biblioteca del usuario vienen apagadas
  (`src/skills/registry.ts:349`, `.orchestos/skills.json`), pero las 17 de `skills/` y las 9 de `skills/pro/` están
  siempre activas y `pickAutoSkill` (`src/dashboard/handlers/chat.ts:~900`) las elige solo (Demo Agro:
  `frontend-design` 3 corridas, `fix-typescript-errors` 2). Hacer: todas disponibles y apagadas, activación por
  proyecto en Settings › proyecto › Skills, `pickAutoSkill` solo entre activas. Los gates de revisión
  automáticos (`isReviewOnlyGate`) también son opt-in (GO de Carlos, 2026-12-02; Parte 2 también con GO).
  Parte 2 (idea de Carlos, como Orca): cada skill muestra su dueño — avatar de GitHub + `owner/repo` en la fila. Hoy
  ninguna skill guarda su origen (el registro viene de `midudev/autoskills`, `src/skills/fetch.ts:7`): hace falta
  guardar `source: { repo }` al importar y fijarlo a mano en las de `skills/`; avatar cacheado en local; sin origen
  conocido, el logo de OrchestOS.
- [ ] **USO.66 — Preview muestra la página que maneja el agente.** (2026-11-30, sale de USO.65 punto 3) `preview_*`
  (`src/mcp/preview.ts:55`) lanza Chromium headless propio; Preview es un iframe aparte. Primero, prueba de
  viabilidad: Chromium con `--remote-debugging-port`, endpoint guardado junto a la URL del preview, el dashboard se
  conecta por CDP y retransmite `Page.screencastFrame` con entrada del usuario. Si no es viable, Chromium visible.
  Rumbo (Carlos, 2026-12-01, GO): no construir lo que ya existe. Primero evaluar Chrome DevTools MCP (Apache-2.0) y
  Playwright MCP frente a `src/mcp/preview.ts`; si cubren navegar/capturar/CDP, reemplazar el nuestro y lanzarlos por
  demanda. Objetivo ampliado: el agente prueba su cambio en la app y entrega capturas (o video) como evidencia; la
  revisión humana es mirar esa evidencia, no cada paso. Referencias: T3 (preview por MCP), Orca (navegador por
  worktree), práctica 4 de Lauren Tan/Grok Bot (teamday.ai, paráfrasis; post original no leído).
- [ ] **LRN.1 — OrchestOS aprende de los errores.** (abierto 2026-11-13; GO de Carlos a D1–D6; va después de SES.1 y
  no bloquea el uso real) Diseño: `docs/specs/LRN-1-opinion-fable.md`. Decisiones: D1 alcance por proyecto, global
  solo por promoción manual; D2 tope 1.000 tokens o 15 lecciones; D3 proponer ante firma repetida ≥2, par
  fallo→arreglo o corrección explícita en chat; D4 graduación a `AGENTS.md` manual con diff; D5 60 días sin uso →
  `review`, nunca borrado; D6 primer lote F0+F1 (cimientos sin LLM + chat recibe y propone).
  Hechos: F0 (LRN.1a), F1 (LRN.1b), F3 (LRN.1c), en `docs/done/bloque-LRN.md`. Falta F2 (propuesta automática desde
  tareas), que espera datos de uso de F0.
- [ ] **LRN.2 — Una lección probada se gradúa a check, no solo a `AGENTS.md`.** (Carlos, 2026-11-17; mismo principio
  que CHK.1, aplicado al producto) LRN.1 gradúa lecciones a texto de `AGENTS.md`
  (`docs/specs/LRN-1-opinion-fable.md:79`). Agregar un segundo destino: si la firma del fallo es detectable en el diff
  o en un test, la graduación propone un test o regla de lint en el repo del usuario, con aprobación humana igual que
  hoy. Va después de LRN.1 F2 (necesita firmas reales). Spec antes de código. Con la esencia del 2026-12-01: el check graduado guía (su fallo vuelve al agente en sesión), se puede desactivar y lleva su origen; nunca veta trabajo.
- [ ] **MUT.1 — Shards de mutación pasan de 3 h.** (nocturnas 2026-11-14 y 2026-11-15 rojas) `runtime-boundaries`
  (2h11 el 11-12), `executors-codex-engines` (2h30), `executors-codex-server-c` (2h35) y `-b` (2h53) crecieron con la
  suite hasta el `timeout-minutes: 180`; uno además perdió el runner. Hecho: reparto por mutantes ejecutables medidos
  en los reportes del 11-12: `runtime-boundaries` → `-sandbox` (467) y `-checks` (415); `codex-engines` → `codex.ts`
  (239) y `-b` `external.ts` (307); `codex-app-server.ts` 346-fin → b 346-492 (182), c 493-645 (203), d 646-882
  (159), e 883-fin (201). Los cortes en 492 y 882 no los cruza ningún mutante ejecutable (en 882 solo 2
  `CompileError`). Test nuevo: los rangos cubren el archivo sin huecos ni solapes (verificado que falla con un hueco).
  Falta: la nocturna del 2026-11-16 en verde con todos los shards bajo ~1h30.
  2026-11-18: nocturna del 11-17 (run 44075536272) 14/15 verdes; `executors-routing-b` cancelado al llegar a 3 h
  (antes 2h14–2h29; 793 mutantes, dry run de 49 s). Esa corrida arrancó antes de MUT.2 (`52c93ccb`), sin muestreo.
  Corte por mutantes ejecutables del reporte del 11-16: `routing-b` = `step-event.ts` (295); `routing-d` nuevo =
  `chat-adapters.ts` (96) + `task-engines.ts` (77). Test de particiones 11/0.

### Windows (etapa 3)

- [ ] **WIN.1 — Prueba de humo en Windows: instalar, arrancar el dashboard, un turno de chat y una tarea.**
  (abierto 2026-11-12; Carlos: "no sé si funcione en Windows") Nunca se corrió en Windows: los 5 workflows de
  `.github/workflows/` usan `ubuntu-latest` y el desarrollo es en macOS. Sospechas por grep del 2026-11-12, sin probar:
  en `src/` (sin tests ni la app) solo `dashboard/handlers/projects.ts:142,164` consulta `process.platform`, y 16
  archivos usan construcciones POSIX (grupos de procesos, `SIGKILL`, modos de archivo, shell, `/dev/null`, `which`),
  entre ellos `run/process-tree.ts`, `dashboard/terminal.ts`, `dashboard/auth-token.ts`, `dashboard/settings-store.ts`,
  `run/sandbox.ts`, `mcp/readonly.ts` y los ejecutores `codex-app-server.ts`, `generic-cli.ts`, `opencode-server.ts`.
  Fase 1: en un Windows real (o `windows-latest`) instalar, correr `orchestos dashboard`, enviar un turno de chat con
  un CLI y correr una tarea; guardar la salida de cada paso que falle. Fase 2: un ítem `WIN.n` por fallo, primero lo
  que impide arrancar. Nada se arregla a ciegas antes de la fase 1. Si lo roto es mucho, publicar "macOS/Linux;
  Windows experimental" lo decide Carlos.
  2026-11-13: confirmado por lectura que la terminal integrada no abre en Windows: usa `$SHELL`, `/bin/zsh` o
  `/bin/sh` como respaldo (`dashboard/terminal.ts:36-39`). La detección de CLIs debería funcionar: arma el PATH con
  `delimiter` y omite el login shell si no hay `$SHELL` (`run/executors/cli-discovery.ts:31-43`). La fase 1 la corre
  Carlos con Claude en su máquina Windows; al cerrar, un job `windows-latest` con `bun run test:coverage` en CI.
  2026-11-15, fase 1 en CI (Carlos aún sin Windows; hará una VM): workflow manual `.github/workflows/windows-smoke.yml`
  (`gh workflow run windows-smoke.yml`, artefacto `win1-smoke`). Primera corrida: `install.ps1` no parseaba en
  PowerShell 5.1 (UTF-8 sin BOM), arreglado en `d834f2b0`. Segunda: el instalador levanta el dashboard, la API
  responde, typecheck y ui-gate `smoke` 7/7 pasan; `bun test` 2737 pass / 216 fail, agrupados en WIN.2–WIN.7.
  Evidencia: `docs/done/evidence/WIN.1-ci.json`. Falta lo que pide un CLI con sesión (turno de chat y tarea): en la VM.
  Unos 30 archivos más con 1–5 fallos sueltos sin ítem: se re-corre el workflow tras WIN.2–WIN.4 (muchos comparten
  esas causas) y lo que quede se reparte.
- [ ] **WIN.6 — CLIs y procesos en Windows.** (WIN.1 fase 1) `providers` 13, `aud22-processes` 10, `chat-sessions` 8,
  `chat-r5-reliability` 6, `aud21-task-execution` 6, `generic-cli`, `process-tree`, `opencode/claude-task-approvals`,
  `cli-health`, `cli-search-path` ("Executable not found in $PATH": `.cmd`/`.exe` de npm). Confirmar en la VM con un
  CLI real antes de arreglar lo que dependa del binario.
  Sonda en windows-latest (`.github/workflows/win-probe.yml`, temporal; runs 43792978378, 43793248008, 43793499256):
  `Bun.which`/`Bun.spawn` encuentran y lanzan `.cmd`; `node:child_process.spawn` de `.cmd` da `EINVAL` (rompe
  `codex-app-server.ts:124` y `generic-cli.ts`); `kill(-pid)` da ESRCH y `proc.kill` deja huérfano al nieto, `taskkill
  /T /F` mata el árbol; Bun **rechaza** (`ERR_INVALID_ARG_VALUE`) todo argumento con `" & % ^ !`, salto de línea, etc.
  hacia un `.cmd`. Consecuencia: con Codex, OpenCode o Claude instalados por npm (`.cmd`) ninguna tarea arranca en
  Windows, porque el prompt va en argv (`codex.ts:141`, `opencode.ts:75`, `external.ts`) y siempre trae esos
  caracteres; además argv de Windows tope 32 767 caracteres.
  Hecho (`09db2b15`): `killTree` usa `taskkill /T /F` en win32 y `codex-app-server` mata por `killTree`.
  2026-11-16, en el Chrome de Carlos tras WIN.6a y WIN.6c (dashboard reiniciado): Codex responde en Chat ("Hola" →
  "¡Hola! ¿En qué te ayudo?", `app-server`, turno 12,8 s) y en Dev (proyecto orchestos, GPT-6-Luna → "DEV-OK").
  El `app-server` con `node:child_process` ya arranca: el timeout de `initialize` venía de `detached` (WIN.6c), no
  hace falta pasarlo a `Bun.spawn` (WIN.6b descartado). Evidencia: `docs/done/evidence/WIN.6-live.json`.
  Falta (cambio de varios motores, espera GO): prompt por stdin donde el CLI lo acepte, o resolver el shim `.cmd` de
  npm a `node script.js`/`.exe`; lanzar con `Bun.spawn` en `codex-app-server` y `generic-cli`; fixtures de test
  multiplataforma (PATH con `delimiter`, CLIs falsos `.cmd`).
  Avance del 2026-11-18: el launcher del catálogo y `codex exec` usan la ruta que detecta el PATH en ejecución.
  Validado con shims de prueba en el clon Windows. Sigue pendiente Claude/OpenCode vía `.cmd`.
- [ ] **WIN.6d — Claude y OpenCode instalados por npm (`.cmd`) arrancan tareas en Windows.** (WIN.6, lo que queda de
  "Falta") Prompt por stdin donde el CLI lo acepte o shim `.cmd` resuelto a `node script.js`/`.exe`
  (`opencode.ts:75`, `external.ts`); `generic-cli` con `Bun.spawn`; fixtures multiplataforma (PATH con `delimiter`,
  CLIs falsos `.cmd`). Espera GO (varios motores).
- [ ] **WIN.7 — Scripts de desarrollo en Windows.** (WIN.1 fase 1, baja prioridad: no los usa el usuario final)
  `adversarial-review`, `mutation-test-shard`, `startup-guard`, `session-status`, `context-adapters`.
- [ ] **WIN.11 — Probar OrchestOS con IA local (Ollama) en Windows.** (Carlos, 2026-11-16: "si tengo una AI local
  quiero ver qué tal funciona") En el PC Windows hay Ollama 0.9.0 con `qwen2.5-coder:7b`. OrchestOS ya tiene la sesión
  de Chat de agente `local`, que exige un modelo `ollama/*` (`dashboard/handlers/chat.ts:1465`, cliente
  `dashboard/llm/clients.ts`). Probar en vivo: (1) que el dashboard detecte Ollama y liste el modelo; (2) un turno de
  Chat local (respuesta, latencia, que se guarde en la sesión); (3) si el rol lo permite, una tarea con el modelo
  local. Anotar qué funciona y qué no (calidad de un 7B frente a Claude/Codex, tiempos); cada fallo, un ítem propio.
- [ ] **WIN.20 — Rojos de Windows que pueden ser producto.** (WIN.17, 2026-11-16) Aislar antes de arreglar:
  `context-update-safety` 3 (`--force` no reemplaza `AGENTS.md`), `action-approvals` 3 (clasificación de comandos y
  diffs de Codex), `worktree-contract` 3 (uno es fixture: `out*.txt` no es un nombre válido en Windows; los otros dos,
  merge con exclusiones y renombres), `contract` "attempts every rollback", `tasks-api-init` 1 (crear la primera
  tarea sin init) y `usage-endpoint` 1 (agrupar por día local). Producto roto → arreglo con test; test POSIX → WIN.18.
  Avance del 2026-11-18: fixtures de aprobación, worktree, rollback, primera tarea y zona horaria corregidos.
  `context --force` pasa aislado y falló durante la cobertura base con exit 0 y sin escribir.
  Falta reproducir esa diferencia. [Verificación focalizada](docs/done/evidence/WIN.18-21-local.md).

## Decisiones pendientes de Carlos

- **Modelo de NORTE**: con NORTE.1.5 usa la config del proyecto (Luna ejecuta); queda decidir si alguna corrida mide
  Opus de ejecutor (~7 USD, ~la mitad de una ventana de 5 h).
- Estados de sesión `ended` con **resume/fork** (§C.3) — PI y Codex los tienen; OrchestOS no (anotado en UI.8;
  sin verificar si sigue vigente).
---

## Aparcados

→ [12 ítems fuera del plan desde el 2026-11-12: CI.19, CI.54, CI.55, CI.57, CI.69, CI.76, CI.81, AUD.8, AUD.9,
AUD.10, AUD.27, AUD.28](docs/done/aparcados-2026-11-12.md)

→ [MUT.2 aparcado el 2026-11-23 (tope de memoria del kernel revertido; retomar al reanudar la mutación)](docs/done/aparcados-2026-11-23.md)

## Retirados

→ [11 ítems superados por UI.13/UI.14, retirados 2026-09-22](docs/done/retirados.md)

## Cerrados — evidencia archivada

→ [DONE.md](DONE.md): índice de `docs/done/` por sprint y por bloque.
