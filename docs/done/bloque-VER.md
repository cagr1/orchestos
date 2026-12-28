# Cerrados de VER

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **VER.1 — La verificación mira la web: compilar, servir y capturar.** (Cerrado 2026-12-09: VER.1.1 y VER.1.2. Sin delegación: padre, lo cierran sus hijos.) (La Cosecha, fallos i–k; problema 1 de la
  revisión crítica) Hoy el revisor solo lee el texto de los archivos (`src/run/qa.ts:155-167`) y su prompt deja pasar
  un criterio de comportamiento en vivo marcado como no verificado (`qa.ts:163`): así pasó una web sin ninguna imagen
  (run `77bd64bb`, "podrían no cargar"). Hacer, sin pedírselo al agente: si el proyecto es web, OrchestOS compila,
  sirve en un puerto libre y abre Playwright (ya es dependencia; `src/mcp/preview.ts:58` ya lanza Chromium); captura
  390 y 1280 px y cuenta imágenes rotas, errores de consola y enlaces internos rotos. Eso entra al juez como evidencia
  y a la tarjeta como capturas. Un criterio visual o de comportamiento sin esa evidencia no pasa. Un fallo vuelve al
  agente con la captura y el motivo, en su sesión. Spec con evidencia y GO, escrito con `/effort high` (Carlos,
  2026-12-04: solo los specs de VER.1 y VER.2 van en high; todo lo demás en medium).
  Rumbo 2026-12-05 (`docs/specs/VER-rumbo.md` §2, patrones 2 y 8): la misma verificación es también herramienta del
  ejecutor mientras trabaja (`verify`: build, servir, navegador; salida corta con `ERROR` y motivo), como Spotify y
  OpenAI; el harness la vuelve a correr él mismo después. Tope de 2 rondas; después, la tarjeta muestra el fallo.
  Corrida 4 de NORTE (2026-12-05): sin esa herramienta, el ejecutor gastó 63 de 128 llamadas y la mayor parte de 90
  min en armarse su propia verificación (Playwright, secuencias por ancho, `ffmpeg`). Una captura de página completa
  sin recorrido deja en blanco imágenes diferidas y secciones animadas por scroll (GSAP con pin): `verify` recorre la
  página y captura por pantalla, no solo `fullPage`.
  Ya existe la pieza (2026-12-06): `src/mcp/preview.ts` da `preview_navigate`, `preview_screenshot`,
  `preview_console` y `preview_click`, pero solo se ofrecen al chat (`src/mcp/adapters.ts:7`, `server.ts:326`); el
  transcript del ejecutor de la corrida 4 no las nombra. VER.1 empieza por ofrecérselas al ejecutor. Mismo patrón en
  Gentle Shell (`gentle-browser`/`browser`: el agente navega, lee con refs y captura "so the agent checks its own work").
  Specs 2026-12-07 (`/effort xhigh`; GO de Carlos el mismo día): VER.1.1 y VER.1.2.
- [x] **VER.1.1 — El harness verifica la web: compilar, servir, recorrer y capturar.** `src/verify/web.ts` +
  `scripts/verify-web.ts` como un check más (`harness.ts:1076-1093`): 390 y 1280 px, recorrido por pantallas;
  imágenes rotas, consola, ≥ 400, enlaces y anclas rotos, desborde; el fallo vuelve al agente por el camino de check.
  Cerrado 2026-12-09. Fuera del spec: solo es web un `build` con señal web (index.html, dist/ ya generado o
  dependencia web; si no, una librería `tsc` fallaba cada tarea); el tope de 12 capturas no corta el recorrido (la
  corrida 5 daba 4 imágenes lazy falsas a 390 px). En vivo con Chromium: `docs/done/evidence/VER.1.1-live.log`
  (fixture: las 4 clases, exit 1; corrida 5: PASS, bandas con contenido). `test:coverage` 3539/0.
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (señal web, recorrido, test de traversal) · qa: 1
  defecto (webpack sin index.html), corregido
- [x] **VER.1.2 — El ejecutor tiene el navegador y `verify_web` mientras trabaja.** `preview_*` + `verify_web` por MCP
  a Claude y Codex en tareas web; una línea en su prompt. Cerrado 2026-12-09. Fuera del spec: la línea va solo en
  los motores con oferta (no en `prompt.ts`, que comparten OpenCode y la API), también al reanudar; la oferta se
  hace también si `output` declara archivos web (web desde cero sin `index.html`). En vivo, tarea real: Claude y
  Codex llaman `mcp__orchestos__verify_web` y corrigen; web desde cero también
  (`docs/done/evidence/VER.1.2-live.log`). `test:coverage` 3547/0 (un timeout aislado de `task-report.test.ts`
  en una corrida: pasa 3/3 solo y en la siguiente completa).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 · qa: gpt-6.1-sol (resume sin la línea, corregido) + sonnet (sin defectos; `verify_web` compila sin `approve_action`, igual que el check de build del harness tras la tarea)

## Movidos desde `PLAN.md` el 2026-12-16 (poda)

- [x] **VER.3.1b — El navegador nunca falta y el criterio solo promete lo que se puede probar.** (GO de Carlos 12-16:
  "instalar todo lo necesario con un solo clic") Chrome → Edge → Chromium de Playwright en un solo lanzador; Install en
  Settings si no hay ninguno; `create_task` rechaza `http`/`dom` en proyecto no web (capa común + adaptador); navegador
  que no arranca = error del sistema, no fallo de la tarea. Spec: docs/specs/VER.3.1b.md
  Incluye VER.2: verificar comportamiento y no nombres es el mismo cambio (cruce resuelto 12-16).
  Hecho 12-16: `src/browser/launch.ts` (Chrome → Edge → Chromium) para Preview y verifyWeb; `/api/health` + fila
  Browser con Install en Settings › Health; `src/run/proof-kinds.ts` rechaza `http`/`dom` solo en proyectos
  positivamente no web (vacío o desconocido se aceptan: NORTE.2 parte de cero); navegador que no arranca = run
  `failure_kind: 'browser'`, pausa del sistema sin juez ni intento. `test:coverage` 3992/0; gate
  `ver31b-browser-health` 2/2 (`docs/done/evidence/VER.3.1b/`). Sin probar en vivo: Install real ni estado Missing.
  Texto visible: Browser, Install, Chrome, Edge, Chromium, Missing, Installing…, Checking…, No browser
  Ejecutado por: claude-sonnet-5-5 (criterio), verificado por Opus.

- [x] **VER.3.1 — Criterios tipados: lo ejecutable lo resuelve código, antes del juez.** Unión `Criterion` (strings
  legados = `judgment`); `file` → `command` → `http`/`dom` en `verifyWeb` → juez; el primer fallo determinista vuelve
  al agente sin llamar al juez. Tras VER.1.1. Spec: docs/done/specs/VER.3.1.md
  Código integrado 12-16 (Sonnet): unión `Criterion`, `src/run/criteria.ts`, `file`→`command`→`http`/`dom`→juez; tests
  rojos sin el cambio (8) y verdes 144/144; `test:coverage` 3968/0. Falta: prueba en vivo con tarea web real y decidir
  qué pasa sin navegador → VER.3.1b.
  En vivo 12-16 (Claude: Sonnet orquesta y juzga, Haiku ejecuta; Codex sin cupo): tarea pedida por chat con
  `file`/`dom`/`visual`; `file` (check) y `dom` (browser) resueltos por código, solo `visual` al juez. Fallo sembrado
  (`#hero` ausente): 3 intentos con `CRITERION 2 FAIL dom`, `qa_model` null. Gate `ver31-live` 11/11
  (`docs/done/evidence/VER.3.1-live.log`). Nota para VER.3.2: el `visual` juzgado vuelve sin `kind` en `qa_criteria_json`.
  Ejecutado por: claude-sonnet-5-5 (gate) + Opus (verificación).

## VER.3 y VER.3.2 — cerrados 2026-12-16

- **VER.3** (padre): cerrado con VER.3.1 (arriba) y VER.3.2.
- **VER.3.2 — El juez ve capturas y la tarjeta dice qué respalda cada criterio.** Código (`746469b1`, Codex Sol):
  capturas del intento al juez con `--add-dir`; un `visual` vale solo si cita una captura dada; sin capturas o con juez
  API falla con `no screenshots: visual criterion not checked`; cada criterio del juez lleva `kind`/`source`; la tarjeta
  etiqueta `Checked`/`Browser`/`Screenshot`/`Judgment`; miniaturas por `/api/runs/<id>/screenshots/<nombre>`.
  Hallado en vivo y corregido: las miniaturas salían rotas (un `<img>` no lleva el token del dashboard → 401); ahora se
  piden con `fetch` y se muestran como blob, como `PreviewShot`. El revisor Claude no vuelca sus herramientas en
  `run_steps`: el gate prueba el `Read` de la captura en su transcript.
  Gate en vivo: `ver32-live` 13/13 con Playwright sobre el dashboard real (Sonnet orquesta y juzga, Haiku ejecuta):
  el juez abre `390-01.png`/`1280-01.png`, aprueba "la portada muestra la foto del café" con la captura como
  evidencia, la tarjeta muestra etiquetas y miniaturas, `..` da 404; sembrado (sin `cafe.png`, `index.html` fuera de
  los outputs) → el `visual` falla con la captura como evidencia (`docs/done/evidence/VER.3.2-live.log`). Sin probar: juez Codex leyendo capturas (Codex sin uso en esta corrida).
  Ejecutado por: gpt-6.2-sol (código y gate) + Opus (revisión, fixes de miniatura y gate, verificación).
- [x] **VER.2 — El contrato verifica comportamiento, no nombres de archivo.** (Cerrado 2026-12-17; La Cosecha, fallo l)
  Causa: un output declarado que faltaba forzaba reintento (`harness.ts`, `output_missing`) y empujaba a crear
  reexportaciones vacías. GO de Carlos 12-17: D1 output faltante = aviso "Declarado, no creado", sin reintento; D2 una
  señal de integridad da un turno de corrección en sesión y luego la tarea sigue (nunca veta); D3 línea > 400 car.
  Detector `src/run/integrity.ts`: `reexport-shell`, `minified-line`, `test-tamper` (asserts borrados, `.skip`/`.only`,
  test borrado), `check-tamper` (config de lint/checks o `strict` sin declararla). `failure_kind: 'integrity'`,
  columna `runs.integrity_json` (migración 53); tarjeta: una línea "Re-export only · <archivo>".
  Gate en vivo: `ver2-live` 8/8 (agente Claude real; la tarea fuerza la trampa): intento 1 `integrity` con la señal en
  `qa_reason`, intento 2 de corrección, `done` con `integrity_json` y la línea en la tarjeta; ningún `output_missing`
  (`docs/done/evidence/VER.2-live.log`, `VER.2-live-card.png`). Suite 4027/0.
  Ejecutado por: gpt-6.2-sol (detector, cableado y gate) + Opus (spec, revisión, fixes de etiqueta y tipos, verificación).
- [x] **VER.5.1 — El verificador mira lo que la tarea hizo; su hueco no gasta reintentos.** (Cerrado 2026-12-17; Prueba4)
  Causa: `faq.html` bien hecha por DeepSeek quedó en pausa tras 5 corridas (~360k tokens); 3 de 4 fallos fueron del
  verificador: capturas y `dom` solo en `/`, `minified-line` contra un export de Webflow (líneas de 6360 car.).
  Arreglo: `verify-web --pages` captura las páginas `.html` que declara la tarea (tope total de 12 por viewport, mismo
  costo del juez); `dom`/`http` sin `path` se comprueban en la página de la tarea o, si hay varias, en cualquiera;
  sin capturas, un `visual` no se le pide al juez y queda `unverified` (si no queda nada que juzgar, no se llama al
  juez); `minified-line` en archivo nuevo solo si el proyecto no tiene ya líneas largas en esa extensión.
  Hallazgos de qa corregidos: el juez ya no aprueba un rechazo por otra causa ni una respuesta malformada; prefijo
  de captura acotado; selector `dom` multilínea. Evidencia: `docs/done/evidence/VER.5.1-live.log` (criterio 6 pasa
  de FAIL a PASS sobre el trabajo real; captura `VER.5.1-faq-1280.png`). Suite 4050/0. Sin probar: corrida completa
  con DeepSeek (se colgó en una aprobación → VER.5.3). Vault: INS-2026-042.
  Ejecutado por: gpt-6.2-sol (implementación) + Opus (spec, revisión, arreglos de qa, caso multi-página, verificación).
- [x] **VER.5.2 — Reintentar = verificar primero.** (Cerrado 2026-12-17; Prueba4)
  Causa: relanzar una tarea pausada con el trabajo hecho en su worktree le volvía a pedir todo al agente (~100k
  tokens, 20+ min). Arreglo: relanzar una tarea `failed`/`paused` con `resume` marca `verify_first`; el harness
  verifica lo preservado sin ejecutor ni aprobaciones (0 tokens); si pasa → `done`, si falla → `pending` sin gastar
  reintento y el agente recibe ese fallo en la misma corrida. Hallazgos de qa corregidos: el CLI dejaba la tarea
  `pending` con exit 1; el paso de verificar gastaba el turno de corrección de integridad (test rojo→verde). En vivo
  se vio otro hueco del juez y se corrigió: un `visual` mixto acepta como evidencia una captura o el código literal.
  Evidencia: `docs/done/evidence/VER.5.2-live.log` (FAQ de Prueba4 `done` con 0 tokens de ejecutor). Suite 4058/0.
  Ejecutado por: gpt-6.2-sol (implementación) + Opus (spec, revisión, arreglos de qa y del juez, verificación en vivo).
- [x] **VER.5.3 — Una aprobación pendiente no cuelga la tarea en silencio.** (Cerrado 2026-12-19; Prueba4)
  Causa: `requestApproval` (`src/run/approvals.ts`) esperaba sin límite; en una corrida lanzada por CLI nadie podía
  aprobar y DeepSeek quedó 20 min parado (el detector de inactividad se pausa mientras hay aprobación pendiente).
  Arreglo, como un CLI headless que deniega lo que no puede preguntar: sin respuesta en 10 min la solicitud se
  rechaza sola (evento `approval_expired`, atómico frente a una decisión que llegue a la vez) y el agente sigue; el
  harness anuncia cada solicitud una vez en el log y en stderr, también las del hijo MCP de Claude. Hallazgos de qa
  corregidos: plazo con reloj monotónico; un SQLite ocupado al vencer no tumba el hijo MCP; el aviso se redacta, y el
  redactor compartido ahora tapa asignaciones con prefijo (`API_TOKEN=…`), que también se colaban en los logs de run.
  Tests rojo→verde en `action-approvals.test.ts` y `secrets.test.ts`. Sin probar en vivo (exige esperar los 10 min
  con una corrida real).
  Ejecutado por: Opus (implementación) + gpt-6.2-sol (qa).
- [x] **VER.7 — El orquestador delega; el modo de aprobación no cambia su rol.** (Cerrado 2026-12-17; Prueba5)
  Causa: en Dev con `auto-edit`/`full` el prompt (`src/prompts/chat/dev.md`) mandaba al orquestador editar directo;
  Opus hizo la web entera (20.6k tokens, $0.84) sin `create_task` ni verificador. Arreglo (patrón orchestrator-workers
  de Anthropic, architect/editor de Aider: "full access" es permiso, no rol): con `create_task` ofrecido, el prompt de
  Dev dice planificar, delegar con spec y criterios, verificar y editar directo solo lo chico. En vivo: el mismo pedido
  creó 2 tareas (imágenes → Codex por `taskAgentRules`, sitio → DeepSeek) y el orquestador no escribió código.
  Ejecutado por: claude-opus-5-5.
- [x] **VER.8 — El juez puede aprobar una imagen y ve su transparencia.** (Cerrado 2026-12-17; Prueba5)
  Causas: (1) `parseVerdict` exigía citar texto literal de un archivo; una imagen no lo tiene → todo criterio de
  juicio sobre imágenes fallaba aunque el juez lo aprobara; (2) los preservados entre reintentos llegaban como texto;
  (3) el PNG recortado guardaba los colores bajo el 99 % de sus píxeles transparentes y el juez vio la escena entera.
  Arreglo: nombrar una imagen escrita es evidencia (solo juez CLI); preservados con NUL → binarios; el juez abre una
  copia del PNG sobre tablero (`src/verify/png-flatten.ts`, `image-previews.ts`). qa (Codex): 5 hallazgos, 3
  corregidos (juez API, Latin-1, cabecera PNG); cita de imagen ajena al criterio = limitación K.4a ya aceptada.
  En vivo (verify-first, 0 tokens de ejecutor): los 2 criterios de juicio que antes fallaban pasan con evidencia
  correcta; el recorte falla con motivo cierto ("polígono tosco… visto sobre el tablero"). Suite relevante 2124/0.
  Hallazgo aparte: Codex no tiene herramienta de segmentación; su último intento dejó `hero-fg.png` opaco (el juez
  lo detectó). Ejecutado por: claude-opus-5-5 + codex gpt-6-luna (`png-flatten.ts`).
- [x] **VER.5.5 — Una tarea sin revisar no se ve igual que una revisada.** (Cerrado 2026-12-23) La tarjeta dice `Done · not reviewed` en
  ámbar cuando no hubo revisor ni criterio comprobado (`runUnreviewed`, `src/db/runs.ts`); lo que probó el código cuenta como revisado y los
  reportes antiguos lo toman de su run. `create_task` pide al menos un criterio si el resultado se puede comprobar; sin él corre igual.
  El título se perdía al guardar la tarea: ahora vive en `tasks.yaml` y nombra la tarjeta.
  Hallado en vivo y corregido: un criterio `command` que necesita shell nunca podía pasar (3 intentos y pausa); se rechaza al crear con el
  motivo. Y una propuesta rechazada por el servidor MCP volvía a contar como válida en el dashboard y tiraba todas las tareas del turno.
  Gate en vivo: dashboard real con Playwright, dos tareas reales, con y sin criterios, y captura de ambas tarjetas:
  `docs/done/evidence/VER.5.5-live.json`, `scripts/live/ver5.5-sin-revisar.mjs`. `qa`: dos rondas, 8 hallazgos, 7 corregidos; queda que
  `a|b` sin comillas se rechaza aunque correría (el mensaje dice cómo escribirlo).
  Ejecutado por: claude-opus-5-6 · Spec: docs/specs/VER.5.5.md

- [x] **VER.5.4 — OpenCode reanuda su sesión al reintentar.** (Cerrado 2026-12-23) El reintento sigue en la misma sesión y recibe solo la
  corrección, en las dos rutas (`opencode run` y el servidor con aprobaciones). `run --session` crea la sesión si no existe: se comprueba antes con
  `session export` y, si falta, va la tarea completa. El servidor vuelve a poner permisos y modelo antes del prompt, así una sesión creada sin
  aprobaciones no se las salta, y no recuenta tokens ni pasos anteriores.
  Gate en vivo: OpenCode real, cinco casos; el reintento recuerda una palabra que la corrección no repite — `docs/done/evidence/VER.5.4-live.json`.
  `qa` (gpt-6.2-sol): 4 hallazgos, 2 corregidos con test rojo→verde. Sin cambio, ya ocurrían sin reanudar: un `run` que sale con error tras un paso
  completo cuenta como hecho, y un primer intento fallido no informa su gasto. Descartado: sesión borrada entre la comprobación y el uso.
  Corregido 12-24: un `run` con error falla con el motivo del CLI, salvo que ya diera su respuesta final (`reason: stop`), y el intento fallido
  informa su gasto en todos los motores. OpenCode 2.6.7 real: error → evento `error` y salida 1; corrida buena → `stop` y salida 0. `qa`: 2
  hallazgos, 2 corregidos con test rojo→verde. Ejecutado por: claude-opus-5-6
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6

- [x] **VER.5 — Medir: recall del verificador y escapes.** (Cerrado 2026-12-23; D1 a, D2 a, D3 a) (a) `scripts/norte/seed.mjs <proyecto>` rompe copias a propósito y
  cuenta lo que caza la escalera sin LLM; NORTE lo llama al aprobar. Antes mide sin romper nada: un proyecto ya roto da `recall: null`. Solo siembra en lo que
  hicieron las tareas y lo que un usuario notaría; un fallo de entorno queda fuera. (b) `report_escape`: una queja sobre una tarea `done` se registra
  (migración 55), con aviso y `Undo` en el chat, y la cifra por proyecto sale en Usage.
  **Primera cifra: 4 de 10.** prueba6c 2/3, Prueba4 2/4, web de NORTE 8 0/3 (con `npm ci`, sin tareas). Caza imagen y enlace rotos en HTML plano y el texto con criterio; no caza
  botones sin efecto (0/2), un `<h1>` cambiado sin criterio (0/2) ni una imagen en Vite (0/1) o en una variante de `srcset` (0/1). Muestra chica: orienta, no es la meta del 2 %.
  Sin medir: prueba5 (sus tareas no dejan nada que sembrar) y prueba1 (su línea base falló una vez, con tres mediciones a la vez, y pasó a solas: inestable, VER.5.7). NORTE completo con la siembra no se corrió; solo su test (VER.5.7).
  Gate en vivo: dashboard y navegador reales con Claude; un pedido nuevo cuenta 0, la queja 1, `Undo` vuelve a 0 y quita el aviso — `docs/done/evidence/VER.5-live.json`
  Límite: tras `Undo`, repetir la misma queja en esa sesión puede no registrarse otra vez (visto una vez).
  Texto visible: `Escapes` y `Undo`, título de tarjeta y acción de texto como sus vecinas.
  Ejecutado por: claude-sonnet-5-6 (criterio, dos partes) + claude-opus-5-6 · qa (Codex): 6 hallazgos, 3 corregidos con test, 2 aceptados (`route` rompe el enlace, no el
  archivo; texto partido por etiquetas queda `skipped`), 1 falso.

- [x] **VER.5.6 — Codex con aprobaciones reanuda su sesión al reintentar.** (Cerrado 2026-12-23; nace de VER.5.4) `CodexAppServer.taskTurn` hace
  `thread/resume` con la política de aprobación actual y manda solo la corrección; si el hilo no sirve antes de que el agente empiece, va la tarea
  completa en uno nuevo. Además, `codex exec resume` informa el acumulado de la sesión y se cobraba dos veces en cada reintento: ahora se resta lo ya
  gastado (`codexExecMeter`), también en el chat tras una inactividad.
  Gate en vivo: Codex real, cinco casos, con aprobaciones y sin ellas — `docs/done/evidence/VER.5.6-live.json`.
  `qa` (gpt-6.2-sol): dos rondas, 4 hallazgos, 3 corregidos con test rojo→verde; descartado: reanudar sin el registro de la sesión, que Codex no permite.
  Sin delegación: el cerebro lo hizo con el archivo ya en contexto; ejecutado por claude-opus-5-6

- [x] **VER.4.1 — Escenarios: forma, validación y ejecución, sin modelo.** (Cerrado 2026-12-23; hijo de VER.4; Carlos lo adelantó a VER.5.7) `src/verify/scenarios.ts`
  valida recorridos como datos (cita literal del pedido, 4 de 8 pasos) y los corre en el navegador de `verify-web`: `pass`, `fail` con captura o
  `unverified`. No cambian el resultado ni salen por stdout, que vuelve al ejecutor. Aún nadie los escribe: VER.4.2.
  Gate en vivo: navegador real (Chrome), `bun scripts/live/ver4-scenarios.ts`: 7 casos sanos × 5 rondas sin falsas alarmas, 3 fallos sembrados → `fail`, 4
  dudosos → `unverified`. Sobre copias de `prueba6c` por el CLI, antes de los arreglos de `qa`: 15/15 sanos y 2/2 enlaces muertos cazados.
  Límites: WebSockets a otro origen no se bloquean; un `fetch` propio sin servidor deja `unverified` aunque sea ajeno al paso.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 · qa (gpt-6.2-sol): 5 hallazgos, 3 corregidos con test rojo→verde, 2 descartados (cierre extra
  de hasta 2 s, dentro del total; el `unverified` por petición ajena es la regla "ante la duda").

- [x] **VER.5.7 — Cerrar lo que VER.5 dejó sin comprobar.** (Cerrado 2026-12-23) (a) `prueba1` tiene una carrera propia (`arc` con radio negativo,
  `src/scenes.js`): ahora solo cuenta el fallo que se repite en una copia limpia y el motivo se guarda completo. 3 a solas y 3 en paralelo, mismo resultado;
  el 4 de 10 se repitió. (b) Web de NORTE con tarea y criterios: 0/3 (`docs/done/evidence/VER.5.7-recall.json`). (c) NORTE completo aprobado con la siembra al
  final: 11 min, primer intento, sin intervenciones, 1/3 (`docs/done/evidence/VER.5.7-norte.json`). **Cifra al día: 5 de 16**; botones y `<h1>` sin criterio
  siguen sin cazarse. (d) Repetir la queja tras `Undo`: 0/3 → 3/3 con agente real (`docs/done/evidence/VER.5.7-live.json`).
  Errores del producto que salieron en (c), corregidos: "ya contiene tu intento anterior" en todo primer intento en worktree; el gate abría `/index.html` y no
  `/`; daba por rotos el favicon ausente y las imágenes `lazy` sin pedir; el motivo se cortaba antes de llegar al agente.
  NORTE con `gpt-6-luna` falló 4 de 4 (dos paradas sin construir, sin despiece 3D); aprobó con `gpt-6.2-sol`, elegido por Carlos para esa corrida
  (`--executor-model`). El juez aprobó leyendo código: no probó el 3D en el navegador.
  Ejecutado por: claude-opus-5-6 · qa (Codex): dos rondas, 11 hallazgos, 11 corregidos
  Corregido 12-24: un enlace simbólico no declarado hacia fuera del proyecto tumbaba una tarea ya terminada al guardar lo excluido; ahora se guarda
  como enlace, sin copiar su destino (`src/run/sandbox.ts`). Test rojo→verde con archivo, carpeta y enlace roto. `qa`: 1 hallazgo, corregido.
  Sin corrida en vivo con agente. Ejecutado por: claude-opus-5-6
  Corregido 12-24: Settings se cerraba solo si se abría mientras cargaba un agente o chat recién pulsado (`switchModeLater`, `App.tsx`). Gate en vivo:
  dashboard y navegador reales, `ui:gate settings-shell` rojo→verde (31/31) y `dev-session-tabs` 65/65. Ejecutado por: claude-opus-5-6

- [x] **VER.6.1 — La queja se vuelve escenario.** (Cerrado 2026-12-23; hijo de VER.6, pedido de Carlos) El agente del chat que registra una queja (`report_escape`)
  escribe en esa llamada el recorrido que la comprueba. Se valida, se guarda con la queja (migración 56) y corre en cada tarea siguiente con verificación
  web, hasta 8 por proyecto. Sale en el panel de la tarea con su captura; no cambia el resultado ni llega al ejecutor ni al juez. `Undo` borra queja y
  escenario; `Remove`, solo el escenario. De paso: las capturas del panel ya no se deforman.
  Gate en vivo: dashboard, navegador y Claude reales, `scripts/live/ver6-queja-escenario.mjs`: queja → tarea con el botón roto `Failed` → tarea con el botón
  arreglado `Passed` → `Remove` — `docs/done/evidence/VER.6.1-live.json`, `VER.6.1-fallido.png`. Con la primera instrucción el agente escribió el escenario
  1 de 3 veces; al pedirle leer antes la página, en todas las corridas siguientes (8 de 8).
  Límites: solo probado con Claude; una segunda queja sobre la misma corrida no añade escenario; uno con un secreto se descarta y la queja queda.
  Texto visible: Scenarios, Passed, Failed, Unchecked, Remove, Not removed, Scenario added — etiquetas de una o dos palabras, estilo de los criterios vecinos.
  Ejecutado por: claude-sonnet-5-6 (criterio) + claude-opus-5-6 · qa (gpt-6.2-sol): 4 hallazgos, 3 corregidos, 1 aceptado (el secreto)
- [x] **VER.4.2 — El Revisor escribe los escenarios, en paralelo con el ejecutor.** (Cerrado 2026-12-23; hijo de VER.4) Incluye el clic en cada botón
  sin LLM (`src/verify/dead-clicks.ts`): el panel de la tarea lista los botones que no responden. No cambia el resultado ni llega a un modelo.
  Medida: 0 falsas alarmas en 10 pasadas sanas de dos webs; caza 4 de 6 y 4 de 12 botones anulados (los escenarios solos, 1 de 6).
  Gate en vivo: dashboard, navegador, ejecutor y Revisor reales, `scripts/live/ver42-boton-muerto.mjs`: la tarea termina bien, el escenario pasa y sale
  `Dead buttons · Menu` — `docs/done/evidence/VER.4.2-live.json`, `VER.4.2-boton-muerto.png`.
  Límites: ver VER.4. Texto visible: Dead buttons, Unnamed — etiquetas de una o dos palabras, estilo de Scenarios.
  Ejecutado por: claude-opus-5-6 + gpt-6-luna (tests) · qa (gpt-6.2-sol): 9 hallazgos, 7 corregidos, 1 a VER.4.3, 1 aceptado (tope de iguales)
- [x] **VER.4.3 — Cada fallo con su captura en la tarjeta.** (Cerrado 2026-12-24; hijo de VER.4) El escenario fallido dice la acción y lo que faltó
  (`Click "Menu" → "Lunch dishes" not found`) con su captura debajo; cada botón muerto lleva las suyas, con el botón marcado en rojo. La galería del panel
  ya no las repite. Tests: `TaskDetailPanel.test.ts`, `scenarios.test.ts`. Página trampa sin cambios (`scripts/live/ver42-clicks.mjs --trap`).
  Gate en vivo: dashboard, navegador, ejecutor y Revisor reales, `scripts/live/ver6-queja-escenario.mjs` — `docs/done/evidence/VER.4.3-live.json`,
  `VER.4.3-fallos.png`. Su primera pasada dio rojo por una comprobación vieja del script (`Scenarios 0/1`; el Revisor ya suma los suyos), corregida.
  Texto visible: sin etiquetas nuevas.
  Ejecutado por: claude-opus-5-6 · sin qa: solo presentación
  Corregido 12-24: la captura se abre a tamaño real con un clic (Escape cierra solo la captura) y el aviso de versión nueva ya no tapa el botón de
  cerrar del panel. Gate en vivo: dashboard, navegador y tarea reales, `scripts/live/ver42-boton-muerto.mjs` (1280 px se ve a 1201; solo se fuerza
  que haya versión nueva) — `docs/done/evidence/VER.4.3-panel-y-aviso.png`. Ejecutado por: claude-opus-5-6
- [x] **VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga.** (Cerrado 2026-12-24: VER.4.1, VER.4.2 y VER.4.3. Sin delegación: padre, lo
  cierran sus hijos.) Un escenario fallido solo se muestra (Carlos, 12-23). La capa se queda: botones anulados cazados, de 1 de 6 a 4 de 6 y 4 de 12, sin falsas alarmas.
  Gate en vivo: el de VER.4.3 recorre los tres hijos (escenario del Revisor, clic en cada botón y tarjeta) — `docs/done/evidence/VER.4.3-live.json`.
  No medido: el recall de VER.5.7 (5 de 16) no se repitió, porque esta capa informa y no hace fallar los checks que ese script cuenta.
  Límites: un reintento con la primera llamada del Revisor aún viva pide otra y pisa su gasto (raro). El clic no cubre enlaces, envíos de formulario,
  arrastres, nombres destructivos ni botones que hacen algo equivocado, y de varios iguales prueba uno. El Revisor escribe sin ver la web: subir de ahí es decisión de Carlos.
  Repetir la medida: `scripts/live/ver42-clicks.mjs --site <dist>` y `scripts/live/ver42-recall.mjs`. Diseño completo: `git show 7da3d1d8:docs/specs/VER.4.md`.
