# USO.66 — Ver en vivo la página que maneja el agente

Criterio: cruza tres procesos (agente, dashboard, panel) y su ciclo de vida; un error deja un navegador colgado o muestra la página de otra sesión.

Decidido (Carlos, 12-23): seguimos con nuestro navegador; **solo mirar**; aparece **solo si Browser ya está abierto**; sin video.
Medido 12-23: `Page.startScreencast` desde el Playwright que ya lanzamos da 30 fps, ~237 KB/s, 0 fotogramas con la página quieta. Contexto de herramientas:
nuestro ~815 tokens, Playwright MCP ~5.460, Chrome DevTools MCP ~9.570. **No abrir `--remote-debugging-port`**: cualquier proceso local controlaría el navegador.

## Qué cambiar
1. **Emisor** (`src/mcp/preview.ts`, clase `PreviewSession`; lógica en un archivo nuevo `src/preview/live-source.ts`). Al abrir la pestaña principal
   (`launch`), conecta un WebSocket a `ws://127.0.0.1:<dashboardPort>/api/preview-live?role=source&session=<id>` con las cabeceras `x-orchestos-token` y
   `x-orchestos-project-id` (como `src/preview/port-owner.ts`). Con `context.newCDPSession(page)`: `Page.startScreencast` `{format:'jpeg', quality:60,
   maxWidth:1280, maxHeight:800, everyNthFrame:2}`, un `screencastFrameAck` por fotograma, y manda el JPEG como binario.
   - **Bajo demanda:** solo emite mientras el dashboard diga que hay quien mire (`{"watching":true|false}`).
   - Si el envío se atrasa (`bufferedAmount` > 1 MB) descarta el fotograma. Manda `{"url":...}` cuando cambia la página principal.
   - Solo la pestaña principal; las de `openExtra` (capturas a varios anchos) no se emiten.
   - **Nunca** retrasa ni hace fallar una herramienta: sin dashboard, sin sesión o con el socket caído, todo sigue como hoy. `close()` lo cierra todo.
2. **Argumentos:** `--preview-session <id>` en `src/mcp/adapters.ts`, `src/mcp/server.ts` y `src/run/executors/external.ts`, junto a `--preview-owner`. No reutilizar
   `--session`: ese autoriza `verify_project`. En `src/dashboard/handlers/chat.ts` se pasa siempre que haya preview y sesión; también al `PreviewSession` del
   motor API (`chat.ts:~2383`), que corre dentro del dashboard. Las tareas no emiten.
3. **Dashboard** (`src/dashboard/preview-live.ts` nuevo; ruta en el `upgrade` y en `websocket` de `server.ts`, con la misma comprobación de token, Host y Origin
   que la terminal). Un registro por proyecto + sesión: una fuente y N visores. Reenvía binarios y el último `url`; guarda en memoria **solo el último
   fotograma** para quien entra tarde; nada a disco. Una fuente nueva reemplaza a la anterior. Avisa a la fuente al entrar el primer visor y al salir el último. Al
   caer la fuente manda `{"live":false}`. La sesión debe pertenecer al proyecto; un visor no puede hacer de fuente. Fotograma > 2 MB: se descarta.
4. **Panel** (`DevPreviewPanel.tsx`; vista en un componente nuevo `AgentLiveView.tsx`). Con el panel Browser visible y una sesión Dev activa, abre el socket
   de visor. Al llegar el primer fotograma, la vista en vivo **cubre** el iframe (no lo desmonta: la página del usuario conserva scroll y estado); `live:false` la
   quita. `<canvas>` o `<img>` con `object-fit: contain`; los eventos no llegan a la página. La barra muestra la dirección del agente, sin editar, y una etiqueta
   `Live` con el estilo de las etiquetas vecinas. Seleccionar y dibujar quedan desactivados mientras dura. Panel oculto o pestaña del navegador oculta → cierra el socket.

## No tocar
Las 8 herramientas `preview_*` (nombres, descripciones, resultados), los límites de direcciones, `src/preview/proxy.ts`, el picker, `verify-web`. No abrir el panel
ni cambiar de pestaña por el usuario. Sin dependencias nuevas. No tocar `PLAN.md` ni commitear.

## Cómo se verifica
- Tests: registro (visor tardío recibe el último fotograma; otra sesión u otro proyecto no recibe nada; `watching` pasa a true y false; fuente nueva reemplaza; sin
  token se rechaza) y emisor con página y socket falsos (no emite sin visor; socket caído no rompe `call`; `close()` limpia).
- `bun test src/mcp src/preview src/dashboard`, `bunx tsc --noEmit`, `bun run lint`.
- **Meta medible (la corre el cerebro, en vivo):** agente real en Dev con Browser abierto; la vista aparece en < 1 s desde su primera navegación, se ve un scroll suyo,
  y al terminar vuelve la página del usuario con su scroll intacto. `preview_navigate` y `preview_screenshot` tardan lo mismo con y sin visor (±10 %).
