# VIS.5 — El Browser abre sitios externos

Rol: `criterio-alt` (Codex al 95 % de cupo, 2026-12-10). Decisión de Carlos (12-10): proxy + aviso.

## Por qué

El panel Browser (`src/dashboard/app/src/components/dev/DevPreviewPanel.tsx`) es un iframe. Para direcciones
locales pide un proxy (`:245-268` → `/api/projects/:id/preview-proxy`) que quita `X-Frame-Options` y
`frame-ancestors` (`src/preview/proxy.ts:66-79`) e inyecta el selector (`:80-87`). Para las externas el handler
devuelve 400 (`src/dashboard/handlers/previews.ts:13-14`, `localPreviewUrl`), el `catch` lo calla y el iframe usa
la URL directa (`DevPreviewPanel.tsx:659`, `src={proxyUrl ?? url}`): GitHub y Google quedan en blanco. Reproducido
en vivo: `github.com`, `google.com` en blanco; `example.com` y `localhost` se ven. El aviso "The agent can only open
localhost URLs" (`DevPreviewPanel.tsx:508-510`) no explica nada a quien mira.

## Qué cambiar

1. **`src/preview/proxy.ts`**
   - `startPreviewProxy(target, { external })`: con `external: true` acepta cualquier `http:`/`https:` (usar
     `normalizePreviewUrl` o equivalente del lado servidor; nada de `file:`, `data:`, etc.). Sin la opción, igual que
     hoy (solo local).
   - En modo externo, además de lo actual:
     - cabeceras hacia el upstream: `origin` y `referer` reescritos al origen del upstream; sin `cookie` del proxy
       que no sea del upstream (basta con reenviar las que ya vienen: el iframe tiene su propio origen);
     - respuesta: quitar `content-security-policy` y `content-security-policy-report-only` completas (el selector
       inyectado y las peticiones relativas por `http://127.0.0.1` chocan con `script-src`/`upgrade-insecure-requests`);
       quitar `strict-transport-security`; en `set-cookie`, quitar `Domain=`, `Secure` y `SameSite=None` para que la
       cookie quede en el origen del proxy;
     - redirecciones 3xx con `Location` del mismo origen del upstream → reescribir a la ruta en el proxy; a otro
       origen → dejar pasar (el panel muestra el aviso de abajo si queda en blanco);
     - HTML: antes del `<script src="/__orchestos/picker.js">`, inyectar
       `<script>window.__orchestosUpstream=<JSON del origen>;</script>`.
   - `projectPreviewProxy(projectId, target, { external })` igual: un proxy por proyecto, se reemplaza si cambia el
     destino o el modo.
2. **`src/preview/picker.ts`**: si `window.__orchestosUpstream` existe, en `click` (fase de captura, sin modo
   selector activo) sobre `a[href]` cuyo origen sea ese upstream y sin `target=_blank` → `preventDefault` y
   `location.assign(<misma ruta+query+hash en location.origin>)`. Así la navegación dentro del sitio sigue en el
   proxy. Lo demás del picker no cambia.
3. **`src/dashboard/handlers/previews.ts` `handleApiPreviewProxy`**: si `localPreviewUrl(target)` → como hoy. Si
   no, y es `http(s)` válido: resolver redirecciones antes de abrir el proxy (`fetch(target, { redirect: 'follow',
   method: 'GET' })` con tope de 10 s; usar `response.url` final) y abrir `projectPreviewProxy(id, final, { external:
   true })`; responder `{ url, target: final }`. Upstream inalcanzable o tope vencido → 502
   `{ error: 'unreachable' }`. `handleApiPreviewUrl` (la URL que ve el agente) no cambia: sigue solo local.
4. **`DevPreviewPanel.tsx`**
   - Si la respuesta trae `target` distinto de `url` (p. ej. `google.com` → `www.google.com`), la dirección pasa a
     `target` sin volver a pedir el proxy en bucle.
   - El iframe ya no usa nunca la URL externa directa: `src={proxyUrl ?? (localPreviewUrl(url) ? url : undefined)}`
     (sin proxy externo, nada que mostrar todavía).
   - Para destino externo, el iframe lleva `sandbox="allow-scripts allow-same-origin allow-forms allow-popups
     allow-modals allow-downloads"` (sin `allow-top-navigation`: un script anti-marco no saca al dashboard). Locales,
     sin cambios.
   - Aviso de una línea, mismo estilo que el `status` actual (`:505-507`), en lugar de "The agent can only open
     localhost URLs": si el proxy externo responde error → `<host> no carga aquí` + botón **Open in browser** (el mismo
     `window.open` del menú, `:637-640`). Si el proxy carga, sin aviso. Texto en inglés como el resto del panel:
     `<host> can't load here` / `Open in browser`. Borrar el aviso del agente (ya lo dice el MCP cuando importa).

## Qué no tocar

`src/mcp/preview.ts` y `localPreviewUrl` (el agente sigue solo local), `handleApiPreviewUrl`, el modo local del
proxy (comportamiento idéntico: los tests actuales de `proxy.test.ts` pasan sin cambios), `styles.css` (sin CSS
nuevo: clases como las vecinas).

## Tests

- `src/preview/proxy.test.ts`: upstream de prueba con `Bun.serve` tratado como externo (`external: true`): quita
  CSP completa, XFO y HSTS; `set-cookie` sin `Domain`/`Secure`; 302 a mismo origen → `Location` del proxy; 302 a
  otro origen intacto; `origin`/`referer` llegan reescritos; HTML trae `__orchestosUpstream` antes del picker. El
  test "proxy rejects nonlocal targets" sigue valiendo sin la opción.
- `src/dashboard/handlers/previews*.test.ts`: externo válido → 200 con `target` final tras redirección; inalcanzable
  → 502; `javascript:`/`file:` → 400; local → como hoy.
- `src/preview/picker.test.ts`: con `__orchestosUpstream`, un clic en enlace absoluto del upstream navega a la ruta
  del proxy; con selector activo no; `target=_blank` no.
- Cada test nuevo se ve fallar contra el código actual.

## Verificación (la corre el cerebro)

- `bun run typecheck`; tests tocados; `bun run test:coverage` 0 fail; `ui:gate smoke dev-terminal`.
- En vivo (Playwright, HOME temporal + Vite, como `/tmp/vis3-live/browser-url.mjs`): `https://github.com`,
  `google.com` y `https://example.com` muestran contenido en el iframe (texto del body no vacío, captura);
  `localhost` igual que hoy; un enlace interno de GitHub navega y la dirección lo sigue; el selector marca un
  elemento de GitHub; un host inexistente (`https://no-existe.invalid`) → aviso + Open in browser. Capturas y
  `result.json` en `docs/done/evidence/VIS.5/`.
