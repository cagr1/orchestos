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

## Regla de alcance — Carlos, 2026-12-16

Nada nuevo entra al plan (interfaz, seguridad, herramientas, ideas) hasta cerrar lo que está aquí. Única entrada:
un fallo que nace al trabajar un ítem del plan; se corrige dentro de ese ítem, se cierra y se poda. Lo demás va a
`IDEAS.md` sin ID y sin orden. También fuera: Electron, Rust y lo que haya en `IDEAS.md`. Restricciones de producto
(harness liviano, libertad con verificación): `PRODUCT.md`.

## Orden — de fácil a difícil; dentro de cada etapa, de arriba abajo

### Browser — antes de la etapa 3, tras NORTE.2.19 y NORTE.2.16 (Carlos, 2026-12-22)

- [ ] **USO.110 — El selector del Browser alcanza todas las capas.** (GO de Carlos 12-22, excepción al alcance; los cuatro del Browser van
  en este orden) Anular `pointer-events` al apuntar, saltar capas vacías a pantalla completa y flechas ↑/↓ para cambiar de capa
  (`src/preview/picker.ts`). Diseño: `docs/reference/browser-anotar-y-servidores-2026-12-22.md` § 1. Gate en vivo: seleccionar la línea dorada de
  `prueba6c`, bajo `div.grain`.
- [ ] **USO.111 — El botón del pie muestra los servidores de todos los proyectos.** (GO 12-22) Agrupados por proyecto, el actual primero;
  Open, Logs y Stop por fila; Open de otro proyecto cambia a él. Solo los que lanzó OrchestOS (`listDevProcesses`,
  `DevServersEntry.tsx`). Diseño: el mismo documento § 2. Gate en vivo: dos proyectos con servidor; Stop para solo el suyo.
- [ ] **USO.107 — El agente pasa el cursor y escribe en el navegador.** (Carlos 12-15; GO 12-22) `preview_scroll` ya está y el ancho va en
  `preview_navigate`/`preview_screenshot`. Faltan `preview_hover` (selector o texto) y `preview_type` (selector, texto, Enter opcional), con la
  forma de `preview_click` y solo en el preview local. Plantillas, tests, registro en Claude/Codex/API. Diseño: § 3. Gate en
  vivo: un menú que abre con hover y un formulario enviado. USO.66 (mismo navegador para agente y usuario) queda aparte.
- [ ] **USO.112 — Dibujar sobre la página y mandarlo al agente.** (GO 12-22) Lápiz, flecha, rectángulo, texto y borrador sobre la página viva;
  el agente recibe imagen con trazos, elementos debajo, texto, URL, ancho y scroll. Primer paso, antes de construir: comprobar
  que la captura de Playwright en el servidor coincide con lo que ve el usuario (scroll animado, menú abierto, sesión). Diseño: § 1.

### 3. Tarea y verificador

- [ ] **USO.93 — El usuario ve quién trabaja y el orquestador siempre vuelve con respuesta.** (Carlos 12-17, sube
  al frente) Hoy la tarea es una caja negra: el turno acaba en "Run requested", nadie vuelve a invocar al orquestador
  y los colores de rol no llegan al chat. Plan: `docs/specs/USO.93-orquestacion-visible.md` (GO 12-17). Hecho: 93.1 franja en vivo con color al pie del
  chat (`docs/done/evidence/USO.93.1-live.json`); 93.2 el orquestador vuelve solo al chat cuando la tarea termina, se
  pausa o falla (`docs/done/evidence/USO.93.2-followup-live.json`); 93.3 un fallo del verificador pausa sin cobrar
  intento (`docs/done/evidence/USO.93.3-live.json`); 93.4 lo aprobado entra solo si la base sigue vigente (re-check)
  y no pisa cambios sin guardar (pausa sin cobrar + Apply; `docs/done/evidence/USO.93.4-integracion-live.json`).
  Prueba6 (12-21): la web cumple, el flujo no pasó solo; 4 fallos corregidos
  (`docs/done/evidence/PRUEBA6-resultado.md`). Falta: una corrida con dos tareas que termine sin intervención.
- [ ] **VER.5.4 — OpenCode reanuda su sesión al reintentar.** (hallazgo qa 12-17) Con `resume.session_id`, las dos
  rutas de OpenCode (`opencode run` y el servidor con aprobaciones) abren una sesión nueva: el agente rehace contexto
  y gasta tokens. Codex y Claude ya reanudan.
- [ ] **VER.5 — Medir: recall del verificador y escapes.** (`VER-rumbo.md` §4) (a) NORTE siembra fallos conocidos
  sobre un resultado aprobado (borrar una imagen, romper una ruta, quitar un handler, cambiar un texto pedido) y cuenta
  cuántos caza la verificación: ese recall es la cifra. (b) Un "no funciona / falta X" del usuario tras `done` se
  registra contra el run (columna o tabla `escapes`) y se cuenta escapes / tareas `done`. Meta: ≤ 2 % sobre criterios
  verificables. Sin esta cifra, ninguna capa nueva entra (cada capa entra cuando el escape medido muestra su hueco).
- [ ] **VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga.** (`VER-rumbo.md` §2, patrones 4–5: StrongDM,
  Anthropic) Antes de teclear, un rol distinto del ejecutor escribe escenarios de usuario (Playwright) desde el prompt
  y los guarda en `.orchestos/scenarios/<tarea>/`, fuera del worktree y del prompt del ejecutor; corren tras VER.3. El
  ejecutor ve el requisito en prosa, no el script. Diff que toca tests, checks o config de lint, `.skip`/`.only` o
  asserts borrados → aviso en su sesión (parte de VER.2). Spec tras VER.1 y VER.3.
- [ ] **VER.6 — El escape se vuelve escenario, no lección en texto.** (`VER-rumbo.md` §3; patrón 9) Hoy
  `src/instincts/graduate.ts` escribe la lección como línea en `AGENTS.md` (6 instintos, 2 verificados). Un escape de
  VER.5 genera un escenario de VER.4 que se queda en el proyecto y corre en cada tarea siguiente; la línea en texto
  queda solo para lo que no se puede ejecutar.
  Incluye LRN.2: graduar un escape a check o escenario es el mismo mecanismo (cruce resuelto 12-16).
- [ ] **LRN.2 — Una lección probada se gradúa a check, no solo a `AGENTS.md`.** (Carlos, 2026-11-17; mismo principio
  que CHK.1, aplicado al producto) LRN.1 gradúa lecciones a texto de `AGENTS.md`
  (`docs/specs/LRN-1-opinion-fable.md:79`). Agregar un segundo destino: si la firma del fallo es detectable en el diff
  o en un test, la graduación propone un test o regla de lint en el repo del usuario, con aprobación humana igual que
  hoy. Va después de LRN.1 F2 (necesita firmas reales). Spec antes de código. Con la esencia del 2026-12-01: el check graduado guía (su fallo vuelve al agente en sesión), se puede desactivar y lleva su origen; nunca veta trabajo.

### 4. Lo más difícil

- [ ] **UX.3 — Dictado en Chat y Dev.** (`docs/specs/UX.md` § 04; `IDEAS.md` #8) Decisiones de Carlos 12-15:
  transcripción local con whisper.cpp (sin enviar audio afuera; "Setup" si falta el motor, detrás de un
  `ToolchainProbe`) y onda con el acento del tema, no colores nuevos. Micrófono junto a enviar; Listening + m:ss +
  onda por energía real + cancelar/confirmar; inserta texto editable, nunca envía solo; Escape conserva el borrador.
  Primer paso: muestra real en macOS y Windows antes de fijar modelo. Gate del spec con micrófono físico.
- [ ] **USO.66 — Preview muestra la página que maneja el agente.** (2026-11-30, sale de USO.65 punto 3) `preview_*`
  (`src/mcp/preview.ts:55`) lanza Chromium headless propio; Preview es un iframe aparte. Primero, prueba de
  viabilidad: Chromium con `--remote-debugging-port`, endpoint guardado junto a la URL del preview, el dashboard se
  conecta por CDP y retransmite `Page.screencastFrame` con entrada del usuario. Si no es viable, Chromium visible.
  Rumbo (Carlos, 2026-12-01, GO): no construir lo que ya existe. Primero evaluar Chrome DevTools MCP (Apache-2.0) y
  Playwright MCP frente a `src/mcp/preview.ts`; si cubren navegar/capturar/CDP, reemplazar el nuestro y lanzarlos por
  demanda. Objetivo ampliado: el agente prueba su cambio en la app y entrega capturas (o video) como evidencia; la
  revisión humana es mirar esa evidencia, no cada paso. Referencias: T3 (preview por MCP), Orca (navegador por
  worktree), práctica 4 de Lauren Tan/Grok Bot (teamday.ai, paráfrasis; post original no leído).

### 5. En vivo con Carlos

- [ ] **NORTE.2 — Una web desde cero, codo a codo.** Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  **Es la prueba final del plan, no lo reemplaza (Carlos 12-22):** antes se cierra todo lo de arriba, en su orden. Se aprueba con esta lista
  (propuesta, falta el sí de Carlos), los nueve en la misma corrida: (1) tras el pedido y las preguntas iniciales, Carlos no interviene;
  (2) abre a la primera desde el dashboard; (3) está todo lo pedido, dividido en puntos antes de empezar y con evidencia; (4) sin fallos de
  consola, imágenes, enlaces ni texto cortado a 390 y 1280 px; (5) alguien distinto del autor recorre menú, botones y animaciones; (6) el
  mensaje final dice qué se comprobó y qué no; (7) un retoque señalado funciona sin romper lo demás; (8) ese retoque se deshace desde
  el dashboard; (9) a Carlos le gusta. Máximo tres rondas de corrección del agente. Si un punto falla: se arregla la causa y se corre de
  cero, sin añadir puntos. El tiempo se anota. Referencia: 34 min y tres intervenciones (`docs/done/evidence/PRUEBA6-resultado.md`).
  Hijos NORTE.2.1–2.15, 2.17 y 2.18 cerrados: [docs/done/bloque-NORTE.md](docs/done/bloque-NORTE.md) (movidos 12-16).
  - [ ] **NORTE.2.16 — Señalar algo y verlo cambiado en menos de 2 minutos.** (Carlos, 12-21: "mucho tiempo para
    cambios pequeños") Tres retoques marcados tardaron 21 min; el código estaba a los 75 s. El orquestador hace los
    retoques él mismo y el agente recibe un navegador que puede usar (sitio propio, scroll a un punto, evaluar). Spec:
    `docs/specs/NORTE.2.16.md`. Cierra con la misma petición medida en vivo.
    Hecho 12-21 (`6748e3ec`): navegador del agente y retoques directos. En vivo (franja de `prueba6b`, rediseño de una
    escena, sin tareas ni pistas): 7 min 21 s frente a 21 min; primera edición a 2 min 13 s; ~1 min perdido por el candado
    de la sesión supervisora. No cumple aún: recortar las ~10 pasadas de captura.
    Retoques pequeños (`b7723bd4`): 37 s y 48 s en total, misma conversación; antes, 7 min por la URL guardada muerta.
    `verify_web`: un cuelgue se corta a los 60 s por inspección, dice el paso y se reintenta solo (causa aún desconocida:
    buscar `recovered:` en los resultados). Abierto: el servidor
    de la página no vuelve solo tras Update (hay que pulsar Start); textos intermedios en inglés a un pedido en español.
    Abierto: dos proyectos con build y el mismo puerto guardado; el agente puede mirar el del otro.
  - [ ] **NORTE.2.19 — Instrucciones: objetivo, hechos y límites; el método lo elige el agente.** (GO de Carlos 12-21;
    después de la página nueva de NORTE.2.18.) Regla: el texto da el objetivo, los hechos y los límites. Lo que nunca debe
    pasar (publicar sin permiso, leer claves) lo impide el código, porque una frase se puede ignorar. Hacer: quitar
    instrucciones de `src/prompts/` por grupos (`chat`, `task`, `tools`, `run`, `gen`; 196 archivos, ~6 500 palabras) y
    repetir los cinco pedidos (`scripts/norte/compare.mjs` + `report.mjs`) tras cada grupo. Si nada empeora en tiempo ni
    calidad, se borran; si empeora, vuelve solo lo que lo causó. Una frase que protege algo no se quita hasta que el código
    lo impida.
    Hecho 12-22: `chat`, `tools` y `shared`; los cinco pedidos ≤ 1,5 × (`docs/done/evidence/NORTE.2.19-poda.md`). Falta `task`,
    `run` y `gen`: los cinco pedidos no los usan; primero, un pedido que delegue, medido antes y después.
  - [ ] **NORTE.2.20 — La comprobación visual baja de 9 a ≤ 5 s.** (Carlos 12-22: "en qué o dónde se pierde ese tiempo") Causa medida: casi
    toda la brecha con Claude Code solo es `preview_screenshot`, que carga la página dos veces en serie y espera quietud exacta
    (`docs/done/evidence/NORTE.2.20-causa.md`). Hecho 12-22: los anchos se cargan a la vez; mediana 5,58 s, máximo 8,13 s; pedido 1 en
    21–23 s (`docs/done/evidence/NORTE.2.20-arreglo.md`). Pedido 4: 40–45 s contra
    29–32 s, sin igualar. La revisión: 5 de 42 capturas corrigieron algo; propuesta en `docs/done/evidence/NORTE.2.20-vale-la-revision.md`.
    Aplicada 12-22: comprobación por código e imagen según riesgo; pedido 3 iguala, pedido 4 en 35–39 s. Pedido 4 repetido: 44 s contra 33 s; la diferencia es la captura, espera decisión de Carlos. Los 5 s no eran meta de Carlos: la meta es igualar a Claude Code solo.

### 6. Después de NORTE.2 (congelados hasta entonces)

Al descongelar, cada uno se revisa contra el norte antes de tomarse (Carlos, 2026-12-04).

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
- [ ] **LRN.1 — OrchestOS aprende de los errores.** (abierto 2026-11-13; GO de Carlos a D1–D6; va después de SES.1 y
  no bloquea el uso real) Diseño: `docs/specs/LRN-1-opinion-fable.md`. Decisiones: D1 alcance por proyecto, global
  solo por promoción manual; D2 tope 1.000 tokens o 15 lecciones; D3 proponer ante firma repetida ≥2, par
  fallo→arreglo o corrección explícita en chat; D4 graduación a `AGENTS.md` manual con diff; D5 60 días sin uso →
  `review`, nunca borrado; D6 primer lote F0+F1 (cimientos sin LLM + chat recibe y propone).
  Hechos: F0 (LRN.1a), F1 (LRN.1b), F3 (LRN.1c), en `docs/done/bloque-LRN.md`. Falta F2 (propuesta automática desde
  tareas), que espera datos de uso de F0.
- [ ] **LRN.3.2 — Un fix de producto manda su lección a `review`.** (2026-12-03) Pedido en LRN.3 y cerrado sin hacerlo
  ni preguntar a Carlos.

### Windows — cuando Carlos tenga la máquina; no bloquea lo demás

- [ ] **USO.91 — La suite tarda 6 min; objetivo: segundos al trabajar y ~1 min completa.** (Carlos, 12-11: "los tests
  se llevan la mayor parte del tiempo, no el producto") Medido 12-11 (`bun test --reporter=junit`, serial): 367
  archivos suman 329 s; 16 archivos son el 60 % (`aud21-task-execution` 34 s, `worktree-contract` 26 s,
  `harness-worktree-resume` 17 s, `aud22-processes` 14 s, `chat-r5-reliability` 13 s…: git real, procesos y
  esperas). `test:coverage` completo: 352 s. Referentes (investigación 12-11, Beck/Fowler/Google/Shopify): el
  ciclo de trabajo en segundos, la suite de commit bajo 10 min, lo lento (git, procesos) separado de lo unitario,
  paralelizar y podar tests redundantes. Bun 1.3.14 trae `--changed`, `--parallel`, `--shard`.
  Hijos USO.91.1–91.4 cerrados: [docs/done/bloque-USO.md](docs/done/bloque-USO.md). Falta medir en Windows.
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
