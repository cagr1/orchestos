# VIS.5.1 — Correcciones de VIS.5 (QA de Codex + prueba en vivo, 2026-12-10)

Rol: `criterio`. Va sobre el diff sin commitear de VIS.5 (Sonnet): no se descarta nada de ese diff; se corrige encima.
Spec original: `git show HEAD:docs/specs/VIS.5.md`.

## Qué cambiar

1. **Cookies (P1).** Las cookies del proxy viven en `127.0.0.1` y los puertos no las aíslan: lo que fija un sitio
   externo llega a otro proxy (reproducido por QA). En modo externo (`src/preview/proxy.ts`):
   - no reenviar `cookie` al upstream (`headers.delete('cookie')` junto a `origin`/`referer`, `:85-94`);
   - no devolver ningún `set-cookie` (borrar el bucle `:121-123` y `proxiedCookie` `:40-46`).
   Los sitios con login quedan sin sesión: es lo aceptado por Carlos ("pueden verse incompletos").
2. **Puerto en la dirección (P2).** `previewLocation` (`src/dashboard/app/src/components/dev/preview-url.ts:70-75`)
   copia `host` pero el puerto del proxy se queda: `https://github.com:45678/…`. Copiar `port` también
   (`location.port = real.port`). Revisar el mismo patrón en `DevPreviewPanel.tsx:323` y cualquier otro mapeo
   proxy→real (grep `\.host = `).
3. **Selecciones falsificadas (P2).** `DevPreviewPanel.tsx:305`: aceptar `orchestos:pick` solo con el selector activo
   (`selecting` vía ref para el listener). Con el selector apagado, se ignora.
4. **Redirección a otro origen (Google).** El handler resuelve redirecciones con `fetch` del servidor, pero el
   navegador recibe otra (`http://www.google.com/` → `https://www.google.com/?gws_rd=ssl`) que sale del proxy y
   vuelve a quedar bloqueada. En modo externo, un 3xx con `Location` de otro origen (`proxy.ts:124-136`) se responde
   `200 text/html` con una página mínima que hace
   `parent.postMessage({ type: 'orchestos:retarget', href: <URL absoluta> }, '*')`. El panel, para un mensaje con
   `event.source === iframe.contentWindow`, `event.origin === origen del proxy` y `href` http(s), pone la dirección
   en `href` y pide el proxy nuevo (el mismo camino que escribir la dirección y Enter). Sin bucle: si `href` ya es la
   dirección actual, nada.
5. **`https` por defecto.** Una dirección externa escrita sin esquema (`google.com`) se abre como `https://`
   (`normalizePreviewUrl`, `preview-url.ts:1-12`): las locales (`localhost:3000`, `127.0.0.1`, `*.localhost`)
   siguen con `http://`.

## Qué no tocar

El modo local del proxy (cookies y redirecciones locales como hoy), `src/mcp/preview.ts`, `localPreviewUrl`,
`handleApiPreviewUrl`, `styles.css`.

## Tests (cada uno se ve fallar contra el diff actual)

- `proxy.test.ts`: externo no reenvía `cookie` ni devuelve `set-cookie`; 3xx a otro origen → 200 HTML con
  `orchestos:retarget` y el `href` absoluto; local sigue reenviando cookies.
- `preview-url.test.ts`: `previewLocation` con destino sin puerto y proxy con puerto → sin puerto;
  `normalizePreviewUrl('google.com')` → `https://google.com/`, `normalizePreviewUrl('localhost:3000')` → `http://…`.
- Panel: `orchestos:pick` con selector apagado no entra a la bandeja (test del handler de mensajes, o extraer la
  decisión a una función pura en `preview-url.ts` y probarla ahí).

## Verificación (la corre el cerebro)

`bun run typecheck`; tests tocados; `test:coverage`; en vivo `node /tmp/vis3-live/vis5.mjs <repo> <out>`:
`google.com` con texto en el iframe y dirección `https://www.google.com/…`; la dirección tras un enlace de GitHub sin
puerto.
