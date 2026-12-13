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
