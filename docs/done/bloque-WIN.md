# Correcciones de Windows

<a id="win21"></a>

## WIN.21 — Metadatos de plugins de Claude

`chat-cli-commands.ts` separaba con `/` el resultado de `path.relative`. Se usa el separador nativo.
En el PC Windows, el caso CMD.1 volvió a encontrar las descripciones y los nombres de `tools:audit` y
`tools:check`. Evidencia en [pruebas focalizadas](evidence/WIN.18-21-local.md).

Sin delegación: fix de dos líneas. Revisión entre proveedores pendiente por rechazo del control automático.

<a id="win18"></a>

## WIN.18 — Supuestos POSIX en pruebas

Los fixtures arman rutas nativas y decodifican las URL de archivos del clon. Las aserciones de modo Unix
se aplican en POSIX y los casos conservan sus demás comprobaciones de estado, contenido y persistencia.
[Pruebas focalizadas](evidence/WIN.18-21-local.md).

Sin delegación: ajustes chicos. QA con Codex sin hallazgos, sin revisión de otro proveedor.

<a id="win19"></a>

## WIN.19 — Fixtures de CLIs

El helper común genera un `.cmd` para CLI genérico y Codex en Windows, y un `.exe` de prueba
para Claude con argv multilínea. Los subprocesos de chat usan el separador de PATH del host
y filtran las instalaciones reales. [Pruebas focalizadas](evidence/WIN.18-21-local.md).

QA con Codex sin hallazgos. Revisión de otro proveedor pendiente.

Ejecutado por: gpt-6-luna y Codex · Spec: docs/specs/WIN.19.md

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **WIN.2 — Specs y Skills rechazan rutas válidas en Windows.** (WIN.1 fase 1) 39 fallos "Spec path / Skill
  directory escapes project root" (`spec/store.ts:52,84`, `skills/registry.ts:336,341`, vía `realPathWithin` de
  `run/path-policy.ts:53`). Causa: `realRoot` resolvía la raíz al nombre largo y `canonical()` conservaba el corto 8.3
  (`RUNNER~1`); ahora canoniza cada segmento con `realpathSync.native` (`a0882d84`). Tests: `path-policy` compara con
  `.native`, `skill-library` usa `sep`. windows-latest (run 43733050121): 216 → 139 fallos, 0 "escapes project root";
  los 2 que quedan en `path-policy` son de comandos (WIN.5). macOS `test:coverage` 2956/0. qa (gpt-6.1-sol): sin defectos.
  Sin delegación: fix chico de una línea en `path-policy.ts` y tests, revisado por qa de otro proveedor
- [x] **WIN.3 — Terminal integrada no abre en Windows.** (WIN.1 fase 1) `uv_spawn ENOENT`: shell fijo POSIX
  (`dashboard/terminal.ts:36-39`). Hecho (`36531977`, `8ee1af17`): en win32 `resolveShellCommand` usa `pwsh`, luego
  `powershell`, luego `COMSPEC`/`cmd.exe`; `Bun.Terminal` (PTY) sí funciona en Windows. Test nuevo abre el shell real de
  la plataforma en el PTY y exige `exit 7` tras escribir (qa P2: la versión con `exit` y código 0 daba falso positivo).
  windows-latest run 43739021563: el test pasa con PowerShell, 0 fallos de terminal, 139 → 131 en total. El test del
  script `#!/bin/sh` que se reescribe se salta en Windows. macOS `test:coverage` 2958/0. Sin verificar en la VM: la
  terminal del dashboard con un usuario real.
  Sin delegación: fix chico de 7 líneas en `terminal.ts` y tests, revisado por qa de otro proveedor
- [x] **WIN.4 — La API devuelve rutas con `\`.** (WIN.1 fase 1) `git-changes` y `explorer-search` ya pasaban tras
  WIN.2. Hecho (`ef88ae9f`, `71717f55`): rutas relativas al proyecto con `/` en salidas de borrador
  (`fallbackDraftOutput`; el split por `/` era no-op y el chequeo de escape usaba `/`), `roadmap-profile`
  (servidor custom y `docPath`), `manifest` (csproj, `glob` con `posix: true`) y documentos del chat (qa P2, hermanos).
  Tests: nombre con `\n`, modo 0o755, `chmod 000` y `file:///opt` no aplican en Windows. windows-latest run
  43760228211: 0 fallos en el área, 131 → 119 en total. macOS `test:coverage` 2958/0.
  Sin delegación: fix chico de pocas líneas por archivo y tests, revisado por qa de otro proveedor
- [x] **WIN.5 — Shell de solo lectura (`run_readonly`) en Windows.** (WIN.1 fase 1) `mcp/readonly.test.ts` 14 fallos,
  `aud23-security` 5. Sin él, el Chat no puede consultar git ni el proyecto. Hecho (`8c228123`, `1b6ccfb0`):
  `readonly.ts` comparaba el toplevel de git (nombre largo) con `realpathSync` (nombre corto 8.3) y rechazaba todo git;
  ahora `.native`. Seguridad: `realPathWithin` partía solo por `\`, así que `inner/../x` o `broken/child` escritos con
  `/` saltaban la revisión de symlinks en Windows; ahora parte por ambos. `checks.ts` mezclaba nombres cortos y
  largos y usaba `/` fijo. Tests: rutas con `/` en configs de git y printf (`\U` es escape); FIFO, PATH con `:` y
  modo 0600 solo POSIX. windows-latest run 43765082382: 103 → 98 en total, 1 fallo restante en el área (el test de
  PATH, saltado después). macOS `test:coverage` 2958/0. qa (gpt-6.1-sol): sin defectos, revisión superficial.
  Sin delegación: fix chico de pocas líneas por archivo y tests, revisado por qa de otro proveedor
- [x] **WIN.6a — Codex recibe el prompt por stdin (`codex exec … -`), nunca por argv.** (WIN.6, PC Windows de
  Carlos, 2026-11-16) `cmd.exe` corta el prompt de `codex.cmd` en el primer salto de línea y pierde `--json`: "Hola"
  a Codex en Dev queda sin respuesta. Hecho: `buildCodexArgs`/`buildCodexChatArgs` llevan `-` en lugar del prompt,
  `runCodex` lo manda por stdin (tarea y chat), `providers/codex.ts` igual. En vivo con `codex.cmd` 0.160.1 y los
  args reales: prompt multilínea con `" & % ^ !` → 4 líneas JSON y la respuesta pedida
  (`docs/done/evidence/WIN.6a-live.json`). Suite del spec 59 pass / 2 fail (los 2 previos de Windows, ajenos a
  Codex). qa (gpt-6.1-sol): sin defectos. Sigue WIN.6b (`app-server` con `Bun.spawn`) y el "Hola" en Dev.
  Ejecutado por: gpt-6-luna · Spec: docs/specs/WIN.6a.md
- [x] **WIN.6c — Al escribir a Codex se abre una ventana de cmd.** (Carlos, PC Windows, 2026-11-16) `spawnTree`,
  `run_readonly` y `codex-app-server` lanzan con `detached: true`; en Windows eso arranca sin consola y el nieto del
  `.cmd` de npm (codex.cmd → node) crea una consola visible. Medido en vivo (el nieto consulta `GetConsoleWindow`
  + `IsWindowVisible`): `detached` → visible, también con `windowsHide`; sin `detached` → sin ventana. Hecho:
  `treeSpawnOptions()` en `process-tree.ts` (win32 `{ detached: false, windowsHide: true }`, POSIX `{ detached:
  true }` sin cambio) en los 3 sitios; el árbol en Windows ya se mataba con `taskkill /T`. En vivo con `spawnTree` y un
  shim `.cmd`: `visible=False`, `killTree` termina al instante. Suites 144 pass / 6 fail (los 6 previos: 4
  `process-tree` con fixtures `sh`, iguales en HEAD, y 2 de PATH/OpenCode). qa (gpt-6.1-sol): sin defectos. Falta
  verlo en Dev tras reiniciar el dashboard.
  Sin delegación: fix chico de 4 archivos con el diagnóstico ya en contexto; spec más largo que el diff.
- [x] **WIN.8 — "Open folder" y "Clone from URL" solo funcionan en macOS.** (PC Windows de Carlos, 2026-11-16) El
  selector nativo es `osascript` (`dashboard/handlers/projects.ts:117`) y fuera de darwin responde 501 "Native folder
  selection is only available on macOS": en Windows no hay forma de añadir un proyecto desde la UI (solo
  `orchestos init <ruta>`). Hecho: en win32, `FolderBrowserDialog` por `powershell.exe -STA` con argv fijo (cancelar =
  exit 2 → `{cancelled: true}`); darwin sin cambios; Linux sigue en 501. Test de clone esperaba `/` como separador.
  En vivo en el PC de Carlos: Open folder → diálogo de Windows → proyecto registrado y visible en Dev. qa (Codex): sin
  defectos. Gate en vivo: `docs/done/evidence/WIN.8-live.json`
  Ejecutado por: claude-opus-5-5 · Spec: docs/specs/WIN.8.md
- [x] **WIN.10 — Un clon en Windows rompe lint, PLAN y runs-summary.** (PC Windows de Carlos, 2026-11-16) Git para
  Windows (`core.autocrlf=true`) dejaba el árbol en CRLF: Biome fallaba en todo el repo y `plan-status` no leía los
  `## ` (`.` no casa `\r`), así que el pre-commit regeneraba `feature-status.json` con `sprint: null`. Además el
  pre-commit exportaba `runs-summary.json` desde la DB local de Windows y reemplazaba los runs del Mac. Hecho:
  `.gitattributes` (`eol=lf`; `.bat`/`.cmd` CRLF; fixtures de lenguajes `-text`, ya eran CRLF en el repo) y el
  pre-commit omite el export en Windows (cada máquina tiene su DB). macOS sin cambios. En vivo: `bun run lint` del repo
  en verde en Windows; `feature-status` regenerado sin `sprint: null`.
  Ejecutado por: claude-opus-5-5
- [x] **WIN.9 — El reconcile de tareas usa `ps -o`, que no existe en Windows.** (PC Windows de Carlos, 2026-11-16)
  `psRunnerProbe` (`dashboard/handlers/task-run-reconcile.ts:24`) da `false` siempre en Windows: tras reiniciar el
  dashboard, un `task run` aún vivo se marca `failed: Interrupted`. Hecho: en win32 la línea de comando del PID sale de
  `Get-CimInstance Win32_Process` (PID validado como entero antes de interpolar); POSIX sin cambios; tope de 5 s a la
  sonda síncrona (señalado por qa). En vivo: runner falso en ruta con espacios → vivo `true`, otra tarea `false`,
  muerto `false`; ~0,5 s por sonda. qa (Codex): sin inyección. Gate en vivo: `docs/done/evidence/WIN.9-live.json`
  Sin delegación: fix chico de una función, revisado por qa de otro proveedor
- [x] **WIN.12 — "Open folder" abre el selector detrás del navegador.** (Carlos, PC Windows, 2026-11-16) El
  dashboard es un proceso en segundo plano y el bloqueo de primer plano de Windows deja el `FolderBrowserDialog`
  detrás de Chrome; el formulario dueño `TopMost` de WIN.8 nunca se mostraba. Cada clic dejaba otro selector colgado
  (había 4). Medido lanzando desde el dashboard: primer plano = Chrome. Hecho (`dashboard/handlers/projects.ts`): el
  dueño se muestra invisible y `TopMost`, Alt simulado (`keybd_event`) levanta el bloqueo y `SetForegroundWindow`;
  el script va por `-EncodedCommand`. En vivo en el Chrome de Carlos (Dev → + → Open folder): primer plano =
  "Buscar carpeta". Tests de projects 8/0. qa (gpt-6.1-sol): sin defectos (ruta UTF-8 no ASCII comprobada).
  Gate en vivo: Chrome de Carlos — `GetForegroundWindow` = "Buscar carpeta" tras pulsar Open folder
  Sin delegación: fix chico de un archivo con el diagnóstico en contexto.
- [x] **WIN.13 — El Chat no deja usar la IA local (Ollama) aunque esté instalada.** (Carlos, PC Windows,
  2026-11-16) Ollama 0.9.0 con `qwen2.5-coder:7b` responde y `/api/providers/local` lo detecta, pero un chat
  "Local (Ollama)" mostraba Claude: `OrchestChatView` cambiaba el agente `local` por el predeterminado y
  `AgentComposer` nunca pedía los modelos locales. Hecho: el compositor añade "Local (Ollama)" con los `ollama/*`
  detectados (`localCliConfig`); `OrchestChatView` ya no reemplaza `local`; el backend, si un chat local llega sin
  modelo (primer mensaje tras New chat), usa el primero de Ollama (`firstOllamaModel`) antes de calcular la
  asignación, sin tocar `body` (la huella del reintento no cambia); sin Ollama, el compositor dice por qué. qa
  (gpt-6.1-sol): 1ª pasada, respaldo cortado por el guard "Orchestrator role is unassigned" y compositor mudo sin
  Ollama; 2ª, huella del reintento alterada y "modelo local del orquestador ignorado" (no aplica: la config no admite
  `local` como orquestador); 3ª, un chat local ya usado con el modelo B pasaba al primero de Ollama (ahora se
  conserva el último `ollama/*` de la sesión). Corregidos, con `chat-local.test.ts` (cada caso falla sin su
  arreglo; el 1º con 400); 4ª, al reabrir un chat local el compositor elegía el primer modelo y no el último
  (`OrchestChatView` ahora pasa `lastModel` también a `local`; sin probar en vivo: solo hay un modelo instalado);
  5ª, sin defectos. Suites de chat: los 10 fallos son los mismos en HEAD (Windows, previos).
  Gate en vivo: navegador de Carlos — chat Local nuevo, sin elegir modelo → "PRIMERO-OK"; `docs/done/evidence/WIN.13-live.json`
  Texto visible: "Ollama is not running or has no models. Start it and reload."
  Sin delegación: diagnóstico y cambio con el contexto ya leído; spec más largo que el diff.
- [x] **WIN.14 — Una tarea lanzada desde el dashboard no puede commitear: el candado la rechaza.** (revisión del
  cerebro, 2026-11-16) Tarea `chat-b9b3da84…` con Codex: el ejecutor tomó el candado del worktree
  (`.orchestos/worktrees/chat-b9b3da84…`, sesión `codex`) y el commit de OrchestOS en ese mismo worktree lo rechazó el
  pre-commit (`scripts/pre-commit.sh:28`, `writer-lock.mjs check`): "otra sesión (codex, codex) escribe … desde hace 2
  min". Quedó `failed`, `retry_count: 1` en `tasks.yaml`. Causa reproducida: el dashboard heredó
  `CLAUDE_CODE_SESSION_ID` de la sesión de Claude Code que lo lanzó; `check` la toma como identidad y, al no ser
  `codex`, rechaza (sin identidad pasa). No es solo Windows: pasa con cualquier dashboard lanzado desde Claude Code.
  Hecho: los dos commits de OrchestOS dentro del worktree de la tarea (`commit` y `squash` con la base no activa) usan
  `commitEnv` (`src/run/sandbox.ts`), sin `CLAUDE_CODE_SESSION_ID`/`AGENT_WRITER_*`; los del repo base siguen con el
  env heredado. `sandbox-commit-env.test.ts`: 3 tests con el hook real del candado; los de `commit` y `squash` fallan
  sin el arreglo con "otra sesión (codex, codex)". Suites de sandbox: los 2 rojos son los mismos en HEAD (WIN.15 y
  `run-revert`). qa (gpt-6.1-sol): 1ª, quitar la identidad en todo commit rompía los del repo base → acotado al
  worktree; 2ª, faltaba el commit `squash`; 3ª, sin defectos. Sin verificar en vivo: reintentar `chat-b9b3da84…`
  reescribiría `NEXT.md` con un estado viejo; queda para la tarea en vivo de WIN.1.
  Sin delegación: fix chico de un archivo con la causa reproducida en contexto.
- [x] **WIN.15 — El script de setup de worktrees usa `sh` fijo.** (revisión del cerebro, 2026-11-16)
  `run/sandbox.ts:160` lanza `sh -c`; en Windows sin Git Bash en el PATH da `Executable not found in $PATH: "sh"`
  (`sandbox-setup.test.ts`, 3 rojos). Un proyecto con setup script no puede preparar su worktree. Decidir: resolver el
  `sh` de Git for Windows (como `guard/git.cmd` del método) o shell de plataforma como en WIN.3; POSIX sin cambio.
  Hecho: `resolveSetupShell` (`src/run/sandbox.ts`) usa `sh.exe` del PATH o, si falta, el de Git for Windows
  (`git --exec-path` → `usr/bin/sh.exe`) y antepone su carpeta al PATH del script; sin ninguno, error que dice qué
  instalar. POSIX sigue con `sh`. `sandbox-setup.test.ts`: 14 pass / 0 fail en el PC de Carlos (antes 3 rojos).
  Revisión: el cerebro (otro proveedor) leyó el diff, sin defectos.
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/WIN.15.md
- [x] **WIN.16 — Rutas con espacios: el clon en `E:\Carlos\Development Tools\…` falla donde el CI no.** (revisión
  del cerebro, 2026-11-16) `checks.test.ts` da `Module not found "E:\Carlos\Development"`: algún comando parte la ruta
  por el espacio. Sin aislar si el corte está en el producto (`checks.ts`/`defaultChecksFor`) o en el fixture. El
  runner de CI no tiene espacios en la ruta, así que `windows-smoke` no lo ve. Primero aislar; si es producto, es
  prioridad (la carpeta de usuario de Windows suele llevar espacios).
  Hecho: era producto. `defaultChecksFor` armaba `bun run <checker> <ruta>` y `bun test <ruta>` sin comillas y
  `splitCommand` partía la ruta por el espacio; `commandArgument` (`src/run/checks.ts`) las entrecomilla (simples si
  la ruta trae comillas dobles). Fixtures de `checks.test.ts` sin `sleep`/`printf` y con ruta con espacio y
  apóstrofo: 35 pass / 0 fail en el PC de Carlos. Revisión: el cerebro (otro proveedor) leyó el diff, sin defectos.
  Ejecutado por: gpt-6.1-sol (3 rondas) · Spec: docs/specs/WIN.16.md
- [x] **WIN.17 — Rojos de Windows sin ítem.** (revisión del cerebro, 2026-11-16) `bun test` en el PC de Carlos, con
  WIN.13 aún sin commitear en el árbol: 2847 pass / 114 fail / 15 errores (CI decía 98; lista en
  `docs/done/evidence/WIN.17-local.txt`). Con dueño: WIN.6
  (`providers` 12, `aud22-processes` 9, `process-tree` 4, `generic-cli` 3, `aud21` 3) y WIN.7 (~19). Sin dueño:
  `worktree-contract` 7 y `commit-tasks-yaml` 7 (fixtures con `sh`/`chmod`; glob `out*.txt` sin expandir),
  `claude-statusline-tee` 6 (carpeta `C:-Users-…`: `:` inválido en Windows; es el script de la statusLine en uso),
  `chat-sessions` 6 (`EBUSY` al borrar la BD temporal; "Migration 10"), `checks` 4 (parte es WIN.16), `path-policy` 3
  y `terminal` 2 (áreas cerradas en WIN.2/WIN.5 y WIN.3: comprobar si es regresión o solo local), `LRN.1b` 3,
  `orchestos-home` 2, `db-backup`, `auth-token` (modo 600), `writer-lock`. Primero re-correr `windows-smoke.yml` para
  separar lo local (espacios, PATH sin `sh`) de lo de Windows; después repartir: producto roto → ítem propio, test
  POSIX → saltar o fixture.
  Hecho: `windows-smoke` en CI sobre `0bc21da7` (tras WIN.13–16 y USO.17–18): instalador, migración, typecheck y
  ui-gate smoke pasan; tests 2883 pass / 95 fail (antes 98). WIN.6 tiene 38 (`providers` 13, `aud22` 10, `aud21` 6,
  `generic-cli` 5, `process-tree` 4); WIN.7, 21 (sus 5 scripts + `nightly-ui-gates` y `writer-lock`). Solo locales
  (en CI pasan): `claude-statusline-tee`, `commit-tasks-yaml`, `path-policy`, `terminal`: espacios y PATH sin `sh` del
  PC de Carlos. `run-revert` es el flaky conocido. Los 35 restantes se reparten en WIN.18–WIN.20.
  Evidencia: `docs/done/evidence/WIN.17-ci.txt`.
  Sin delegación: corrida de CI y reparto, sin cambio de código.
- [x] **WIN.18 — Tests con supuestos POSIX en Windows.** → [evidencia](docs/done/bloque-WIN.md#win18)
  Sin delegación: ajustes chicos. QA con Codex sin hallazgos, sin revisión de otro proveedor.
- [x] **WIN.19 — CLIs falsos de los tests sin shim de Windows.** → [evidencia](docs/done/bloque-WIN.md#win19)
  Ejecutado por: gpt-6-luna y Codex · Spec: docs/specs/WIN.19.md
- [x] **WIN.21 — El menú de Claude pierde los metadatos de plugins en Windows.** → [evidencia](docs/done/bloque-WIN.md#win21)
- [x] **WIN.1 — Prueba de humo en Windows: instalar, arrancar el dashboard, un turno de chat y una tarea.**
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
  2026-12-29 (corrida 52537202623): 4274 pasan, 185 fallan, 23 min; instalador, tipos y ui-gate en verde. Lista: `docs/done/evidence/WIN.1/suite-2026-12-29.md`.
  Corregido: el selector de elementos del Browser no se construía en Windows. Falta el PC de Carlos con sesión de Claude y Codex.
  Cerrado 2026-12-29 en el PC de Carlos: Claude y Codex conversan y recuerdan (`chat-continuity` 8/8), editar desde el chat y deshacer
  (`chat-undo` 10/10), `smoke` 7/7 y una tarea de Codex con diff y Undo (`chat-task-undo`, tras WIN.22). Evidencia: `docs/done/evidence/WIN.1-live.json`, 42/42.
- [x] **WIN.22 — Codex no puede editar ni ejecutar tareas en Windows: se cuelga y acaba en pausa.** (WIN.1 en el PC de Carlos, 2026-12-29)
  `chat-task-undo` en vivo: `paused — No agent activity for 5 min (2 attempts)`. Causa: el home va como carpeta escribible (USO.109) y el
  sandbox de Codex en Windows reescribe las ACL de cada una (120 raíces, más de 12 min sin acabar). Sin el home: 13–15 s, con los
  secretos bloqueados. En Windows Codex escribe en el proyecto y en temporales; Mac y Linux no cambian (`codexHomeRoots`).
  Después (`gate chat-task-undo`): la tarea termina en `done`, muestra el diff y se deshace; 0 procesos de sandbox colgados.
  Evidencia: `docs/done/evidence/WIN.1-live.json`.
- [x] **WIN.6 — CLIs y procesos en Windows.** (WIN.1 fase 1) `providers` 13, `aud22-processes` 10, `chat-sessions` 8,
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
  Cerrado 2026-12-29: queda resuelto con WIN.6d. Evidencia: `docs/done/evidence/WIN.1-live.json` (Codex instalado por npm).
- [x] **WIN.6d — Claude y OpenCode instalados por npm (`.cmd`) arrancan tareas en Windows.** (WIN.6, lo que queda de
  "Falta") Prompt por stdin donde el CLI lo acepte o shim `.cmd` resuelto a `node script.js`/`.exe`
  (`opencode.ts:75`, `external.ts`); `generic-cli` con `Bun.spawn`; fixtures multiplataforma (PATH con `delimiter`,
  CLIs falsos `.cmd`). Espera GO (varios motores).
  Cerrado 2026-12-29: `directCommand` (`src/run/process-tree.ts`) lanza el programa que hay detrás del `.cmd`. Con Bun 1.4.0 Codex daba
  `spawn codex.cmd EINVAL`. Evidencia: `docs/done/evidence/WIN.1-live.json` (Codex). Claude y OpenCode por npm, solo con prueba unitaria: aquí no están así instalados.
- [x] **WIN.20 — Rojos de Windows que pueden ser producto.** (WIN.17, 2026-11-16) Aislar antes de arreglar:
  `context-update-safety` 3 (`--force` no reemplaza `AGENTS.md`), `action-approvals` 3 (clasificación de comandos y
  diffs de Codex), `worktree-contract` 3 (uno es fixture: `out*.txt` no es un nombre válido en Windows; los otros dos,
  merge con exclusiones y renombres), `contract` "attempts every rollback", `tasks-api-init` 1 (crear la primera
  tarea sin init) y `usage-endpoint` 1 (agrupar por día local). Producto roto → arreglo con test; test POSIX → WIN.18.
  Avance del 2026-11-18: fixtures de aprobación, worktree, rollback, primera tarea y zona horaria corregidos.
  `context --force` pasa aislado y falló durante la cobertura base con exit 0 y sin escribir.
  Falta reproducir esa diferencia. [Verificación focalizada](docs/done/evidence/WIN.18-21-local.md).
  Cerrado 2026-12-29: el `exit 0` sin escribir era Bun 1.4.0 en Windows, que termina el proceso al esperar `Bun.file()` de un archivo que no
  existe (corregido en Bun 1.5.0). `src/detect/profile.ts` ya no lo usa. Evidencia: `docs/done/evidence/WIN.1-live.json` (los proyectos se registran con 1.4.0).
- [x] **WIN.23 — En Windows no se puede borrar la carpeta de un proyecto recién quitado.** (WIN.1, 2026-12-29) Codex sigue vivo con la
  carpeta abierta hasta que cierra el dashboard: `EPERM` en la limpieza de `chat-task-undo` y `codex-live`. Al quitar el proyecto,
  cerrar su `app-server`.
  Cerrado 2026-12-29: la retenían los MCP de `~/.codex/config.toml`, que Codex arranca dentro del proyecto. Al quitar un proyecto se
  detiene el `app-server` ocioso (`releaseProjectFolders`); los hilos se reanudan. Evidencia: `docs/done/evidence/WIN.1-live.json`.
- [x] **WIN.24 — Los checks de .NET fallan siempre en Windows.** (primer trabajo en el ERP, 2026-12-29) `dotnet test` daba `Value cannot be null.
  (Parameter 'path1')`: `safeChildEnv` quitaba las carpetas de sistema de Windows y distinguía `Path` de `PATH`. La tarea gastaba un intento
  (2 min, 0,55 USD) por un fallo del entorno. Ahora pasan (`src/run/path-policy.ts`), sin secretos. `dotnet restore` sobre el ERP con ese
  entorno: exit 0. En la tarea del ERP, los checks pasaron de 0,1,1 a 0,0,0 tras el arreglo.
- [x] **WIN.25 — En Windows, una tarea de Claude puede leer los secretos del home.** (piloto ERP, 2026-12-29) Claude avisa `Sandbox disabled: the Windows
  sandbox is not active on this session`: el bloqueo de `~/.ssh`, tokens y `.env` no se aplica. Codex sí lo aplica. Comprobar con una lectura real y
  cubrirlo con reglas de permiso si el sandbox no está disponible.
  Cerrado 2026-12-29: confirmado con un señuelo (Claude lo leyó) y corregido con reglas `deny` solo en Windows (`claudeSecretRules`). Read, `cat` y Grep
  quedan bloqueados: `docs/done/evidence/WIN.25-live.json`. Límite: un script que escriba el agente (`node -e`) aún puede leerlos; eso solo lo cierra un sandbox.
- [x] **WIN.26 — En Windows cada reintento empezaba de cero.** (2026-12-29) `openWorktree` comparaba `C:\` con el `C:/` de git, no reconocía la copia conservada y
  creaba otra: el piloto dejó 5 copias en 5 intentos. `harness-worktree-resume` pasa de 34 fallos a 1 (fixture); `real-rejections`, de 51 a 14 (tiempo límite).
  No visto en vivo: cubierto por esas pruebas, que usan git real.
- [x] **WIN.11 — Probar OrchestOS con IA local (Ollama) en Windows.** (Carlos, 2026-11-16: "si tengo una AI local
  quiero ver qué tal funciona") En el PC Windows hay Ollama 0.9.0 con `qwen2.5-coder:7b`. OrchestOS ya tiene la sesión
  de Chat de agente `local`, que exige un modelo `ollama/*` (`dashboard/handlers/chat.ts:1465`, cliente
  `dashboard/llm/clients.ts`). Probar en vivo: (1) que el dashboard detecte Ollama y liste el modelo; (2) un turno de
  Chat local (respuesta, latencia, que se guarde en la sesión); (3) si el rol lo permite, una tarea con el modelo
  local. Anotar qué funciona y qué no (calidad de un 7B frente a Claude/Codex, tiempos); cada fallo, un ítem propio.
  Cerrado 2026-12-29 en el PC de Carlos con `qwen2.5-coder:7b`: el dashboard detecta el modelo, responde en 12–13 s y recuerda el mensaje anterior. Las tareas no
  admiten modelos locales: `src/run` no tiene motor para Ollama, en ningún sistema. Evidencia: `docs/done/evidence/WIN.11-live.json`.
- [x] **WIN.28 — Un CLI propio lanzado desde un `.cmd` recibía solo la primera línea del prompt.** (nace de WIN.27, 2026-12-29) `directCommand` reconoce el envoltorio y lanza
  el programa; si no puede, se detiene con un mensaje que dice cómo arreglarlo. No visto en vivo: cubierto por `generic-cli` (9/9) y `process-tree` (5/5) en Windows.
- [x] **WIN.29 — Los servidores de desarrollo no arrancaban en Windows.** (2026-12-29) PowerShell 5.1 no entiende `&&` (`npm install && npm run dev`) y de fábrica bloquea `npm.ps1`.
  Medido en vivo: antes, salida 1 y sin URL; ahora `npm` y `bun` instalan, arrancan y responden. Revisado por `qa` (Codex), hallazgos corregidos.
- [x] **WIN.30 — Ollama no aparecía en Providers ni se detectaba si arrancaba después.** (Carlos, 2026-12-29: "debe detectarlo automáticamente") Fila propia en Providers y redetección
  al volver a la ventana, también en el compositor del chat. Visto en vivo en un dashboard de prueba: apagado (simulado) → encendido con el Ollama real, sin recargar.
- [x] **WIN.31 — Deshacer rechazaba toda la respuesta si había tocado un enlace simbólico, en Windows.** (nace de WIN.27, 2026-12-29) Git declara `core.symlinks=false` aunque haya enlaces reales.
  `turn-checkpoints` 20/20 en Windows. Revisado por `qa` (Codex). Límite conocido: con `core.symlinks=false`, un enlace borrado por la respuesta vuelve como archivo de texto, igual que en `git checkout`.
- [x] **WIN.32 — Deshacer fallaba en carpetas con el atributo de solo lectura de Windows.** (nace de WIN.27, 2026-12-29) Bun da EEXIST al recrearlas. Rojo sin el arreglo, verde con él; `turn-checkpoints` 21/21.
  No visto en vivo: cubierto por esa prueba en Windows, con git y archivos reales.
- [x] **WIN.27 — Pruebas rojas en Windows (incluye WIN.7).** (2026-12-29) De 41 archivos a 0. Suite completa en el PC de Carlos: 4443 pasan y 1 fallaba (WIN.32, corregida después; no se repitió la suite entera).
  Hallazgos de producto: WIN.29, 31 y 32. `aud21` lanzaba el Claude real en Windows: aislada.
  No visto en vivo: son pruebas; lo de producto está en WIN.29, 31 y 32. Saltada en Windows: Stop durante SIGTERM. Sin explicar: una respuesta vacía de `mcp/server` bajo carga; si vuelve, la prueba muestra stderr y salida.
  Pendiente menor: en Windows `test:coverage` sale con 1 aunque todo pase, porque queda una carpeta temporal (`orchestos-test-home-*`) sin borrar; en CI no ocurre.
  Ejecutado por: gpt-6-luna y claude-opus-5-6 · Diagnóstico: claude-sonnet-5-6 · Revisado por: gpt-6.2-sol
