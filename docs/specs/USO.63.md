# USO.63 — El chat arranca el servidor de la app en una terminal de Dev que sobrevive al turno

Rol: `criterio`. GO de Carlos 2026-11-30. Referencia: Orca (`orca terminal split --command "npm run dev"` +
`orca goto --url`). Sin botón Run ni detección de puerto (fuera de alcance).

## Comportamiento

1. Herramienta MCP nueva `run_in_terminal` `{ command: string (1..500) }`. El agente la llama con el comando
   completo (p. ej. `npm install && npm run dev`). Respuesta: `Started in a Dev terminal. Call preview_navigate with
   the app URL (e.g. http://localhost:5173); it waits up to 60 s for the server.`
2. El dashboard ejecuta el comando con el shell de `resolveShellCommand()` (`-lc <command>` en POSIX; en Windows el
   equivalente de pwsh/cmd) en la raíz del proyecto, como **proceso gestionado** que no depende de ningún WebSocket.
   Mismo comando ya vivo en el proyecto → no se duplica, la respuesta lo dice. Tope 3 procesos vivos por proyecto.
3. Dev abre sola una pestaña de terminal para ese proceso (etiqueta = el comando, truncado). Cerrar la pestaña,
   cambiar de pestaña o recargar **no** mata el proceso; al volver a Dev las pestañas de procesos vivos se restauran
   y muestran la salida acumulada. La pestaña tiene `Stop`; terminado muestra `Exited (<code>)` y `Restart`.
4. `preview_navigate`: si la conexión es rechazada, reintenta hasta 60 s. Con `url` explícita la guarda como URL de
   Preview del proyecto (`<previewDir>/url`, la misma que escribe `handlers/previews.ts`) para que la pestaña Preview
   de Carlos abra la misma app.
5. Al apagar el dashboard se matan los procesos gestionados (igual que `stopTerminalSessions`).
6. El prompt del chat (`chat-context.ts:268` y `previewText` en `:288`) deja de decir "cannot run commands" cuando se
   ofrece `run_in_terminal`: dice que puede arrancar servidores/comandos largos con esa herramienta y verlos con
   `preview_*`; nunca pedirle al usuario que corra comandos que la herramienta puede correr.

## Dónde (verificado 2026-11-30)

- MCP: proceso stdio aparte, sin conexión al dashboard (`src/mcp/server.ts:4-12,373-412`); en Codex el step MCP
  llega en `item/completed` (`codex-app-server.ts:597`), después de la respuesta. Por eso **no** se arranca al
  capturar el step: canal MCP → dashboard. `orchestosMcpServerCommand` (`adapters.ts:75-87`) suma
  `--dashboard-port <puerto>` y `--project <id>` cuando se ofrece `run_in_terminal` (incluirlos en `mcpOfferKey`).
  El handler MCP hace `POST http://127.0.0.1:<puerto>/api/dev-processes` con el token del dashboard leído del
  archivo que usa `loadOrCreateDashboardToken()` (`auth-token.ts:6-22`; nunca en argv ni env) y la cabecera que
  valida `guardRequest` (`auth-token.ts:41`). La respuesta del endpoint (`started` / `already running` / tope / error)
  es la respuesta de la herramienta. Definición/schema siguiendo `message_session` (`server.ts:86-113`); la API de
  chats sin CLI llama la misma función del registro en proceso (patrón `*ApiTool`, `adapters.ts:262-277`).
- Oferta: `handlers/chat.ts:1597-1617` — ofrecerla junto a `preview_*` (chat con proyecto, adaptadores CLI y API
  con tool calling).
- Procesos: módulo nuevo `src/dashboard/dev-processes.ts` sobre `createTerminalSession` (`terminal.ts:64`) con
  búfer de salida acotado (~256 KB) y suscriptores; registro por proyecto. WS `/api/terminal` (`server.ts:837-926`)
  gana `kind=process&id=` que **adjunta** (replay del búfer + stream) y al cerrar el WS solo se desuscribe.
  Endpoint para listar procesos del proyecto (restaurar pestañas) y para Stop/Restart. Apagado: `server.ts:938-957`.
- UI: tipo de pestaña nuevo en `components/dev/session-tabs.ts:21-31` (no persiste en localStorage; se restaura
  desde el endpoint); componente sobre el xterm de `OpenCodeTerminal.tsx` sin cerrar el proceso al desmontar
  (`:184-195`). La UI del chat abre la pestaña al recibir el step `mcp__orchestos__run_in_terminal`.
- Preview: `src/mcp/preview.ts:157-183`.

## No tocar

Terminales `shell`/`opencode` existentes (su ciclo de vida sigue igual); worktrees de tareas; el resto de
herramientas MCP; estilos fuera de copiar los de la pestaña Terminal vecina (no sumar CSS).

## Verificación

- Tests (fallan sin el cambio): schema y respuesta de `run_in_terminal`; el endpoint arranca el proceso y el handler MCP devuelve su respuesta (con token; sin token → 401);
  no duplica; tope 3; WS `kind=process` cerrado no mata el proceso y un segundo WS recibe el búfer; Stop;
  apagado mata todo; `preview_navigate` reintenta ante conexión rechazada y guarda la URL; prompt sin
  "cannot run commands" cuando se ofrece.
- `bun run test:coverage`, `tsc`, lint.
- En vivo (cerebro): Demo Agro, chat "arranca la app y muéstramela" → pestaña con `npm run dev` en Dev, captura en
  el hilo, Preview abre la app; recargar Dev conserva el proceso; Stop lo mata (`ps`). Evidencia
  `docs/done/evidence/USO.63-live.json`.

Texto visible: `Stop`, `Restart`, `Exited (<code>)`; etiqueta de pestaña = comando.
