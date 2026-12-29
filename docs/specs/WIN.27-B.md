# WIN.27-B — Pruebas de tareas y chat, en Windows

Meta medible: los 7 archivos pasan con `bun test ./<archivo>` en Windows y terminan solos. En Mac/Linux comprueban lo mismo que hoy.
Otro ejecutor trabaja a la vez en otros archivos de este árbol: toca SOLO los de aquí y no reviertas cambios ajenos.

1. `src/__tests__/aud21-task-execution.test.ts` — URGENTE: en Windows lanza el Claude REAL del usuario (medido). El falso es un `sh` sin extensión (`fakeClaude`, ~:86) y el PATH se une con `:` (~:110).
   NO la ejecutes hasta haberlo corregido. `createTestExecutable` (`helpers/test-executable.ts`) + `delimiter`; los cuerpos `sh` (`case "$*"`, `echo`, `touch`) pasan a TypeScript equivalente.
   Barrera: el env de la prueba lleva solo la carpeta del falso y lo imprescindible (git, bun, sistema), sin las carpetas donde vive el claude real; y un assert de que el binario resuelto está dentro de `bin`, antes de lanzar tareas. EBUSY: `maxRetries`/`retryDelay` en el borrado.
2. `src/__tests__/real-rejections.test.ts:229` — la regex solo admite `/`: `(^|[\\/])(codex|claude)(\.(exe|cmd))?$` sin distinguir mayúsculas. Si asoman otros fallos, mismas reglas.
3. `src/dashboard/__tests__/chat-r5-reliability.test.ts` (3 casos) y `chat-sessions.test.ts` ("auto-created chat tasks defer model choice"): compilan un `.exe` y arrancan otro Bun con tope de 5 s. Primero, compilar una sola vez por archivo si se puede. Si no basta, 20 s SOLO en esos casos (autorizado).
4. `src/__tests__/opencode-task-approvals.test.ts:188` — `os.tmpdir()` usa TEMP/TMP en Windows: fijar y restaurar los tres; enlace de carpeta tipo `'junction'` en win32. Además el archivo no termina: busca qué prueba (`-t`, tope 30 s). Causas conocidas en Bun 1.3.14 para Windows: `AbortSignal.timeout`/`unref()` sin nada vivo; `await expect(p).resolves|rejects` con temporizadores encadenados (usar `expect(await p)`).
5. `src/mcp/server.test.ts` (`talk`, ~:100) — respuesta vacía una vez bajo carga, pasa sola. Que `talk` incluya stderr y código de salida en el error cuando falte una respuesta. Luego correr el archivo 5 veces y reportar. No añadas reintentos: taparían el fallo.
6. `src/dashboard/handlers/tasks-stop.test.ts:~124` — el caso "completed by the runner during SIGTERM" no existe en Windows (`taskkill /T /F` no avisa): `test.skipIf(win32)` con el motivo en una línea.

No tocar: código de producto, umbrales, `PLAN.md`, `NEXT.md`, archivos fuera de los 7 y helpers de prueba. No hacer commit. Fallo real de producto: dejar rojo y reportar archivo:línea.
Verificar: cada archivo con `bun test ./<archivo>` (nunca `--coverage=false`), uno a la vez; `bun run typecheck`; `bunx biome check <archivos>`. Reportar por archivo: arreglado, saltado o rojo, con causa. Lo que el sandbox no deje correr se dice, no se da por verde.
