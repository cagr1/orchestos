> **Histórico.** `NEXT.md` tal como estaba hasta el 2026-12-04, reemplazado por el norte nuevo (`PLAN.md` § "Norte").
> Sus "Trampas" y "Anotado, sin ítem" no son orden vigente: si una trampa se repite, se vuelve check o se quita su
> causa (PROC.1).

# NEXT — Libertad con verificación (USO.70) y Etapa 2

Un solo presente: orden y trampas vivas del lote. Lo cerrado vive en `docs/done/bloque-*.md` y git; las reglas, en
`AGENTS.md`. Versión anterior completa: `docs/done/poda-instrucciones-2026-11-03.md` (histórico).
Arranque: `bun run agent:preflight -- --item <ID> --agent claude`. Lista viva: `bun run next`.

## Rumbo 2026-12-01 — empezar por aquí

Esencia nueva (`AGENTS.md` § "Esencia de OrchestOS", `PLAN.md` § "Libertad con verificación"): el agente trabaja
libre hasta terminar y todo control se puede revertir. Lo que la contradiga en este archivo, `PLAN.md` o el código se
reescribe. Auditoría: `docs/specs/USO.70-mapa.md` (26 filas); GO de Carlos a A+B+C.

Cerrado 2026-12-02: **SEC.2 `d853d903`** (claves fuera de los agentes; Bash de Claude con sandbox y activo en `full`),
**USO.70.3 `138de933`** (`paused` con `Resume`/`Apply`). Antes: USO.70.1 `6450b72d`, USO.70.2 `4ef3a21f`, USO.71
`19ea3c80`. `test:coverage` 3416/0; CI verde. Dashboard de 4242 reiniciado con todo.

Sin prueba en vivo. SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios no tienen sandbox de archivos.
USO.70.3: Codex, OpenCode, motor API; pausas por cupo, contexto, rondas, 3 intentos y error del juez; limpieza a 30 días.

Cerrado 2026-12-02/03, sesión entera con Sonnet (12-02 12:54 → 12-03 11:04): **USO.72 `07e67429`**, **USO.73
`f5861a7a`**, **USO.74 `2a9a64c7`**, **USO.70.5 `31b01212`**, **LRN.3 `03690fef`**. CI verde en `03690fef`; última
`test:coverage` 3437/0. Opus los revisó el 12-03: **no están del todo bien**, ver 1-3. Ninguno se probó con un agente
real; las "capturas revisadas" de `PLAN.md` son del ejecutor, el cerebro no las miró.

Cerrado 2026-12-04 (sesión Opus): **USO.75 `c8c3d734`** (no-store en toda la API; gate 7/7, rojo sin el arreglo),
**USO.76 `02050698`** (Stop no pisa `done`; textos en inglés). `test:coverage` 3449/0. Dashboard de 4242 reiniciado con
todo (12-04 11:37). Decisiones de Carlos: USO.77 (cambiar de CLI en un chat) y USO.78 (roles opcionales, GO) en `PLAN.md`.

Cerrado 2026-12-04 (sesión Opus, tarde): **USO.78 `a4262390`** (roles opcionales; ejecutó Sonnet tras 3 paradas de Sol
por huecos del spec; qa Sol: 7 defectos corregidos; `test:coverage` 3461/0; en vivo con Playwright). Docs Mintlify
`cagr1/docs` `cfc8ee4`. Ideas nuevas en `PLAN.md`: USO.79, USO.80; WIN.6d abierto.
Decisión pendiente de Carlos: la tarjeta Solo/Team no sale en Chat sin proyecto (no hay dónde guardar la elección).

Siguiente, en orden:
1. **USO.78 cerrado (12-04)**; pulido pendiente, chico: el botón dice "Solo claude-opus-5-5" (usar la etiqueta del
   composer, "Opus 5.5"), y "Use Codex" de la tarjeta de tarea repite lo que ofrece "Team" mientras la tarjeta Solo/Team
   está visible (cada dato una vez). Siguiente: repetir la prueba La Cosecha en `la-cosecha-orchestos` con proyecto limpio.
2. Fallos de la prueba fuera de USO.78, como ítems nuevos: a (sesión de proyecto borrado al abrir Dev), b (Enter no
   envía), c (`.orchestos/agent-home/` entra al repo del usuario), i-k (el Revisor aprueba sin mirar la web; nadie toma
   capturas), l (código minificado sin detección). i-k es el hallazgo más grave: verificación que no verifica.
   Flujo `chat-stop`: si el modelo real responde en bloque de código, la espera de `div.prose` (`chat-stop.mjs:243`)
   agota el tiempo; arreglar el flujo, no la app.
**Prueba La Cosecha (12-04, terminada):** proyecto `~/Projects/projects/la-cosecha-orchestos` (solo prompt original de Carlos +
   imágenes del demo, sin su código; prompt en `/tmp/cosecha-run/prompt.txt`, sacado del chat `85b8440f`). Fallos vistos:
   (a) en un navegador nuevo, Dev abre la sesión `85b8440f` de Demo Agro (proyecto borrado): `GET …/messages` 410; (b) Enter en
   el composer no envía (ni "hola"), el botón sí; ¿relación con (a)? sin diagnosticar; (c) proyecto sin git: aviso "Initialize
   git" (USO.59); el orquestador lo inicializó solo y su commit metió `.orchestos/agent-home/claude/` al repo del usuario;
   (d) proyecto nuevo sin roles: el chat responde (modelo del composer) pero la tarea no se crea ("no model assigned…
   Model routing"); no hay config global ni herencia; (e) config de roles sin commit → tarea creada pero `pending`
   "uncommitted changes"; (f) el orquestador no puede lanzar ni relanzar una tarea desde el chat: pide pulsar Run;
   (g) la tarjeta queda con "Uncommitted changes" viejo y solo ofrece "Commit & Run", que da 400 "Not an uncommitted
   file" con el árbol limpio: sin botón Run, el usuario queda sin salida (se lanzó por `POST /api/tasks/:id/run`);
   (h) el prompt largo cayó en la sesión "hola" activa. Sesión "hola" (`c0ce3de0`), tarea `chat-d6d5e6a4`.
   Resultado (12-04): `done` en 2 intentos, 8 min, ~$0,39. Intento 1 `failed`: faltaban outputs declarados
   (`src/pages/*.tsx`); el 2 los creó como reexportaciones de 2 líneas y metió todo en `App.tsx` (15 KB) y `index.css`
   (14 KB) escritos en pocas líneas, como minificado. Build y 3 tests de vitest pasan. Capturas (`/tmp/cosecha-run/*.png`):
   (i) NINGUNA imagen carga (sirve `/imagenes/…` sin `public/`); el Revisor lo vio ("podrían no cargar") y dio `pass`;
   (j) en 390 px el texto circular y la leyenda chocan con el círculo (el prompt lo prohíbe); (k) nadie tomó capturas
   aunque el prompt lo exige: ni Ejecutor ni Revisor miran la web; (l) código minificado sin que nada lo detecte.
   Lejos del demo de Carlos: estructura, catálogo, pedido y WhatsApp sí; fotos, 3D visible, carrusel y pulido no.
3. Probar con agente real USO.72/73/74 (INS-2026-037: lo cerrado se prueba antes de abrir funciones; es orden, no bloqueo).
4. **LRN.3.2** — parte de LRN.3 no hecha. Luego **USO.77** (cambiar de CLI en un chat). 5. Resto de `docs/specs/USO.70-mapa.md` (6 de 26 filas leídas).
6. **USO.70.4**. 7. **USO.69** (gates de revisión también opt-in; GO a avatar + `owner/repo`). 8. **USO.66** (Chrome
   DevTools/Playwright MCP antes que lo propio). 9. **USO.74.2** (spec con evidencia de T3 y GO). Después: Etapa 2,
   Electron, Rust. **USO.59/USO.60**: los prueba Carlos a mano; Demo Agro ya no existe, hace falta otro proyecto.

Preguntar a Carlos: ¿quitó él `erp-piloto` (12-03 10:36)? Su carpeta existía al revisarla. El 12-02 se usó
`pkill -f "codex exec"` dos veces: pudo cortar otro Codex suyo. La lección `5d053a98` de Demo Agro se pasó a `retired`
por el store tras rechazarlo la API (410); reversible con `setInstinctStatus`.

Trampas (2026-12-03): matar por PID, nunca `pkill -f`; leer el código antes del spec (4 specs pararon a Sol por datos
falsos); delegar con `run_in_background` y la salida completa en archivo; no hacer `git add -N` de la spec antes de
`item:close`; tras editar `PLAN.md` a mano, `bun run plan:reconcile`; un `grep` al final oculta el exit code de los tests.

Dashboard de 4242: log en `/tmp/orchestos-dashboard.log`.

Docs de Mintlify (12-04): reconciliados con `63c6f60` y subidos a `cagr1/docs` (`cfc8ee4`). Hallazgo: el loader
no conserva `requireSpec` del YAML (`src/config/load.ts`), así que el gate de spec no se activa por config.
El quickstart describe pasos que USO.78 quitará.

Trampas (2026-12-04, tarde): si el CLI `claude` global pierde su binario nativo, el `grep` del shell de Claude Code
también falla (es una función que lo llama): usar `/usr/bin/grep` y reinstalar con `npm install -g
@anthropic-ai/claude-code@<versión>`; `check-ui-text` solo lee líneas que **empiezan** con "Texto visible:" (una por
grupo); `--live` de `item:close` debe nombrar Playwright o navegador; el hook brain-no-code niega un Bash que contenga
la cadena `src/cli.ts` aunque solo lo ejecute.

Trampas (2026-12-04): el hook brain-no-code niega al cerebro tocar `src/` aun en una copia de `/tmp` (la contraprueba
la hace el ejecutor; el sandbox de Codex a veces no abre el navegador: `listen EPERM`, el gate lo corre el cerebro);
`item:close` falla si el diff mueve una línea con texto visible (declararla); scripts de Playwright fuera del repo
importan `node_modules/playwright/index.mjs` por ruta absoluta; en un navegador nuevo usar el botón de enviar, no Enter.

Trampas de la sesión SEC.2/USO.70.3: `--restricted` quita Bash si `--tools` no lo nombra; Claude bloquea `sleep` suelto
(en gates, un script); `external.timeoutMs` mínimo 60000; la primera ejecución de un script nuevo tarda hasta 1,5 s en
macOS. `item:close` que falla deja el ítem `[x]` y borra el spec: reabrirlo antes de delegar o repetir. Exige `--spec`,
"navegador" en la línea del gate y `Texto visible:` por etiqueta nueva. Al ejecutor, decirle que el árbol sucio es del lote.

Trampas nuevas (2026-12-02): `codex exec` en segundo plano necesita `< /dev/null` y el prompt antes de `-i`; zsh no
parte variables (usar arreglos); un `.svg` versionado sin `<title>` rompe lint-budget; tocar `src/config/` exige gate
en vivo; no commitear `PLAN.md` mientras un ejecutor tiene `tsc` en rojo; `item:close` pide `--live` y `--evidence` juntos.

## Sesión 2026-12-01 (cerrada)

Cerrado/subido 2026-11-30/12-01 (ver `PLAN.md`): **USO.64.2 `7e1305c2`** (CI rojo: `type="button"` en Storage);
**USO.65 `96c2ab58`** (indicador "1 server · :puerto" con Open/Logs/Stop en la barra de Dev, `+` con
Terminal/Browser); **USO.61.2 `bf7ca410`** (checks por defecto = `build`/`test` de `package.json` con el gestor del
lockfile, `CI=1`); **USO.68 `1ac2798b`** (Ctrl+C en terminales de Dev: zsh directo en la PTY quedaba sin terminal de
control; ahora `/bin/sh -c 'exec "$0" "$@"'` delante); **USO.61.3 `56a36def`** (conflicto al mergear vuelve al
agente con marcadores; merge limpio se commitea y sigue); **USO.61** padre `5ab93dbd`. Gate real: la tarea
`chat-2a2daa02` de Demo Agro terminó `done`, `main` compila y pasa sus tests. Dashboard de Carlos en 4242 reiniciado
con todo esto.

No probado y abierto si aparece: USO.63 `Restart`, Windows (pwsh/cmd; USO.68 no aplica allí), chat por API, Codex
como agente del chat; USO.64 `Delete` sobre el disco real. USO.61.3: si un archivo en conflicto no está entre los
outputs de la tarea, el commit del merge fallaría (no visto en vivo). Límites de USO.61-B: opencode, generic-cli y
Codex app-server con aprobaciones abren sesión nueva sobre el worktree conservado.

Pendiente de Carlos: pruebas a mano del 2026-11-23 (Copy largo, selección en Dev, effort = Model routing); decidir
cuándo reanudar la mutación (desbloquea MUT.1). MUT.1, LRN.1 F2, LRN.2 y WIN.* siguen como el 2026-11-29.

Trampas nuevas (2026-12-01): `git stash -q push -- <ruta>` falla en este git ("subcommand wasn't specified") y el
`git stash pop` siguiente aplica el stash viejo de UI.12.2b (5 archivos `DU`) → usar `git stash push -q -- <ruta>` o
no usar stash; si pasa, `git rm -f` de esos 5 (están borrados en HEAD). Un padre sin spec propio se cierra con línea
propia `  Sin delegación: <motivo>`. Las capturas `.png` no van como `--evidence` (solo `.json`). `mkdtemp` en macOS da
`/var/…` (symlink) y Storage lo rechaza: usar `realpathSync` en fixtures. El hook brain-no-code niega `replace_all` y
Bash con rutas de código aun dentro de heredocs a `/tmp` → Write a `/tmp`.

Trampas nuevas (2026-11-30): pre-commit de cambios grandes tropieza en serie con `security:secrets` (variable `token = …` cuenta como credencial, también en PLAN.md), `boundary-budget` (`JSON.parse`/`req.json()` sin `src/boundary`), Biome format y `ui:text-gate` → correrlos antes del commit; un ítem `[x]` no admite delegar su arreglo (preflight) → abrir `<ID>.1`. El candado no se suelta solo si el árbol tiene cambios ajenos sin commitear: liberar con `writer-lock.js release` tras verificar que el dueño está inactivo. el scope del pre-commit (`.orchestos/active-item.json`) usa globs, no prefijos, y un
ejecutor puede redeclararlo más estrecho → ampliarlo editando el JSON (el hook brain-no-code bloquea un `--scope` con
glob de código en el argumento). Cerrar ítem delegado a mano exige `· Spec: docs/specs/<ID>.md` en "Ejecutado por:".
Cambio de dashboard: `[x]` + "Gate en vivo:" con evidencia `.json` staged + "Texto visible:" para texto nuevo. Un
ejecutor Codex se colgó 30 min sin output: si un delegate pasa ~20 min sin tocar archivos, matarlo y revisar el diff.
Trampas previas: el pre-commit corre también `tsc -p src/dashboard/app/tsconfig.json`; `item:close` exige `--live` y
`--evidence` (`.json`; "Gate en vivo" debe decir navegador/browser/Playwright); `delegate qa` exige archivo de spec; el
spec delegado necesita ítem abierto en PLAN; hook brain-no-code: el cerebro no usa Bash/Write en `src/`, `scripts/`,
`tests/`. Intermitente sin causa: `SQLITE_IOERR_VNODE` (`run-steps.ts:40`).

## Pausa 2026-11-23 (histórico — superado por el rumbo del 2026-12-01)

Carlos pospone OrchestOS para atender Agro (cliente); no lo abandona y quiere terminarlo. Motivo para seguir: bajo
uso de RAM frente a Orca. Pregunta de Carlos: ¿el desgaste viene de *obligar* a los
agentes por código (chat `--restricted` solo a la carpeta del proyecto, juez QA con criterios que rechazan "no
verificado", reintentos que quedan `pending` sin aviso claro) cuando Orca/T3 son capas delgadas sobre el CLI?
Decisión de Carlos (mismo día): los controles SE QUEDAN, son el producto (equipo de agentes por tarea, memoria,
contexto, QA con evidencia: lo que un usuario de Orca sufre sin ellos). Lo que falla es la calibración: fueron
excesivos. Criterio para la recta final: un control guía y verifica, no bloquea sin salida. Revisar cada uno con esa
regla: frontera de lectura → carpetas del usuario autorizables (solo lectura); QA → "no verificado" honesto no es
fallo, rechaza solo lo que la evidencia contradice; reintento → visible y con botón. (Antes, ese mismo día, se
propuso capa delgada por defecto; Carlos la descartó.) Hallazgos del 2026-11-23 que lo
motivan: el chat de Agro no pudo leer `~/Projects/MemoriesMD` (`external.ts:483-517`); la tarea `chat-88da5540`
la rechazó QA por un dato marcado "no verificado" y quedó `pending` (retry 1/3) sin reintentarse. USO.48 cerrado
(`29f4cda8`, effort manual por sesión).

## Sesión 2026-11-23 (histórico)

Cerrado/subido hoy (uso real): USO.38 `1c46a9c4` (Ctrl+C), USO.39 `58d7682a`+`cb5620de` (prompt del chat), USO.40
`ed43b6ba` + USO.42 `5332e685` (selector de agentes), USO.43 `25fd127e` (el servidor reconstruye el bundle viejo),
USO.47 `3fd873c9` (create_task: error real, oferta git, list_tasks/get_task_status), USO.44–46 `de30231f`+`6c5b332d`
(effort de Model routing en Dev, Copy completo, texto seleccionable).

Pendiente de Carlos (prueba a mano, dashboard reiniciado): Copy largo, selección en Dev, effort = Model routing;
en Agro: error sin roles → oferta "Initialize git" → la tarea arranca tras init.

Siguiente: 3 comentarios/fixture aún dicen USO.44 en vez de USO.47 (`src/config/load.ts:216`,
`scripts/ui-gate/flows/chat-task-roles.mjs:89,263`) → con el próximo cambio. USO.41 (2 ui:gates rojos previos) sigue
abierto. 5 tests caen por timeout solo en `test:coverage` en paralelo (aud22-processes, run-revert, cli-updates,
plan-worktree-home; solos 34/0).

Trampas nuevas: el servidor sirve `src/dashboard/app/dist` (ya se autoreconstruye desde USO.43); tras `git pull`
reiniciar el dashboard. Pruebas en vivo/visuales las hace Carlos, no el agente (cupo de Opus). Dos ramas en paralelo
chocan en `PLAN.md` y `.orchestos/feature-status.json` y pueden repetir IDs USO: reservar el ID antes de abrir otra.

## Sesión 2026-11-21 (histórico)

Cerrado/subido hoy: USO.27 `0886e352`, USO.29 `7d9bd087`, CLI.1 `dde94d7d`, **USO.30 `f8d75e7f`** (panel de uso con
tokens del tema; carbon neutro), **USO.31 `a99a71bc`** (logo del proveedor por modelo), **USO.32 `bfa7ca13`** y
**USO.33 `c0dd0245`** (tabla Models solo con modelos reales vía `modelIdOf`; mapa día×hora `max-w-[480px]` centrado).
Borrados de la DB (pedido de Carlos): los 2 runs `gpt-reserve` del 2026-11-13 (chat_turns quedan con `run_id` NULL;
copia previa en `/tmp/db-before-gpt-reserve-delete.sqlite`).

Siguiente, en orden:
1. ~~**USO.28**~~ cerrado `7e8204e8`. Era: el composer pide `/context?model=<modelo del selector>`; si difiere del
   modelo del run, `handleApiChatSessionContext` (`src/dashboard/handlers/chat-sessions.ts`) estima la ventana con
   `contextWindowFor` = catálogo (1 050 000 para gpt-6*), pero Codex mide 475 000 (gpt-6.1-sol) y 258 400 (luna).
   Propuesta pendiente de GO de Carlos: (a) antes del catálogo usar la última ventana medida en `runs` para ese
   provider+modelo; (b) `shell-look.mjs:1072` debe comparar contra la misma petición del composer (con `model`).
2. ~~Yearly activity~~ + Tokens per day con una escala + tooltip propio por gráfico: USO.34.
3. ~~Codex `visibility: "hide"` en el selector~~: ya filtrado en `chat-cli-models.ts:80` desde `8e11385d` (USO.3,
   2026-11-13); los runs `gpt-reserve` son de ese mismo día. Nada que hacer.
4. ~~**MUT.2**~~ aparcado 2026-11-23 (Carlos): la corrida manual 45082749243 con el scope dio 5 rojos; scope revertido.
   Retomar al reanudar la mutación: [docs/done/aparcados-2026-11-23.md](docs/done/aparcados-2026-11-23.md).

Trampas vivas: el hook del repo niega al cerebro editar código en `src/` (lib, executors…) también por Bash → spec +
`delegate`; `delegate` necesita el ítem abierto en PLAN.md o el preflight para al ejecutor; no editar
`~/.agent-method/bin/delegate` con un delegate corriendo (bash lee el script mientras corre); cada edición de PLAN.md
tras cerrar exige reabrir→reconcile→cerrar→reconcile (si reconcile dice "Could not prove a closing commit SHA",
es eso); `boundary-budget` cuenta cada `.json()` → validar con `src/boundary`; texto JSX nuevo → `Texto visible:`;
evidencia JSON escrita a mano → `biome format --write` antes del commit. Codex viejo (0.155) rechaza modelos nuevos:
si un delegate falla con exit 4, actualizar Codex. Nuevas (USO.30–33): `check-css-budget` cuenta líneas de
`index.css` (no puede crecer) → variantes por tema en el className (`in-data-[theme=carbon]:…`); GOV.4 bloquea el
tercer Edit del cerebro tras una delegación → spec + `delegate mecanico`; "Sin delegación:" va en su propia línea del
ítem o el plan gate lo rechaza; `data-theme` está en `<html>` y en un DIV interno (al simular temas, cambiar ambos).

Pendiente de Carlos: pasar `roster.conf` (criterio/qa/analizar) de gpt-6.1-sol a gpt-6.2-sol (no decidido).

La demo de e-commerce agropecuario (AgroTienda) y la prueba oficial las hace Carlos en macOS por el hardware.
Este pase de Windows se dedica a las correcciones y sus pruebas focalizadas. WIN.1 queda como prueba de humo
propia pendiente. Promocionar OrchestOS solo tras ~1 semana de uso sin USO graves en flujos básicos,
nocturnas verdes y "Windows experimental" declarado.

Windows, 2026-11-18: cerrados WIN.18, WIN.19 y WIN.21. WIN.6 ya usa la ruta detectada para Codex y el
catálogo, y WIN.20 tiene corregidos los fixtures reproducidos. Pendientes en Windows: los shims de Claude
y OpenCode (WIN.6), el fallo de `context --force` que solo se observó en la cobertura global (WIN.20),
los scripts de desarrollo (WIN.7) y la prueba de humo propia (WIN.1). [Evidencia](docs/done/evidence/WIN.18-21-local.md).

Orden:
1. **Demo AgroTienda en macOS** (Carlos, 2026-11-18: mejor hardware): es el uso real de la Etapa 2; cada fallo se
   abre como ítem USO con su evidencia y va primero. **Windows aparte**, en sesiones de corrección en esa máquina:
   continuar los ítems WIN abiertos. WIN.1 queda para una sesión posterior.
2. **MUT.2 aparcado** (2026-11-23) con la mutación en pausa (CI.85); al reanudarla, primero un shard por
   `workflow_dispatch` según [docs/done/aparcados-2026-11-23.md](docs/done/aparcados-2026-11-23.md).
3. **ui-gates nocturnos (solo Mac)**: la del 19-11 también inválida (batería y tapa cerrada: `caffeinate -i -s`
   no basta). El Mac debe quedar enchufado y con la tapa abierta. Leer `~/.orchestos/nightly/ui-gates-latest.json`.
4. **CMD.3 en Windows** (etapa 3): `/cut` con Claude y Codex sobre un repo de prueba con remoto.
5. **Pendientes chicos**: Codex `/review` solo si Carlos lo pide.
6. **Electron, etapa 4**: iniciar el empaquetado cuando Carlos confirme que OrchestOS ya funciona en el navegador
   (decisión del 2026-11-18). Al abrir la etapa, medir tamaño del paquete y RAM del prototipo (`IDEAS.md` #41).
7. Lo de abajo, en su orden. LRN.1 F2 espera datos de uso; LRN.2 va después de F2.

Trampas nuevas: los ui-gates buscan procesos por nombre en todo el Mac; con un dashboard abierto en paralelo hay
que filtrar por `ctx.dashboardPid()` (USO.24). `PLAN.md` se escribe y luego `bun run plan:reconcile`, o el pre-commit
lo rechaza. `delegate` en modo write exige un ítem ABIERTO en `PLAN.md`. Cerrar un ítem: "Could not prove a
closing commit SHA" → reabrir, reconciliar, cerrar, reconciliar, commitear. El gate de UI exige `[x]` y la línea
"Gate en vivo:" (con "navegador"/"browser" y el archivo de evidencia) en el MISMO commit que el código, y
"Texto visible:" como línea AÑADIDA en ese commit (no vale la de un commit previo). Un spec commiteado se borra en el
commit de cierre; uno nunca commiteado se borra del disco y el ítem lleva "Sin delegación: <motivo>". Si Codex se
queda sin cupo, la revisión espera; excepción del 2026-11-17 (solo esa vez, pedida por Carlos): subagente Sonnet.
El hook "cerebro no escribe código" bloquea Bash que mencione `src/`, no la herramienta Edit. `leer/analizar`
devuelven el transcript entero (la respuesta va tras la última línea `codex`).

## Orden

Rumbo de Carlos, actualizado el 2026-11-18 (`PLAN.md` § Rumbo): uso normal → uso real en navegador → Windows → Electron. Antes: lote de
auditoría AUD.1–AUD.28 en el orden de la segunda auditoría; lo cerrado está en `docs/done/bloque-AUD.md`.

1. **Etapa 1 — cerrada 2026-11-13** y **Etapa 2 — uso real (ahora)**: el relato ítem a ítem (USO.1–USO.26, LRN.1a/b,
   ACT.1, SES.1…) y las trampas que dejó está en `docs/done/next-etapas-1-2-2026-11-19.md` (histórico). Lo que Carlos
   reporte se abre como ítem USO con su evidencia y va primero; push con `--no-verify` en esta etapa.
2. **Etapa 3 — Windows**: WIN.1, fase 1 = prueba de humo. Nada se arregla antes de verla fallar.
3. **Etapa 4 — Electron** (`IDEAS.md` #41). Se gradúa al plan cuando Carlos confirme que la versión web funciona.
4. **Aparcados, no se toman** (`docs/done/aparcados-2026-11-12.md`): CI.19, CI.54, CI.55, CI.57, CI.69, CI.76, CI.81,
   AUD.8, AUD.9, AUD.10, AUD.27, AUD.28. Si uno de esos gates falla, se lee su JSON el mismo día (CI.62 borra el
   `runDir` a las 24 h) y se reabre solo si es producto roto.
5. **Nocturnas en pausa durante la etapa 2 — decidido por Carlos el 2026-11-22 (CI.85)**: sin ui-gates nocturnos
   (LaunchAgent descargado, plist intacto) ni cron de mutación; la regla de resolver cada rojo nocturno antes del
   siguiente ítem queda suspendida (`AGENTS.md` § "Gates y tests"). Motivo: medido el 2026-11-10, desde el 2026-11-08
   solo 2 de ~30 commits fueron de producto. Reanudar: `paused: false` en `scripts/nightly-pause.json`, restaurar el
   `schedule` de `.github/workflows/mutation-nightly.yml` y `bun run nightly:install`. Decisiones pendientes: tamaño por reanudabilidad de ODD; qué ideas de `IDEAS.md` entran al cierre.
   - **Aprendizaje de errores (propuesto 2026-11-13, espera GO, va después de SES.1)**: hoy los instincts solo entran a
     tareas (`run/middlewares/instinct-apply.ts`), no al chat; nada se propone solo (`runs analyze` manual, rol
     auxiliary en `analyze/patterns.ts:144`). Diseño propuesto según investigación (Copilot memory, ACE, ExpeL): fallo →
     auxiliar propone lección atómica con cita → Carlos aprueba en la vista Instincts → inyección por relevancia con
     tope de tokens (chat y tareas) → caduca sin uso o si la cita ya no existe; exporta a `AGENTS.md` para todos los CLI.
     Opinión de Fable 5.2: `docs/specs/LRN-1-opinion-fable.md` (fases F0–F3, decisiones D1–D6 con recomendación).
7. Lo que dejó el lote AUD y sigue vivo:
   - El dashboard abre en cualquier URL local: el servidor inyecta el token en el HTML (USO.2). Los scripts que
     llamen a `/api` mandan `x-orchestos-token` (archivo `~/.orchestos/dashboard-token` o
     `ORCHESTOS_DASHBOARD_TOKEN`).
   - Todo spawn nuevo de un CLI de agente pasa por `spawnTree` (`src/run/process-tree.ts`). Parseo nuevo de datos
     externos → `src/boundary`, o el commit no entra. Rangos de config en `src/boundary/config-limits.ts`.
   - Sin gate en vivo: las carreras de cambio de proyecto de `App.tsx` (AUD.19). Residual aceptado: opción corta
     pegada a un symlink preexistente (`-fleak.txt`) en la regla readOnly de Codex (AUD.13).
   - Un ítem cerrado junto con otro necesita su propia línea `Ejecutado por: … · Spec: docs/specs/<ID>.md`. Los
     ui-gates del ejecutor suelen fallar por el localizador, no por el producto: mirar la captura antes de culpar al
     código. No relanzar los auditores: su salida literal está en los anexos de los informes.
   - Sin leer en la auditoría: `components/ui/*` por dentro, `scripts/ui-gate`, `tests/`.
8. Ui-gates nocturnos: la del 2026-11-11 (`089302a`) tampoco vale: durmió en batería hasta las 08:16 pese a
   `caffeinate` (36 eventos, `sleeps` del JSON) — sin enchufe y tapa abierta no hay corrida válida. Despierto:
   `chat-timeout` = AUD.9; `opencode-terminal` falló 2/2 al despertar y pasó 13/13 repetido (flaky, sin ítem);
   `chat-retry-report` pasó 27/27 dos veces en el día. La corrida del 2026-11-10 (`a3c6648`) no vale, el Mac durmió en batería toda la noche (CI.82:
   ahora `caffeinate` y el guard marca "corrida inválida"). Repetidos despierto: 2 eran del sueño, 3 eran deriva del
   gate (CI.83) y uno destapó un desborde real de la terminal al 125 % (CI.84). Sin repetir todavía: `auto-flow`,
   `chat-*` (attachments, context, followup-task, permissions, readonly-shell, retry-report) y los 3 flaky;
   `chat-timeout` es AUD.9. Para que la corrida cuente: Mac enchufado y con la tapa abierta. Al arrancar, leer el
   aviso del startup-guard y resolver lo rojo antes del siguiente ítem.
9. Biome: ~276 avisos, con tope por regla (`scripts/lint-budget.json`, CI.80): solo bajan (en ACT.1: `any` 135,
   `noArrayIndexKey` 14). Los de producto (`any`, `!` 90) cambian código real; bajarlos lo decide Carlos.
10. Cabos sueltos de la sesión SK.1/SK.2 (2026-11-06/07):
   - PR #4 (README sync, conteo de tests) abierto: espera merge de Carlos.
   - Set curado en `~/.orchestos/skills/` sin fases: `tdd`, `karpathy-guidelines`, `verification-before-completion`,
     `impeccable` no aplican solas hasta marcar sus chips "Applies in" (SK.2). Propuesta: Build+Fix para las tres
     primeras; `impeccable` sin fase (solo tareas de UI) hasta que haya triggers. Decide Carlos.
   - El import de `SKILL.md` no trae auxiliares: `impeccable` remite a 33 `reference/*.md`, `security-audit` a 4,
     `tdd` a 2. Anotado, sin ítem.
11. "navegador propio" sin anotar en `IDEAS.md` hasta que Carlos diga qué espera de él.

**Trampas de cierre** (2026-11-12): `delegate qa` exige un archivo de spec (en `/tmp` vale), no texto suelto; el
plan-gate pide la línea `Ejecutado por: … · Spec: docs/specs/<ID>.md` o `Sin delegación: <motivo>` en cada `[x]`;
el hook deja al cerebro editar código solo de a ≤20 líneas por `Edit` (ni `sed`/heredoc sobre `src/` ni
`scripts/`); `mecanico` puede reescribir el spec que recibe, así que no sirve como registro. Delegar un addendum
con el spec entero hace que el ejecutor rehaga o se pierda: un ajuste chico va en su propio spec
(`docs/specs/<ID>-fix.md`), y si el árbol trae el diff sin commitear del mismo ítem, el spec debe decir que es suyo
(si no, el ejecutor se niega por "cambios ajenos"). Los CLI de chat falsos de los ui-gates siguen el patrón de
`scripts/ui-gate/flows/lessons.mjs` y `dev-session-tabs.mjs` (binario en un temporal + preload sobre
`systemCliDiscoveryProbe`/`systemCliHealthProbe` + `restartDashboard`); `chat-followup-task.mjs` usa un CLI
real. Los fallos `EADDRINUSE`/`EPERM` del ejecutor en `test:coverage` son de su sandbox: se re-corre fuera.

**Ojo**: tras cambios de UI, `bun run build:app`; el dashboard lee `dist/` del disco, así que un build roto deja en
blanco también el dashboard de Carlos (:4242) — probar la carga antes de seguir.

Cerrado del 2026-11-07 al 09 (detalle en `docs/done/bloque-*.md` y git): bloque ADE completo (ADE.1–11), CI.66–80
salvo CI.69/CI.76, SK.3, UI.70, LIMP.4, auditoría de `IDEAS.md` (`73247216`) y limpieza de `PLAN.md` (rumbo viejo en
`docs/done/plan-historico-2026-11-09.md`).

## Trampas vivas (las que no están en `AGENTS.md`)

- `plan:reconcile` marca el ítem `[x]` en la DB con SHA provisional; si después cambias su texto y reconcilias
  otra vez falla ("Could not prove a closing commit SHA"): pasar el ítem a `[ ]`, reconciliar, volver a `[x]`,
  reconciliar. El cierre exige además la línea `Ejecutado por:` en el ítem.
- `agent:live-gate`: la ruta de evidencia en backticks va en la MISMA línea que `Gate en vivo:` (con
  navegador/browser/Playwright en ella), y el archivo staged en el mismo commit.
- PLAN.md se renderiza desde la DB: tras editarlo a mano, `bun run plan:reconcile` antes del commit (si no, el
  pre-commit falla en `plan-render --check`). Al cerrar con spec nunca commiteado, el commit imprime
  `pathspec 'docs/specs/<ID>.md' did not match`: es inofensivo, el commit entra.
- Tocar `src/router/model-catalog.ts` (y demás de `.claude/protected-rules.json`) exige entrada nueva en `LEDGER.md`
  en el mismo commit.
- El hook del cerebro permite `Edit` de ≤20 líneas en `src/`; Bash/heredoc y `Write` sobre `src/` se bloquean.
- `delegate` le prohíbe al ejecutor editar `PLAN.md`/`NEXT.md`: un ítem que solo mueve texto del plan lo hace el
  cerebro (DOC.5).
- `delegate <rol>` exige ruta a un archivo de spec; `leer` e `investigar` aceptan la pregunta directa.
- No marcar `[x]` antes de que el ejecutor termine: su preflight exige el ítem abierto.
- Codex en silencio: mirar sus logs (`logs_2.sqlite`, rollout en `<proyecto>/.orchestos/agent-home/codex/sessions/`)
  antes de culpar al producto. Gates que dependen de Codex necesitan cupo; sin él, no cuentan como validación.
- Codex corre con el `CODEX_HOME` de Orca (`~/Library/Application Support/orca/codex-accounts/*/home`).
- El flujo `opencode-terminal` no va en el pre-push (necesita el binario `opencode`; CI no lo tiene).
- Hub que importa todos los motores (`task-engines.ts`) agranda cada shard de mutación: medir
  `scripts/mutation-test-shard.ts` por shard al sumarlo.
- `method/bin/delegate.test.sh` "sin temporales" falla si corre otro `delegate` (mira `/tmp` global). La contraprueba
  de un test de `~/.agent-method` copia a `<tmp>/method/hooks/` y corre desde `<tmp>`.
- Spec o doc con comandos de escritura dentro de un heredoc de Bash dispara `brain-no-code`: usar Write/Edit.
- `.gitignore:55` ignora `.github/workflows/`: un workflow nuevo se suma con `git add -f`.
- La línea `Ejecutado por: … · Spec: docs/specs/<ID>.md` debe terminar en `.md` (sin "(borrado)"): si no, el
  plan-gate falla con "Procedencia <ID>: commit must delete…".
- Push desde un worktree solo después de CI.67 (`85f09c44`); antes, la suite commiteaba fixtures en la rama.
- Un ítem `[x]` ya reconciliado no se puede reescribir antes de su commit ("Could not prove a closing commit SHA"):
  pasarlo a `[ ]`, `plan:reconcile`, volver a `[x]`, `plan:reconcile`.
- Texto visible nuevo en TSX exige una línea `Texto visible: "<texto>" (por qué no basta un ícono)` en el ítem.
- Sonda de carga tras cada `build:app` de UI: `node --input-type=module - http://localhost:4242/ < probe.mjs`
  (Playwright, imprime `pageerror`; el script vivió en `/tmp/ade-ref/probe.mjs`). Un `tags.X` inexistente de
  `@lezer/highlight` pasa `tsc` (índice abierto) y deja la app en blanco.
- `ui:text-gate` también exige declarar textos que solo cambiaron de línea ("Loading…" en ADE.1).
- Evidencia: `docs/done/evidence/**/*.png` está en `.gitignore`; el plan-gate exige citar un `.json` del ítem.
- Cerrar la pestaña en Orca no mata la sesión de Claude: el proceso sigue vivo bajo `Orca Helper` (uno llevaba 8
  días) y retiene el candado de escritura. Salir con `/exit` antes de cerrar la pestaña; huérfanos:
  `ps -axo pid,etime,command | grep '[c]laude'`.
- Dos ítems con un solo spec nunca commiteado: el plan-gate solo acepta un spec compartido que estuvo en la historia;
  el segundo ítem declara `Spec: docs/specs/<su ID>.md` (inexistente) y nombra el compartido en el texto.
- `git commit -- $VAR` en zsh no separa palabras: usar `xargs` o `${=VAR}`.
- Apagar el dashboard (:4242) mientras Carlos lo usa le deja la pestaña abierta sin datos: hilos vacíos y el
  modelo guardado crudo en el composer (`gpt-reserve`). Si lo está usando, se deja arriba y se avisa.
- `git commit --only -- <ruta>` y `--amend` no pasan `agent:live-gate` (mira lo staged, no el commit): para sumar un
  arreglo a un commit sin subir, `git reset --soft HEAD~1` y recommitear por rutas.
- `ui:text-gate` cuenta `title`/`aria-label` como texto visible; un `aria-label` en `<span>` exige `role="img"`
  (lint `useAriaPropsSupportedByRole`, solo lo ve el pre-push si no se corre `bun run lint`).
- `qa-negative` depende de que Claude escriba a propósito una salida incorrecta: falló 1 vez en el pre-push
  (2026-11-07) y pasó 26/26 aislado.

## Anotado, sin ítem (abrir ítem solo si Carlos lo pide; los intermitentes, también si se repiten)

- Visto en la prueba en vivo de AUD.3 (2026-11-10): `requireSpec` existe en `OrcheConfig` (`schema.ts:98`) y el
  harness lo consulta (`harness.ts:170`), pero `mergeWithDefaults` (`config/load.ts`) no lo copia del yaml: declararlo
  en `orchestos.config.yaml` no tiene efecto. Misma clase que el `sandbox` de AUD.2. Revisar qué otros campos del tipo
  se pierden igual antes de abrir ítem.
- AUD.2, hallazgo P2 de `qa` sin corregir: un derivado sin trackear dentro de un directorio nuevo (`?? build/`) no se
  reconoce y bloquea el sandbox con `DirtyTreeError`. Falla hacia el lado seguro y ya pasaba antes. Arreglo probable:
  `--untracked-files=all` en `sandbox-policy.ts`, pero cambia la lista de "sucios" que ve la UI; decidirlo antes.
- **Repetido 2026-11-10** (2.ª vez; toca abrir ítem al terminar el lote AUD): el timeout de `session-status.test.ts`
  de abajo, en `test:coverage` con el diff de AUD.2; la corrida siguiente, 0 fallos.

- Visto 2026-11-06: `session-status.test.ts` ("lee cada transcript como máximo una vez") timeout de 5 s en
  `test:coverage` bajo carga; aislado 3/3. El repo no registra `writer-lock release` en SessionEnd (lo hace el hook
  global; sin él el candado vence a los 45 min). Menú del clip en Dev tapa el título del estado vacío (aceptado).

- Visto 2026-11-05: `chat-retry-report` falló 2 veces por el timeout de 30 s esperando el primer turno de Codex
  (`waitForResponse` sin timeout propio); en esa captura el mismo párrafo de Codex salió dos veces (posible stream
  duplicado, sin verificar). Acabados: el menú del clip tapa el borde del composer; "Interrupted" sale dos veces en la
  tarjeta; `pending` con reintento muestra el resumen, no el diagnóstico.
- Sin evidencia de cierre: el revisor elige su ventana cortando en el primer tramo que no cabe; TRUST.7.1 sin gate
  vivo del caso de residuos; `elapsed_ms` no cuenta el cuelgue de Codex y `effort` del rol quizá no llega a
  `cli_effort`; reemplazar el prompt base del CLI (punto 8 de AT.13); "Executor reply" de Contract sin mirar a ojo;
  `Run` de Settings → Plan sin probar en vivo. Fuera de alcance: CLI genérico en el chat (necesita streaming).
- Intermitentes vistos una vez: `chat-continuity` timeout de 180 s esperando al modelo; `chat-streaming` scroll con
  la cobertura en paralelo y `t_first=null` en Dev; `chat-context` clic de Codex a Claude; `restart-mid-run` caso A
  ("failed · attempt 1/3" con reintento pendiente: decidir si debe decir "failed").
- `pickAutoSkill` elige una skill `explicit` si es candidata única (`chat.ts:791`); `src/tasks/init.ts:71` genera
  `skill_id` sin YAML; `permissions` parpadea a `null` (`OrchestChatView.tsx:108`).
- `readBoundaryWarning` tiene consumidores; quitarlo cambia lógica (decide Carlos). Sin cupo, el chat muestra "out of
  usage credits" como respuesta normal (sin re-verificar).
- Sin re-verificar: Settings → Tasks "Loading live settings…" fijo; Skills resalta "Instincts"; fila `<synthetic>` en
  "CLI tabs"; "Avg cost / run" mezcla runs y sesiones; selector de sprints fijo en `PlanBoardView.tsx`;
  "Loading project data…".
- Decisión pendiente (UI.13.4b): la frontera por argumentos no frena `node -e`/`sh -c`; la barrera real es sandbox de
  proceso o lista de binarios.
- ONB: con una sola CLI, Reviewer = Executor (la UI avisa "errors may correlate"); el caso "ninguna CLI" solo
  está probado en tests; health `functional` de OpenCode no prueba que el servicio responda (huérfano 32162).
- "Clonar desde URL" en "+ Add project": feature nueva, plan corto antes.

## Decisiones de Carlos vigentes

- Decidido por el cerebro en ADE, Carlos puede revertir: cola por defecto "Queue message"; clic en notificación
  abre Dev solo si el hilo es pestaña de Dev abierta; ajustes de proyecto en la DB local, no en el config del repo.
- Revisión de Settings pestaña por pestaña: cerrada por ahora (Carlos, 2026-11-05).
- Nada hardcodeado en quién ejecutó una tarea: lo dice la config.
- Memory = entrada mecánica por tarea terminada, sin LLM.
- Árbol sucio = seguir bloqueando + tarea `pending` + "Commit & Run" en el hilo. Revisado el 2026-12-01 con la esencia nueva: se queda, tiene salida reversible (USO.70 fila 6).
- Peso de `main.js` (2,41 MB con React de producción, 2026-11-13) aceptado; no se reabre sin síntoma medido.

## Entorno

- Repo: `~/Projects/projects/orchestos`. Piloto ERP: `~/Projects/projects/erp-piloto`; conductor Playwright en
  `docs/done/evidence/ERP.4/conductor/`.
- Inventario de código muerto: `bunx knip@5` con config fuera del repo; falsos positivos conocidos en fixtures,
  `assets.d.ts`, `tailwindcss` y archivos que un test lee por ruta.
