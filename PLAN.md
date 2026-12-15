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
121 MB. Es el mismo criterio con el que `IDEAS.md#64` deja a Serena MCP condicionada a medición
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

- [x] **VIS.7 — Actividad en Dev.** Contorno inferior del tab, órbita de carpeta y respuesta en curso. Solo presentación. Verificar en navegador con turno real.
  Hecho 14-12. Radio 10 px, separación 4 px y pulso estático con movimiento reducido. Ver docs/done/bloque-VIS.md.
  Gate en vivo: Playwright `docs/done/evidence/VIS.7-live.json`, VIS.7-motion 4/4. Selector del gate aparte en VIS.7.1.
  Ejecutado por: GPT-6.2 Sol · Spec: docs/specs/VIS.7.md

- [x] **VIS.7.1 — Actualizar comprobaciones de pestaña y selector de modelo.** El gate busca el nombre anterior del diálogo y falla en el recálculo. DevSessionTabs.test.tsx:147-148 aún exige la barra retirada. Verificar el nuevo contorno y el recálculo en Playwright.
  Hecho 14-12. DevSessionTabs 4/4, nombre de diálogo actual y espera en ambas aperturas.
  Gate en vivo: Playwright `docs/done/evidence/VIS.7.1-live.json` recálculo correcto en ambas corridas. Scroll en VIS.7.3.
  Ejecutado por: Codex · Spec: docs/specs/VIS.7.1.md

- [x] **VIS.7.3 — Desplazamiento al fondo intermitente en chat-streaming.** Una de dos corridas falló al medir el fondo con ocho muestras, tras 27/27. Evidencia en docs/done/evidence/VIS.7.1-live.json. Distinguir desfase de render de pérdida de seguimiento sin relajar los 2 px.
  Causa: carrera del gate, no del producto. Medía entre el commit de React y el ResizeObserver que sigue el fondo
  (corre antes de pintar). Diagnóstico con doble rAF: una corrida dio 288 px inmediatos y 0 px tras el frame. Final:
  la distancia "pintada" se lee en el primer callback de un ResizeObserver del gate, creado después del de la app;
  umbral 2 px intacto; 4 corridas 27/27, todas 0/0 (`docs/done/evidence/VIS.7.3-live.json`). Límite aceptado (qa
  ronda 2): otro ResizeObserver que cambie el layout en ese mismo paso falsearía la lectura; los de la app solo hacen
  `setState`, que React aplica en otra tarea. Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 ·
  revisión qa (gpt-6.1-sol): 2 rondas, defecto de la 1 corregido

- [ ] **NORTE.2 — Una web desde cero, codo a codo.** Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  - [x] **NORTE.2.1 — Ensayo automático antes de hacerlo con Carlos.** (Carlos, 2026-12-10: "no probarlo a medias")
    Script que recorre proyecto vacío → primera versión → señalar → cambio → primera tarea, con agentes Codex, y
    deja tiempos y fallos. Spec: `docs/specs/NORTE.2.1.md`.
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
    (ensayo 2 de NORTE.2.1). Spec: `docs/specs/NORTE.2.3.md`.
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
    reanudación de OpenCode server verificada en vivo): `docs/specs/NORTE.2.6b.md`.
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
  Después de NORTE.2 (Carlos, 12-10): varios agentes en paralelo sin pisarse (`IDEAS.md` #56). Hoy corre una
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
- [x] **USO.94.1 — Nits del editor como VS Code: CSS y diff por carácter.** (pendiente menor de USO.94)
  Hecho 12-14: CSS, también dentro de `<style>`, con la paleta CSS de VS Code (selectores `#D7BA7D`/`#800000`,
  propiedades, valores, at-rules) vía clases `cm-css-*` con ámbito CSS (`code-theme.ts`); en archivos `.css` también
  sin ámbito, para que el diff pinte las líneas borradas. Diff unificado y dividido con resaltado por carácter encima
  del fondo de línea (`DevDiffPanel.tsx`, paleta normal y daltónica). Límite: dentro de `<style>` de un HTML, las
  líneas borradas usan la paleta general (`@codemirror/merge` las pinta sin ámbito).
  Gate en vivo: Playwright `bun run ui:gate editor-languages diff-view` 40/40 y 20/20 en dashboard real, 4 temas;
  `docs/done/evidence/USO.94.1/ui-gate-result.json` + capturas. Pasos nuevos rojos sin el cambio (selector azul).
  QA Codex 2 rondas: 2 hallazgos arreglados con paso de gate (sintaxis de líneas borradas; CSS borrado).
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: archivos ya en contexto.
- [x] **USO.92 — El update de Codex falla si el dashboard corre dentro de Orca.** Orca exporta `CODEX_HOME` de su
  cuenta (`…/orca/codex-accounts/…/home`); `provider-update.ts:84` lo hereda y `codex update` no reconoce su
  instalación standalone en `~/.codex/packages/standalone` ("Could not detect the Codex installation method").
  Arreglo: la detección standalone devuelve `CODEX_HOME=<home>/.codex` para el update. Además: guardar la salida
  del último update (hoy se pierde al recargar) y revisar que chats/tareas de Codex no usen la cuenta de Orca.
  Hecho 12-11 (update): la detección standalone devuelve `env.CODEX_HOME=<home>/.codex` y `provider-update.ts` lo
  aplica sobre el entorno heredado. Rojo/verde: sin la línea, `provider-update.test.ts` 14/1; con ella 19/0. Gate en
  vivo: dashboard reiniciado con el `CODEX_HOME` de Orca; Carlos actualizó desde el navegador → `codex-cli 0.177.1` en
  `~/.codex/packages/standalone/current`, `/api/cli-updates` sin update de Codex. Ejecutado por: Opus 5.5.
  Hecho 12-14 (cuenta de Orca): chats, tareas y sondeos de Codex ya usan `~/.codex` (`cli-registry.ts:326` enlaza
  su `auth.json`; `path-policy.ts:146` descarta un `CODEX_HOME` heredado); solo la identidad de Settings leía el de
  Orca (`providers.ts:75`). Ahora lee `~/.codex/auth.json`. Rojo/verde: `providers.test.ts` 16/1 → 17/0. En vivo,
  dashboard con el `CODEX_HOME` de Orca: `/api/providers` muestra la cuenta de `~/.codex` (aquí ambas tienen el mismo
  correo: no discrimina; discrimina el test). Ejecutado por: Opus 5.5 (fix chico); Sin delegación: fix de una línea.
  Hecho 12-14 (salida del update): el servidor guarda el último fallo por CLI (`lastFailure` en `/api/cli-updates`,
  atado a la versión desde la que falló; un éxito lo borra) y el popover lo muestra al abrirse, también tras
  recargar. La salida pierde las líneas con credenciales (`redactUpdateOutput`) y un recorte nunca deja media
  cabecera (`tailOutput`). Tests: `cli-update-status` + `provider-update` 23/0. En vivo: dashboard real, Codex de
  prueba instalado "por npm" con un `npm` que falla de verdad, recarga y captura
  (`scripts/live/uso92-update-salida.mjs`, `docs/done/evidence/USO.92/`). QA Codex 3 rondas: 8 hallazgos arreglados
  con test; 1 descartado (misma versión re-anunciada tras retirarse: el fallo sigue siendo cierto).
  Gate en vivo: Playwright en dashboard real, `docs/done/evidence/USO.92/result.json` + captura `after-reload.png`.
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: archivo ya en contexto, diff chico.
- [x] **USO.93.1 — Distinguir la pestaña seleccionada de la que terminó sin leer.**
  Hecho: subrayado en selección (incluido Browser), tinte y punto en listo sin ver. Typecheck, lint y 4 tests.
  Gate en vivo: Playwright dev-session-tabs 65/65, dev-tab-close-running 13/13 tras fallo intermitente en USO.93.2. docs/done/evidence/USO.93.1-live.json
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93-1d.md
- [x] **USO.93.2 — Impedir que el refresco de proyectos reabra la última pestaña cerrada.**
  Stop and close intermitente, cancelado en DB y pestaña visible. Evidencia en docs/done/evidence/USO.93.1-live.json.
  Hecho: el refresco respeta la lista vacía. Entrar en Dev sigue restaurando la sesión. Test de regresión, typecheck y lint.
  Gate en vivo: Playwright dev-tab-close-running 13/13, dev-session-tabs 65/65. docs/done/evidence/USO.93.2-live.json
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93.2.md

- [x] **USO.93.3 — Entrada del mensaje enviado en Chat y Dev.**
  Hecho: desplazamiento breve sin escala (240 ms), instantáneo con movimiento reducido. 12 tests, typecheck y lint.
  Gate en vivo: Playwright turn-blocks 4/4 (x final de −12 a 0 tras corrección), chat-stop 26/26. `docs/done/evidence/USO.93.3-live.json`
  Ejecutado por: Claude Sonnet · Spec: docs/specs/USO.93.3.md

- [x] **USO.93.4 — Mostrar una sola vez el resultado de actualizar un CLI y permitir reintentar.**
  Hecho: error desplegable sin duplicar, al reintentar se limpia y el éxito sustituye al botón. QA Opus 5.5.
  Texto visible: «Updated» confirma la acción cuando la versión tarda en llegar y el check solo sería ambiguo.
  Gate en vivo: navegador Playwright con npm aislado, fallo y reintento. `docs/done/evidence/USO.93.4-live.json`
  Ejecutado por: claude-sonnet-5-5 y gpt-6-luna · Spec: docs/specs/USO.93.md

- [x] **USO.93.5 — Deslizar la navegación y el inspector sin deformar el contenido.**
  Hecho: navegación e inspector se desplazan 16 px al alternar por botón o atajo. Conservan ancho, sin escala.
  Gate en vivo: navegador Playwright, shell-look 75/75 y dev-session-tabs 65/65. `docs/done/evidence/USO.93.5-live.json`
  Ejecutado por: claude-sonnet-5-5 · Spec: docs/specs/USO.93.5.md

- [x] **USO.93 — Micro-interacciones: el estado del agente se ve en todas partes.**
  Hecho: estado del agente, bloques, acciones, movimiento reducido, actualizaciones y paneles. Detalle en docs/done/bloque-USO.md.
  Gate en vivo: navegador Playwright, paneles con y sin movimiento. `docs/done/evidence/USO.93.5-live.json`
  Ejecutado por: claude-sonnet-5-5 y gpt-6-luna · Spec: docs/specs/USO.93.md

- [x] **USO.96 — "Qué cambió desde tu último turno" en vez de repetir todo el estado.** (misma crítica.) Hoy cada
  turno reinyecta el bloque completo de tareas (`chat-context.ts:157`) y nada avisa de commits u horas pasadas.
  Propuesta: al retomar sesión, un bloque corto de diferencias (commits desde el último turno, tareas que cambiaron,
  tiempo transcurrido) y el estado completo solo en el primer turno. Plan corto y GO de Carlos antes de tocarlo.
  Confirmado 12-13 por el asistente trabajando desde dentro: el snapshot muestra demos viejas y tareas atascadas
  (`chat-4a0d…` pendiente, `chat-b9b3…` fallida) y ningún commit reciente. El plan debe decidir también qué tareas
  viejas salen del bloque (atascadas, de demos), no solo el diff.
  Análisis 12-13: el disparo es `chat-adapters.ts:160` (reinyecta `i.system` entero en `<orchestos-context-update>`
  cuando cambia el hash; la línea `Now:` ya se excluye en `codex-app-server.ts:81`). Las entradas `task/*` del bloque
  Memory repiten tareas y runs: también salen.
  Hecho 2026-12-13 (GO de Carlos: sección entera; `failed` > 3 días a contador): `src/chat/context-delta.ts`
  (`contextDelta`, sonda `GitProbe`) en Claude (`chat-adapters.ts`) y Codex (`codex-app-server.ts`); migración 48
  `last_context_*`; poda por último run; Memory sin `task/*`; lote de `NEXT.md` con `###` para que viaje entero;
  `server.ts` migra al arrancar directo (sin eso el chat fallaba con "no such column"). Tests de adaptador rojos con
  el código anterior; `tsc` 0; 293/0 en chat, executors, migraciones. En vivo: `docs/done/evidence/USO.96-live.md`
  (turno 2 = 308 bytes con el commit nuevo, frente a 7095 del system).
  QA cruzada (Codex, 12-13): 6 defectos con reproducción, corregidos con test rojo→verde: Codex marcaba el contexto
  como entregado antes de terminar el turno; HEAD que retrocede no se avisaba; líneas del lote (`Owner:`, `Now:`)
  abrían secciones o se perdían (el lote va indentado); CRLF y cercas largas en `NEXT.md`.
  Ejecutado por: Opus 5.5 (criterio, roster Claude: Codex sin cupo); verificó Opus 5.5 · Spec: borrado
- [x] **USO.100 — Detener, cerrar pestaña y archivar por separado.** GO de Carlos, 14-12.
  En Dev, Stop interrumpe únicamente el turno de esa sesión y deja pestaña, historial y cambios disponibles.
  La X de la pestaña conserva Ask / Stop it / Keep running. En la barra lateral se archiva solo desde el menú.
  Texto visible: «Stop» identifica el turno que se interrumpe. «Archive» distingue enviar a History de cerrar una
  pestaña. El menú necesita un nombre accesible. Sin borrar sesiones ni cambiar tareas o procesos independientes.
  Hecho: Stop conserva el hilo en Dev y bloquea otro envío hasta que termina la cancelación. QA Opus 5.5.
  Gate en vivo: Playwright dev-tab-close-running 18/18, chat-settings 19/19, aud25-ui 14/14. `docs/done/evidence/USO.100-live.json`
  Ejecutado por: claude-sonnet-5-5 · Spec: docs/specs/USO.100.md
- [x] **USO.97 — Verificar sin tumbar el servidor de desarrollo.** GO de Carlos, 14-12, solo comandos del perfil.
  En Dev con permiso de ejecución, ofrecer build, test y lint definidos por el proyecto. Devolver código de salida
  y salida acotada al agente. Mantener la terminal y el Preview activos. No ampliar permisos de Chat.
  Probar éxito, fallo y corrección en el mismo hilo, cancelación y timeout sin afectar al servidor.
  Revisión de seguridad independiente obligatoria (INS-2026-014).
  En `src/mcp/server.ts:444` separar la herramienta de `run_in_terminal` (`src/mcp/run-in-terminal.ts:10`).
  Entrada enumerada, sin argumentos libres. Resolver en servidor contra el perfil del proyecto activo y su
  política de ejecución. En Auto-edit autorizar solo verificaciones del perfil en el aislamiento del proyecto.
  Si no hay perfil, permiso o aislamiento, informar la causa. No ejecutar comandos arbitrarios ni heredar secretos.
  Gate en vivo con el mismo PID y URL de Preview antes y después. Probar también perfil ausente, orden manipulada
  y proyecto distinto. Revisar la frontera con otro proveedor antes de integrar.
  Hecho: herramienta `verify_project` (build/test/lint del perfil) en copia aislada con `sandbox-exec`, sin red ni
  secretos; procesos con grupo propio rastreados por sandbox. Autorización revalidada durante la ejecución.
  QA de seguridad Codex en 3 rondas (8 medios corregidos, sin altos). Límite aceptado: entre `contains` y `SIGKILL`
  un PID reutilizado (macOS asigna PID crecientes; la vía por identidad es API privada).
  Gate en vivo: `scripts/live/uso97-verificar.mjs` con Claude Sonnet, fallo → corrección en el mismo hilo, PID y URL
  de Preview estables, 403/404/400. `docs/done/evidence/USO.97-live.json`
  Ejecutado por: claude-sonnet-5-5 (r1, r2) · claude-opus-5-5 (arreglos de QA y gate)
- [x] **USO.96.1 — Cambios de Git sin commit entre turnos.** Extiende USO.96 sin reabrirlo. GO 14-12.
  Registrar el estado del árbol al preparar el turno. Tras el primero enviar solo las diferencias, incluidos
  cambios posteriores en un archivo ya modificado. Sin contenido de archivos ni estados repetidos.
  Verificar en Claude y Codex con HEAD fijo y sin perder el delta de commits.
  Extender GitProbe y contextDelta (`src/chat/context-delta.ts:13,113`), Claude (`chat-adapters.ts:171`)
  y Codex (`codex-app-server.ts:858`). Respetar el aislamiento por sesión y worktree. Acotar rutas y tamaño,
  distinguir estado desconocido de limpio y avanzar la referencia solo al entregar el turno. Pruebas con altas,
  borrados, renombres, staging, árbol limpio, sin Git, cancelación y dos turnos idénticos sin reinyectar el bloque.
  Hecho: `git status --porcelain=v2` con huella por ruta (XY + origen + tamaño/mtime, sin contenido), tope 2 000
  rutas y 20 líneas. La referencia avanza al entregar (Codex vía `afterSuccess`); sesión nativa nueva recibe solo el
  delta de Git. Diff leído por el cerebro.
  Gate en vivo: `scripts/live/uso96.1-cambios.mjs` en Claude Sonnet y Codex, HEAD fijo: turno 2 ve `added: draft.md`
  y `modified: notes.txt`, turno 3 `NONE`. `docs/done/evidence/USO.96.1-live.json`
  Ejecutado por: gpt-6.2-sol (criterio) · Spec: docs/specs/USO.96.1.md (borrado)
- [x] **USO.98.1 — Lote legible para el agente.** Extiende USO.98 sin cambiar el Markdown humano. GO 14-12.
  Separar objetivo, siguiente acción, resto del orden y decisiones. Conservar límites, tareas consultables
  y el prefijo estable (INS-2026-003). Probar el caso real de «1.» bajo «Orden» y ausencia de repeticiones
  al retomar.
  En `src/dashboard/handlers/chat.ts:1821` y `src/chat/chat-context.ts:247` transformar solo el lote del prompt.
  Mantener el paso 0 como preparación, el primer paso ejecutable como acción y las decisiones aparte. Sin
  duplicar el objetivo ni inventar una acción cuando falta. Verificar CRLF, cercas, encabezados internos,
  líneas Now/Owner, truncado explícito y un turno real que identifique la acción correcta sin preguntar.
  Hecho 2026-12-14: `chatBatch` (`src/chat/next-batch.ts`) arma Next action / Preparation (paso 0) / Then / Order
  notes / Goal / Pending decisions; sin pasos ejecutables no hay "Next action"; `batchFromNext` (`bun run next`)
  idéntico. Instrucción del bloque: hacer la acción sin preguntar; las decisiones quedan del usuario. Test del handler
  rojo sin el cambio, verde con él; `tsc` 0. En vivo Claude y Codex: `docs/done/evidence/USO.98.1-live.md`
  (`scripts/live/uso98.1-lote.mjs`). QA Codex 2 rondas: 8 hallazgos con test arreglados (cercas, sublistas, paso 0, párrafo/`###` que cierran un paso); 2 descartados: la salida de `bun run next` cambia solo con cercas sangradas o cierres con texto (ahora CommonMark), y una cerca sin cerrar dentro de un paso no se cierra con él.
  Ejecutado por: Opus 5.5 (fix chico); revisó Codex (qa). Sin delegación: fix chico con el archivo en contexto.
- [x] **USO.98 — El chat arranca con el lote de `NEXT.md` en contexto.** (análisis de continuidad, 2026-12-13, contra
  *Effective harnesses for long-running agents* de Anthropic) `/cut` reescribe `NEXT.md` (`src/chat/cut-prompt.ts`),
  pero el chat solo lo ofrece como "Continue. Start from NEXT.md." (`CutReportCard.tsx:6`) y su contexto ni lo nombra
  (`handlers/chat.ts:1791`): retomar depende de que el modelo decida leerlo. Mismo fallo que PROC.5 en el repo.
  Arreglo: el contexto del chat con proyecto lleva las secciones de lote de `NEXT.md` (estado, orden, decisiones
  pendientes; con tope), extraídas con el mismo parser que `bun run next`; `/cut` escribe esos encabezados.
  Hecho 2026-12-13: `src/chat/next-batch.ts` (parser común con `bun run next`, tope 4000) → bloque `## Batch in
  progress (NEXT.md)` en `buildChatSystemPrompt`; `projectNextBatch` con `resolveProjectPath` (symlink fuera → sin
  lote); `/cut` pide `## Status`/`## Next`/`## Pending decisions`, alineados por test con `BATCH_SECTIONS`. Test del
  handler rojo sin el lote, verde con él; `tsc` 0; `src/chat/` + `next.test` + `chat-cut.test` verdes. En vivo:
  `docs/done/evidence/USO.98-live.md` (dashboard real 4343, chat Claude nuevo, el bloque llega al contexto).
  Ejecutado por: Opus 5.5 (fix chico); revisó Opus 5.5 (qa, roster Claude: Codex sin cupo; no es revisión cruzada)
- [x] **PROC.6 — Una sesión, un worktree: nadie espera a otra sesión.** (Carlos, 2026-12-13: "siempre estamos
  esperando que el otro agente termine y eso no es orquestar") Con un árbol y un escritor, Claude y Codex se
  turnaban (el arreglo de CI rojo, delegaciones y búsquedas quedaron bloqueados). Estándar verificado: Claude Code
  (code.claude.com/docs/en/worktrees), Codex (developers.openai.com/codex/app/worktrees), Cursor
  (cursor.com/docs/configuration/worktrees): worktree por sesión.
  Hecho 2026-12-13: método (vault `method/`): `rules.md` § Una sesión, un worktree; `writer-lock.js` niega editar o
  commitear en el árbol principal de los repos con `agent.worktreeOnly` (salvo `pull/merge --ff-only`), tests 42/0;
  `/cut` integra con `pull --rebase` + `push HEAD:<principal>`; `host-codex.md`. Repo: `AGENTS.md` § Git y
  `CLAUDE.md` (push desde el worktree); `bun run next` llena la DB propia del worktree desde su `PLAN.md` (salía
  vacío), test rojo→verde en `plan-worktree-home.test.ts`. Esta misma sesión pasó a un worktree (`EnterWorktree`).
  Ejecutado por: Opus 5.5
- [ ] **USO.99 — La tarea arranca con progreso: commits recientes y memoria de sus dependencias.** (mismo análisis)
  `buildPrompt` (`src/run/prompt.ts:17-25`) no recibe memoria, `git log` ni `NEXT.md`; la memoria `task/<id>` que
  guarda `recordTaskMemory` (`src/db/task-memory.ts:49`) nunca llega a un ejecutor. Propuesta: bloque de ~10 líneas
  con tope de tokens (últimos commits sobre el área de la tarea, memoria de sus dependencias). Plan corto antes.
- [x] **USO.101 — El hilo repite "Thought" vacío y no dice cuánto trabajó el turno.** (Carlos, 12-15, prueba desde
  cero) 181 de 186 pasos `reasoning` en la DB no traen texto (el CLI lo cifra): cada uno salía como "Thought" sin nada
  al desplegar y partía los grupos de herramientas. Hecho: `buildTurnActivity` (`thread/activity.ts`) omite el
  razonamiento vacío sin partir grupos; "Worked for X" al cerrar el turno (`workedMs`, `thread/thinking.ts`) en Chat y
  Dev. En vivo (dashboard del worktree, sesión real de 238 s): de 14 "Thought" queda 1, el que tiene texto;
  "Worked for 3 m 58 s". QA Codex: 4 hallazgos corregidos (ID duplicado, Chat sin pasos, turno
  interrumpido no cuenta tiempo caído, razonamiento vacío en vivo no reabre el anterior).
  Gate en vivo: Playwright en el navegador contra el dashboard del worktree con la DB real,
  `docs/done/evidence/USO.101/live.log`. Texto visible: "Worked for" — una duración no se dice con un ícono. Tests: `activity.test.ts`, `TurnActivity.test.ts`.
- [x] **USO.102 — El agente dice que no tiene navegador hasta que Carlos abre el Browser.** (Carlos, 12-15) Primer
  mensaje "clona exosat.com": respondió que su shell no tiene red ni navegador; tras abrir el Browser interno sí lo usó
  (`preview_*`, "fetched N pages"). Diagnosticar si las herramientas del Preview solo existen con el panel abierto o si
  el prompt no las anuncia; arreglo: el agente sabe desde el primer turno que puede abrir y leer una URL.
  Diagnóstico (12-15, DB turnos `00e8ccd9`, `73f66a97`): (1) `chat-context.ts:290` le dice "your own shell has no
  network" y en el turno 1 solo corrió `ls` y se negó; en el turno 2 su Bash sí bajó `index.html` y `site.css` (200),
  así que la frase es falsa para Claude. (2) `preview_navigate` rechaza todo lo que no sea localhost
  (`mcp/preview.ts:16`): nunca vio el original, solo su copia. (3) Reescribió desde cero con marca propia ("Helion",
  CSS 8 KB contra 372 KB). Claude Code con el mismo modelo y el mismo pedido dio una copia casi literal (Carlos).
  Arreglo propuesto: la frase de red según el sandbox real del motor; Preview abre una URL externa en solo lectura
  para referencia (decisión de seguridad, GO de Carlos).
  Hecho (GO de Carlos, 12-15): Claude en Dev editable tiene WebFetch/WebSearch y el prompt dice la red real de cada
  motor (`external.ts`, `chat-context.ts`); `preview_navigate` abre sitios públicos (`referenceUrl`,
  `preview/local-url.ts`): captura y consola sí, click no; IP privadas, `.local`/`.lan`/`.internal` y redirecciones a
  ellas bloqueadas. Playwright bajo Bun rompe `route.fetch` con Set-Cookie: un documento público sin el recorrido manual
  de redirecciones (`preview.ts`). Ejecutado por Codex (spec) + Opus (fixes y gate).
  Gate en vivo: navegador Playwright real contra exosat (título, 200, captura; click e IP privada rechazados),
  `docs/done/evidence/USO.102/live.log`. Límite: DNS que resuelve a IP privada no se comprueba (sin resolver DNS).
- [x] **PROMPT.1 — Textos del agente fuera del código y capacidades de una sola fuente.** (Carlos, 12-15: "no debe
  haber texto escrito en el código"; punto de partida para mejorar al 100 %) Análisis Codex:
  `docs/reference/prompts-en-codigo-2026-12-15.md` — 18 sitios de `src/` arman texto para LLM con ternarios y
  concatenación; 5 grupos de instrucciones duplicadas; afirmaciones de capacidad decididas en otro archivo (la de red de
  `chat-context.ts` causó USO.102; `create_task` "requiere aprobación" contradice el camino automático, `mcp/server.ts`).
  480 textos de UI literales en 49 archivos (otro ítem). Plan, espera GO: (1) política efectiva por motor/modo/transporte
  (shell, red, web, herramientas, raíces) que usan a la vez lanzadores y prompt; (2) textos en `prompts/` versionados
  con variables tipadas y fragmentos compartidos; (3) test de contrato: prompt y lanzamiento del mismo turno coinciden;
  (4) migrar por riesgo: chat → descripciones MCP/API → contratos de tarea y reintentos → juez, generación, resúmenes.
  - [x] **PROMPT.1a — Política de turno única y prompt de chat desde plantillas.** GO de Carlos (12-15).
    `resolveTurnPolicy` (`src/agent-policy/turn-policy.ts`) decide shell, red, web, edición, herramientas de Claude y
    sandbox de Codex; la leen `buildClaudeChatArgs`, `codex-app-server`, `codex.ts`, `chat.ts` y el prompt. El texto
    vive en 41 plantillas `src/prompts/chat/*.md` (import `type: 'text'`, entra al binario) con `render` que falla si
    falta una variable. Test de contrato por agente × superficie × modo (`turn-policy.test.ts`), probado en rojo
    rompiendo la frase de red; 4 prompts idénticos byte a byte antes/después (`chat-prompt-equivalence.test.ts`).
    `/cut` tiene red (git push): el contrato lo comprueba por operaciones, no por frase. Ejecutado por Codex (criterio);
    verificado por Opus: typecheck, lint, 441 tests de la suite del spec, 1278/1279 de `test:changed` (el rojo es
    USO.103, intermitente y ajeno).
  - [x] **PROMPT.1b — Descripciones MCP/API desde plantillas y política.** Descripciones, acuses y errores para el
    modelo en `src/prompts/tools/*.md` y fragmentos compartidos en `src/prompts/shared/`. `TurnPolicy.taskApproval`
    sale de `taskApprovalFor(permissionMode)`, la misma función con la que `chat.ts` retiene la tarea en Manual:
    `create_task` dice "The user approves the task before it runs." solo en Manual y "Created tasks start
    automatically." en los demás. Equivalencia: 3 listas de herramientas byte a byte, solo cambia `create_task`
    (`src/mcp/tool-description-equivalence.test.ts`). Ejecutado por Codex (criterio); verificado por Opus: typecheck,
    lint, 444 tests de la suite del spec y 1384 de `test:changed` en verde.
  - [x] **PROMPT.1c — Contratos de tarea y reintentos.** `resolveTaskPolicy` da a cada ejecutor sus flags
    (Claude `--allowedTools` `external.ts:60,295`; sandbox y red de Codex `codex.ts:76`; OpenCode `opencode.ts:48`;
    genérico `generic-cli.ts:18`) y elige las frases de shell/git del prompt de tarea. Texto en `src/prompts/task/*.md`
    (44) con fragmentos compartidos: contrato `<<<FILE:…>>>`, guía de skill, alcance, rutas protegidas, salidas; agente
    API (herramientas, errores, resultados) en `src/prompts/agent-text.ts`. Equivalencia: 10 snapshots byte a byte
    (Claude, Codex, OpenCode, agente API con y sin checks, reintento con truncado) fijados con `master` antes de migrar
    (`src/run/task-prompt-equivalence.test.ts`). Contrato en rojo: frase git → 7 fallos; sandbox Codex → 1. Supuesto: el
    prompt dice shell propio también para OpenCode/genérico (ya lo decía); revisar en un ítem si no es cierto.
    Ejecutado por Sonnet (subagente, pedido de Carlos: Codex sin cupo); verificado por Opus: typecheck, lint, 1711/1712
    de `test:changed` (el rojo es USO.103: 1 de 4 aislado, igual que antes del cambio).
  - [x] **PROMPT.1d — Juez, ejecución, generación y resúmenes.** Parte i (`src/prompts/run/`, ~85 plantillas en 21
    archivos: QA, juez de memoria, harness, graph-runner, checks, contract, verify web, diagnose, roadmap, tool-call)
    y parte ii (`src/prompts/gen/`, 56: `/cut`, context-delta, dev-processes, project/setup/skills, curador,
    AGENTS.md, patrones, scaffold y targets de skills, borrador de spec). Equivalencia byte a byte:
    `src/run/run-prompt-equivalence.test.ts` (13) y `src/prompts/gen-prompt-equivalence.test.ts` (35 snapshots), ambos
    probados en rojo. Quedan en código solo mensajes para el usuario y marcadores de datos. Ejecutado por 2 subagentes
    Sonnet en paralelo; verificado por Opus: typecheck, lint, 1749 tests de `test:changed` en verde.
- [x] **USO.103 — `generic-cli.test.ts` "legacy custom CLI timeout…" falla 1 de 3 veces.** (12-15, aislado: 9/0, 8/1,
  9/0) Plazos reales en un test de inactividad (NORTE.2.6a): 500 ms contra un script que imprime a los 150 ms; bajo
  carga el arranque de bun los superaba. Hecho: `genericCliEngine(cli, idleOptions)` y el test usa un reloj manual que
  dispara la inactividad solo con el script vivo (pid escrito). Rojo 3/3 si el CLI muere al arrancar (hallazgo de qa
  Codex), verde 14/14 (6 en paralelo). Ejecutado por: Opus.
- [x] **USO.104 — El cupo no refleja el uso hecho fuera de OrchestOS a tiempo.** (Carlos, 12-15: "estoy en Orca pero
  debería reflejar su cuota en OrchestOS") El cupo ya era de la cuenta (API de Anthropic, app-server de Codex); el
  retraso era de hasta ~2 min (UI cada 60 s + API de Claude 1/min). Hecho: `lastAgentActivity` (`scripts/session-status.ts`)
  fecha la última escritura de cualquier transcript de Claude (`~/.claude/projects`) o Codex (`~/.codex/sessions`), de
  cualquier programa; con uso nuevo la API de Claude se consulta cada 20 s (si no, 60 s); Codex reutiliza su lectura
  si no hubo uso y tiene < 2 min (evita un app-server por sondeo); la UI pregunta cada 15 s. Tests en rojo con 60 s.
  Gate en vivo: lectura real contra la API, `docs/done/evidence/USO.104/live.log`.
- [x] **USO.105 — Cada proyecto, su propio servidor.** (Carlos, 12-15: "en cada proyecto debería correr su propia
  página pero no lo hace") El puerto lo fijaba el agente (`http-server -p 5173` en prueba3 y Prueba4, sin
  `package.json`) y nada lo comprobaba; un servidor en IPv4 y otro en IPv6 comparten número y `localhost` abría el
  ajeno. Hecho (`src/dashboard/dev-processes.ts`): puerto libre por proyecto (sonda IPv4+IPv6, excluye los de otros
  proyectos), en `PORT`; un puerto fijo ocupado se reescribe y el agente recibe `dev-port-moved.md`; sitio estático
  sin `package.json` → `npx --yes http-server . -p 5173 -c-1`; el paso del chat guarda el comando como target.
  Tests: `dev-processes.test.ts` (USO.105 ×2), `step-event.test.ts`. Gate en vivo: `docs/done/evidence/USO.105/live.log`.
- [ ] **USO.105.1 — Seis defectos de USO.105 (QA Codex, 12-15, reproducidos en memoria).** En
  `src/dashboard/dev-processes.ts`: (1) dos proyectos que arrancan a la vez reciben el mismo puerto (reservas leídas
  antes de esperar la sonda; serializar la asignación); (2) Restart reusa un puerto que ya tomó otro proyecto;
  (3) la regex reescribe lo que no es puerto (`mkdir -p 5173 && … -p 8080`): limitarla al segmento del servidor;
  (4) puerto entre comillas (`--port "5173"`) o tras `--bind` en `python -m http.server` no se reescribe; (5) repetir el
  mismo comando tras moverle el puerto reinicia el servidor (compara reescrito con original); (6) si la asignación falla
  en un reemplazo, la entrada queda activa con el proceso cerrado, y la búsqueda puede sondear 65536. Cada uno con su
  test en rojo. Informe: QA Codex sobre `3f4b4ff2`.
- [x] **USO.106 — Browser: levantar el servidor con un clic.** (Carlos, 12-15: "solo presionar un botón y listo",
  mejor que Orca y Claude Desktop) El Browser vacío lista "Servers" detectados sin configuración
  (`projectServerCandidates`: `.claude/launch.json`, scripts dev/start/preview, sitio estático, subcarpetas con su
  sitio); ▶ arranca y abre la página sola; corriendo: punto + puerto y ■; salida con error abre el log. Gate en vivo
  `bun run ui:gate uso106-servers` 2/2 (`docs/done/evidence/USO.106/`). Ejecutado por Codex (criterio, detenido a
  mitad por Carlos y terminado por Opus: fila sin el comando repetido, gate y evidencia).
  Texto visible: "Servers" (título que separa los servidores de los sitios recientes) y "Exited (code)" (un ícono no
  dice el código de salida).
  Ejecutado por: Codex (criterio) + Claude Opus 5.5.
- [ ] **USO.107 — El agente opera el navegador para verificar.** (Carlos, 12-15) El Preview (Playwright) solo tiene
  navigate/screenshot/console/click. Agregar `preview_scroll` (rueda real, por píxeles o hasta un elemento: Lenis y
  GSAP ScrollTrigger solo reaccionan a eventos reales), `preview_hover` (elemento o coordenadas), `preview_type`
  (campo + Enter opcional) y `preview_resize` (móvil/tablet/escritorio). Plantillas, tests, registro en Claude/Codex/
  API; gate en vivo: bajar hasta una animación de la réplica y verla activa en la captura. GO de Carlos pendiente.
- [ ] **USO.108 — El aviso "Actualización disponible" ya no salta.** Compara HEAD del árbol principal
  (`src/dashboard/handlers/dashboard-build.ts:27`), que desde PROC.6 solo avanza con `git pull`. Propuesta: `git fetch`
  periódico contra `origin/master`, cuántos commits nuevos y botón Actualizar (`pull --ff-only` + reinicio del
  dashboard; si no es seguro, dice por qué). GO de Carlos pendiente.
- [ ] **USO.82 — Enter no envía el mensaje en un navegador nuevo.** (La Cosecha, fallo b) Ni "hola" sale con Enter;
  el botón sí. Sin diagnosticar; puede venir de USO.81. Es el primer contacto de quien no programa.
  2026-12-10: no se reproduce con perfil limpio en Chat ni en Dev (Enter → `POST /api/chat`; `docs/done/evidence/USO.81/live.log`).
  Enter y el botón llaman a `handleSend`; con turno en curso Enter encola en silencio y el botón está deshabilitado
  (`AgentComposer.tsx:856`): candidato si reaparece. Se vuelve a mirar en el ensayo de NORTE.2.
- [x] **USO.78.1 — Tarjeta Solo/Team: etiqueta del modelo y oferta única.**
  Hecho: código en `c618f177`. «Solo Opus 5.5» coincide con el composer. «Use Codex» reaparece al guardar Solo.
  Gate en vivo: navegador Playwright, tarea terminada con revisión, recarga y GET de config. `docs/done/evidence/USO.78.1-live.json`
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
revisa contra el norte antes de volver al orden. Fuera del plan, también congelados: Electron (`IDEAS.md` #41), Rust
e `IDEAS.md` entero.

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

→ [cerrados de ACT](docs/done/bloque-ACT.md)
→ [cerrados de CHK](docs/done/bloque-CHK.md)
→ [cerrados de CMD](docs/done/bloque-CMD.md)
→ [cerrados de MSG](docs/done/bloque-MSG.md)
→ [cerrados de AT](docs/done/bloque-AT.md)
→ [cerrados de DOC](docs/done/bloque-DOC.md)
→ [cerrados de H](docs/done/bloque-H.md)
→ [cerrados de I](docs/done/bloque-I.md)
→ [cerrados de R](docs/done/bloque-R.md)
→ [cerrados de S](docs/done/bloque-S.md)
→ [cerrados de ERP](docs/done/bloque-ERP.md)
→ [cerrados de CI](docs/done/bloque-CI.md)
→ [cerrados de CX](docs/done/bloque-CX.md)
→ [cerrados de MR](docs/done/bloque-MR.md)
→ [cerrados de GOV](docs/done/bloque-GOV.md)
→ [cerrados de UI](docs/done/bloque-UI.md)
→ [cerrados de CTX-GUARD](docs/done/bloque-CTX-GUARD.md)
→ [cerrados de SEC](docs/done/bloque-SEC.md)
→ [cerrados de OC](docs/done/bloque-OC.md)
→ [cerrados de ADE](docs/done/bloque-ADE.md)
→ [cerrados de AUD](docs/done/bloque-AUD.md)
→ [cerrados de SES](docs/done/bloque-SES.md)
→ [cerrados de USO](docs/done/bloque-USO.md)
→ [cerrados de LRN](docs/done/bloque-LRN.md)
→ [cerrados de DEV](docs/done/bloque-DEV.md)
→ [cerrados de ONB](docs/done/bloque-ONB.md)
→ [cerrados de RUN](docs/done/bloque-RUN.md)
→ [cerrados de UI / Sprint 30](docs/done/sprint-30.md)
→ [cerrados de Sprint 1](docs/done/sprint-01.md)
→ [cerrados de Sprint 2](docs/done/sprint-02.md)
→ [cerrados de Sprint 3](docs/done/sprint-03.md)
→ [cerrados de Sprint 4](docs/done/sprint-04.md)
→ [cerrados de Sprint 5](docs/done/sprint-05.md)
→ [cerrados de Sprint 6](docs/done/sprint-06.md)
→ [cerrados de Sprint 7](docs/done/sprint-07.md)
→ [cerrados de Sprint 8](docs/done/sprint-08.md)
→ [cerrados de Sprint 9](docs/done/sprint-09.md)
→ [cerrados de Sprint 10](docs/done/sprint-10.md)
→ [cerrados de Sprint 11](docs/done/sprint-11.md)
→ [cerrados de Sprint 12](docs/done/sprint-12.md)
→ [cerrados de Sprint 13](docs/done/sprint-13.md)
→ [cerrados de Sprint 14](docs/done/sprint-14.md)
→ [cerrados de Sprint 15](docs/done/sprint-15.md)
→ [cerrados de Sprint 16](docs/done/sprint-16.md)
→ [cerrados de Sprint 17](docs/done/sprint-17.md)
→ [cerrados de Sprint 18](docs/done/sprint-18.md)
→ [cerrados de Sprint 19](docs/done/sprint-19.md)
→ [cerrados de Sprint 20](docs/done/sprint-20.md)
→ [cerrados de Sprint 21](docs/done/sprint-21.md)
→ [cerrados de Sprint 22](docs/done/sprint-22.md)
→ [cerrados de Sprint 23](docs/done/sprint-23.md)
→ [cerrados de Sprint 24](docs/done/sprint-24.md)
→ [cerrados de Sprint 25](docs/done/sprint-25.md)
→ [cerrados de Sprint 26](docs/done/sprint-26.md)
→ [cerrados de Sprint 27](docs/done/sprint-27.md)
→ [cerrados de Sprint 28](docs/done/sprint-28.md)
→ [cerrados de Sprint 29](docs/done/sprint-29.md)
→ [cerrados de SET](docs/done/bloque-SET.md)
→ [cerrados de TRUST](docs/done/bloque-TRUST.md)
→ [cerrados de CHAT](docs/done/bloque-CHAT.md)
→ [cerrados de SKILLS](docs/done/bloque-SKILLS.md)
→ [cerrados de CFG](docs/done/bloque-CFG.md)
→ [cerrados de TCLI](docs/done/bloque-TCLI.md)
→ [decisiones de Carlos](docs/done/decisiones.md#entregable-rapido) — Fase 2
→ [decisiones de Carlos](docs/done/decisiones.md#ruta-erp) — Fase 2
→ [decisiones de Carlos](docs/done/decisiones.md#i-0-el-orden) — Fase 1
→ [decisiones de Carlos](docs/done/decisiones.md#sprint-30-decision) — Fase 1
→ [cerrados de BRAND](docs/done/bloque-BRAND.md)
→ [cerrados de PROV](docs/done/bloque-PROV.md)
→ [cerrados de COPY](docs/done/bloque-COPY.md)
→ [cerrados de PROC](docs/done/bloque-PROC.md)
→ [cerrados de PODA](docs/done/bloque-PODA.md)
→ [cerrados de NORTE](docs/done/bloque-NORTE.md)
→ [cerrados de MET](docs/done/bloque-MET.md)
→ [cerrados de VER](docs/done/bloque-VER.md)
