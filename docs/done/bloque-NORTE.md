# Cerrados de NORTE

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **NORTE.1 — Prueba de punta a punta repetible: de un prompt a una web verificada.** **Retirado 2026-12-08
  (Carlos): lo reemplaza NORTE.2 (codo a codo); racha final 0/3.** Sin delegación: retiro por decisión de producto. (Carlos, 2026-12-04) Un
  script crea un proyecto limpio desde el commit `04e635b` de `la-cosecha-orchestos` (imágenes y `AGENTS.md`) con el
  prompt original (copia en `~/.orchestos/e2e/la-cosecha/prompt.txt`; el repo es público y el prompt es de un
  cliente), abre el dashboard con Playwright, manda el prompt por el composer y espera la tarea hasta `done` o
  `failed`. Guarda en JSON: intervenciones humanas (todo clic, comando o llamada a la API fuera del chat; el 12-04
  hubo 3: init de git, commit de la config y `POST /api/tasks/:id/run`), minutos, costo, intentos, veredicto de QA y
  capturas 390/1280 px de la web. La primera corrida es la línea base; cada fallo que muestre se abre en esta sección. Con su primera corrida verde, podar los flujos de `scripts/ui-gate/` que prueban pantallas
  congeladas (PROC.1 fila 19).
  Script listo 2026-12-05: `bun run norte` (`scripts/norte/run.mjs`, 15 tests); `--dry-run` verificado (sesión Dev del
  clon con el prompt pegado; limpia procesos). Ejecutado por: gpt-6.2-sol (criterio) · Spec: docs/specs/NORTE.1.md
  Línea base 1 (2026-12-05, `f06cae87`, `~/.orchestos/e2e/norte1/2026-12-05T16-15/`): **fail**, 22,9 min. La tarea del
  chat quedó `pending` y necesitó "Approve & Run" (USO.86); el agente trabajó 20 min y lo cortó el tope de tiempo
  (`exit 143`, `timedOut`) → `paused`, sin merge, sin `package.json` ni web (USO.85). Costo registrado 0,24 USD: solo
  el turno del chat; el run cortado no reporta costo.
  Corridas 3–5 (2026-12-05/06): 3 `pass` falso (NORTE.1.3), 4 fail por tope de NORTE (NORTE.1.4), 5 **pass válido
  1/3** (`2026-12-06T00-17`, `ede554b6`): 0 intervenciones, 28 min, 6,75 USD, QA `pass`, web sin imágenes rotas, sin
  respuestas ≥ 400 ni errores de consola, 0 procesos sobrantes. Sin verificar: secciones animadas por scroll (bandas
  en blanco y mockup vacío en la captura `fullPage`): VER.1. Corrida 6 (`2026-12-06T00-46`): `paused` a los 5,5 min
  por el límite de 5 h de la cuenta de Claude ("out of usage credits"); el producto pausó bien; no cuenta. Cada
  corrida gasta ~6,75 USD del mismo cupo que la sesión.
  Corrida 7 (`2026-12-07T14-19`, `2bef9845`): **pass 2/3** — 0 intervenciones, 27,9 min, 7,21 USD, 1 intento, QA
  `pass`, build ok, sin imágenes rotas, respuestas ≥ 400 ni errores de consola a 390 y 1280. Igual que la 5: bandas en
  blanco en la captura `fullPage` (arriba del hero y antes de "Conoce tu herramienta") y el móvil de WhatsApp vacío
  (VER.1.1 lo resuelve recorriendo; su `dist` queda para esa prueba). `leftovers: 4` (la 5 dio 0): la limpieza los
  mató y `pgrep` quedó vacío, pero NORTE no guardaba cuáles eran; ahora `result.leftover_commands` los lista.
  Corrida 8 (`2026-12-07T16-49`, `199796c2`): **fail, la racha vuelve a 0/3** — 0 intervenciones, 7,24 USD; el
  agente terminó la web a los 28 min (build y tests ok, capturas propias), pero la tarea quedó `paused` por timeout a
  los 48 min y nada llegó a la rama: USO.88.
  Corrida 9 (`2026-12-07T17-45`, `97592ee5`): **no cuenta** — el límite de 5 h de Claude la cortó a los 17 min
  (`paused`, "out of usage credits"); USO.88 sigue sin prueba en vivo.
  Corrida 10 (`2026-12-08T14-51`, `ba1eaed6`, primera con la config: Luna ejecuta): **fail** — 0 intervenciones,
  13,6 min, 0,14 USD. Intento 1 (13 min): Luna dejó todo en `App.tsx` sin las páginas declaradas → `output_missing`
  y reintento (comportamiento previsto). Al pasar al reintento el `task run` murió con `kill() failed: EPERM` en
  `killTree` (macOS da EPERM al grupo cuyos miembros ya son zombis) → `paused`. Arreglado: EPERM se trata como ESRCH
  (`src/run/process-tree.ts`, test rojo→verde; qa Codex sin defectos).
  Corrida 11 (`2026-12-08T15-13`, `7a8b2723`): **fail** — 0 intervenciones, 11,7 min, 0,97 USD; el arreglo de EPERM
  se vio en vivo (3 intentos sin caída). Luna: intento 1 sin páginas (`output_missing`); 2 y 3 los rechazó Sonnet por
  defectos reales (sin pin ni parallax de GSAP; el flag de reduced-motion se fija después del `useGSAP`) → `paused`
  por 3 intentos. Diagnóstico: una sola tarea con toda la web en el nivel mecánico; lo atacan MET.1.3 (nivel
  `judgment`) y MET.1.4 (partir). Correr NORTE otra vez antes de eso solo gasta cupo. Lectura de cupo al lanzar:
  7 días 25 % (71 % a las 09:51), sin explicar.
  **Hallazgo 2026-12-07 (Carlos): las corridas 1–9 no probaron el método de Carlos.** El clon arranca de `04e635b`
  (12-04 12:17), un minuto antes de `494caa5` (12-04 12:18), que agrega `orchestos.config.yaml` (ejecutor Codex ·
  gpt-6-luna, orquestador Opus 5.5, revisor Sonnet 5.5). Sin config y con `ORCHESTOS_HOME` temporal, rige USO.78 ("sin
  config, el agente del chat hace todo"): las 9 corridas ejecutaron con `claude -p --model claude-opus-5-5` (cada
  `dashboard.log`) y sin aviso (0 líneas de routing en el log). El spec de NORTE.1 lo escribió el cerebro: excluyó el
  commit de la config para no contarlo como intervención y no vio que con él se iba el routing. El cerebro leyó
  `executor_model: claude-opus-5-5` en 9 resultados y dio 2 `pass` sin compararlo con la config. **Las `pass` 5 y 7
  no valen para NORTE.1: racha 0/3.** El routing sí se respeta con config: en la DB real, La Cosecha del 12-04 la
  ejecutó gpt-6-luna (2 intentos, ~8,6 min, ~0,39 USD estimado, QA `pass` de claude-sonnet-5-5) y hay 55 corridas con
  gpt-6-luna desde el 11-22. Web de la corrida 8 (Opus) guardada en `~/.orchestos/e2e/norte1/2026-12-07T16-49/web/`
  (Carlos: "excelente, casi una copia de la original"). Arreglo: NORTE.1.5 y MET.1.
  **Cupo de Claude, 2026-12-07** (transcripts de `~/.claude/projects`, costo estimado; nada de claude.ai visible): la
  ventana 11:30–16:30 se agotó a las 13:03 con ~13,6 USD — NORTE 8 ~7,5 (55 %), NORTE 9 ~3,8 (28 %), cerebro ~1,9
  (14 %; 54 líneas de código). La ventana anterior gastó ~19,4 USD y llegó a 86 % con el mismo volumen de salida
  (278 k tokens): esta cayó entera en horario pico (5–11 AM PT = 8:00–14:00 Ecuador), donde Anthropic anunció en marzo
  de 2026 que el límite de 5 h se consume más rápido (vigencia sin confirmar). **Corrección de Carlos 2026-12-08**: el
  exceso vino de Opus escribiendo código, no del horario; el cerebro no escribe código y el horario no se mira (el
  bloqueo por pico de NORTE se quitó el 12-08). Una corrida con Opus de ejecutor (108
  turnos, 28 imágenes en contexto, contexto de 19 k → 215 k, 13,8 M tokens releídos) cuesta ~7 USD. El cerebro lanzó
  la 9 sin cupo comprobado, como la 6 → NORTE.1.5 lo vuelve check.
  Pasa con 0 intervenciones y la web funcionando (imágenes cargan, sin choques a 390 px). Corre a pedido, no en el
  pre-push ni de noche. Tres corridas seguidas en verde descongelan § "Congelados".
  2026-12-05: el script dejaba su temporal (7 carpetas, ~60 MB, borradas); ahora lo borra si pasa y, si falla, lo
  conserva en `result.temp_dir` para diagnosticar (así se halló la causa de USO.86). qa: un `rm` fallido ya no impide
  escribir `result.json`. Corrida 2 (`9a39b0d5`, 2026-12-05 19:56): fail — 0 intervenciones (USO.86 resuelto: la tarea
  arrancó sola), pero el agente pidió aprobación para su 2.º comando (`find imagenes …; node -v; npm -v`) a los 50 s,
  nadie respondió y el tope de inactividad lo cortó a los 22 min (USO.87). El script no veía aprobaciones pendientes:
  ahora aprueba las que llevan >2 min y las cuenta como intervención.
- [x] **NORTE.1.5 — NORTE prueba la config real y no arranca sin cupo.** (hallazgo 2026-12-07, ver NORTE.1) Tres
  checks en `scripts/norte/run.mjs`, cada uno probado en rojo y verde: (1) el clon parte de un commit con
  `orchestos.config.yaml` (o se le copia la del proyecto); (2) `fail` si el modelo que ejecutó no es el del rol
  `executor` configurado o si hubo respaldo (`roles_json` del run contra la config); (3) no arranca si el cupo de 5 h
  tiene dato de más de ~15 min, falta o deja menos de ~60 %; dice el
  costo esperado. La fuente viva del cupo está por verificar: `~/.orchestos/claude-statusline/orchestos-usage.json`
  estaba parado desde las 09:49 aunque PROC.4 dice que la cuota llega por `refreshClaudeUsageLive`. Borra la advertencia
  de `NEXT.md` que reemplaza. Fix chico → cerebro + qa.
  Código 2026-12-08: clon desde `494caa5` (04e635b + config) y `fail` si falta la config; `roleMismatches` compara
  cada run de `/api/runs` (`provider`/`model`/`qaModel`) con los roles que lee `loadOrcheConfig` y falla sin runs;
  `quotaBlockers` refresca el cupo con `refreshClaudeUsageLive` (la fuente viva; el archivo solo se actualiza con un
  dashboard abierto) y bloquea sin dato, con dato de >15 min, <60 % de la ventana de 5 h (el bloqueo por pico se quitó el 12-08);
  imprime el costo esperado (mediana de corridas previas con el mismo ejecutor; hoy "no data": ninguna fue con Luna).
  `result.json` guarda `roles`, `executor_configured` y `executed`. Tests: 28 verdes; las corridas 1–9 (claude/opus
  contra codex/gpt-6-luna) dan `fail`. En vivo 08:45: `bun run norte` → "Peak hours (5–11 AM PT); use --force",
  exit 1; `--dry-run` → "Executor: codex/gpt-6-luna", clon con `orchestos.config.yaml`, orquestador Opus 5.5 medium
  en la captura. qa (Codex): 3 hallazgos con contraprueba (runs vacíos pasaban, timestamp de la ventana de 5 h,
  mediana par) → corregidos y en los tests. El cupo semanal (28 % libre el 12-08) se imprime, no bloquea.
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **NORTE.1.4 — NORTE espera lo que permite el producto y no deja nada corriendo.** (corrida 4, 2026-12-05,
  `~/.orchestos/e2e/norte1/2026-12-05T22-34/`) El ejecutor trabajó los 90 min (128 llamadas, activo hasta el final) y
  el tope de NORTE (90 min) lo cortó; el producto permite 2 h (`MAX_RUN_MS`). Al cerrar, NORTE paró el dashboard pero
  no el `task run` desacoplado (sobrevive a un reinicio por diseño): `claude -p` siguió 1 h 31 min gastando cupo hasta
  que el cerebro lo mató. Arreglo: espera 130 min y `killLeftovers` mata todo proceso con la ruta temporal única.
  Spec: docs/specs/NORTE.1.4.md
  Código 2026-12-05: `killLeftovers` (pgrep/pkill por la ruta temporal, TERM y luego KILL) en `cleanup`; espera 130
  min. `test:coverage` 3434/0; qa sin defectos. Gate en vivo: corrida 5 (`~/.orchestos/e2e/norte1/2026-12-06T00-17/`)
  `leftovers: 0` y `pgrep -f orchestos-norte-` vacío al terminar.
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **NORTE.1.3 — El verde de NORTE mira la web y la conserva.** (corrida 3, 2026-12-05,
  `~/.orchestos/e2e/norte1/2026-12-05T21-58/`) Primer `pass`: 0 intervenciones, 26 min, 5,74 USD, QA `pass`. Pero
  `web-1280.png` muestra 4 de 6 tarjetas de producto vacías, fotos de "Somos La Cosecha" y mapa en blanco y dos franjas
  vacías; `verdictFor` (`scripts/norte/run.mjs:25`) no mira la web y el `pass` borró el proyecto, así que no se sabe
  si faltan archivos o no cargaron. Arreglo: recorrer la página y contar imágenes rotas, respuestas ≥ 400 y errores de
  consola por ancho; cualquiera falla el veredicto; copiar `dist/` a la carpeta de la corrida. Independiente del
  verificador del producto (VER.1): el instrumento no comparte código con lo que mide. La corrida 3 no cuenta como
  verde. Spec: docs/specs/NORTE.1.3.md
  Hecho 2026-12-05 (`eddc7c74`): `test:coverage` 3431/0; qa sin defectos. En vivo, la misma lógica sobre la web que
  construyó la corrida 4 (`docs/done/evidence/NORTE.1.3-probe.log`): 27 imágenes, 15 diferidas; 5 sin cargar antes del recorrido
  y 0 después; 0 respuestas ≥ 400; 0 errores de consola. Los blancos de la corrida 3 son, con toda probabilidad,
  imágenes diferidas que la captura sin recorrido no cargó (su proyecto ya no existe para confirmarlo).
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **NORTE.1.2 — `approvalSince` conserva tiempos viejos (qa).** Hecho 2026-12-05: se limpian las entradas sin
  aprobación pendiente; `run.test.ts` 15/0. Ejecutado por: mecanico; verificó Opus 5.5

## NORTE.2 — hijos cerrados (movidos de PLAN 2026-12-16)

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
  - [x] **NORTE.2.17 — La tarea y el revisor reciben el pedido literal del usuario.** (Carlos, 12-21: "falta de
    comunicación entre agente") Hoy solo viaja la versión reescrita por el orquestador; se pierden sus palabras, la
    captura y la referencia. Spec: `docs/done/specs/NORTE.2.17.md`. Se mide en vivo junto con 2.16.
    Código 12-21: solo ejecutor y revisor, con tope de 8 000 caracteres; `read_tasks` lo omite. Sin arreglar: el revisor
    por API recibe la ruta de la captura, no la imagen; una tarea creada en un turno automático no lleva la captura
    original. En vivo 12-21: tarea con captura, el ejecutor la abrió y usó Preview; QA pass a la primera, 8 min 43 s
    (5 min fueron el cuelgue de `verify_web`).
    Cerrado 12-21: `6eef237f`; revisó qa. Ejecutado por: gpt-6.2-sol (criterio); verificó y corrigió Opus 5.6.
  - [x] **NORTE.2.18 — Inspección profunda: cinco pedidos reales, OrchestOS frente a Claude Code solo.** (GO de Carlos,
    12-21) Mide tiempo, tokens y calidad paso a paso; cada paso se queda con evidencia, se corrige o se borra. Spec:
    `docs/done/specs/NORTE.2.18.md`.
    Cerrado 12-22: los cinco pedidos ≤ 1,5 × Claude Code solo; publicar desde Dev en Auto-edit pide permiso. Sin arreglar:
    los pasos de A no separan herramienta de modelo. Evidencia: `docs/done/evidence/NORTE.2.18-inspeccion.md`.
  - [x] **NORTE.2.20 — La comprobación visual no cuesta más de lo que aporta.** (Carlos 12-22: "en qué o dónde se pierde ese tiempo")
    Los anchos se cargan a la vez (de ~9 a 5,6 s); comprobación por código; imagen solo según riesgo; al cambiar solo una foto se abre la foto,
    sin captura. Pedidos 1 (21–29 s), 3 (32–33 s) y 4 (35–36 s) cerca de Claude Code solo (14–26, 30–33 y 33 s de mediana). El título
    pedía ≤ 5 s por captura: no se cumplió y no era meta de Carlos.
    Evidencia: `docs/done/evidence/NORTE.2.20-{causa,arreglo,vale-la-revision}.md`.
    Cerrado 12-22. Revisó qa. Ejecutado por: claude-opus-5-6.
  - [x] **NORTE.2.19 — Instrucciones: objetivo, hechos y límites; el método lo elige el agente.** (GO de Carlos 12-21; cerrado 12-22)
    Los cinco grupos de `src/prompts/` revisados. Los seis pedidos quedan ≤ 1,5 × Claude Code solo. En `run` y `gen` casi todo es
    formato de un parser. El pedido que delega destapó dos fallos, corregidos: `create_task` corregido se descartaba, y OpenCode
    esperaba 10 min por escribir en su carpeta temporal. Evidencia: `docs/done/evidence/NORTE.2.19-poda.md`.
