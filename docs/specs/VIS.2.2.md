# VIS.2.2 — Señalar un elemento en el navegador y mandarlo al chat

Rol: `criterio`. Escrito con `/effort medium` (2026-12-08). GO de Carlos el mismo día. Requiere VIS.2.1 cerrado
(navegador al lado de la sesión). Referencias: `docs/specs/VIS-referencias.md` (Orca Design Mode, Claude desktop
`launch-selected-element`, Lovable/Bolt "Select"). Formato del bloque: el que Carlos pegó el 12-08 desde su
herramienta de feedback (URL; por elemento: etiqueta y texto, `Selector`, `Text`, `Feedback`).

## Por qué

El dashboard (`127.0.0.1:4242`) no puede leer el DOM de un iframe servido por el dev server (otro origen). Orca y
Claude desktop lo resuelven con su propio navegador; OrchestOS es web, así que sirve la página a través de un proxy
propio que le agrega un script selector. El script habla con el dashboard por `postMessage` (funciona entre
orígenes).

## Diseño

### 1. Proxy — `src/preview/proxy.ts` (nuevo)

- `startPreviewProxy(target: string): Promise<{ url: string; stop(): void }>`: `Bun.serve` en `127.0.0.1`, puerto 0.
  `target` debe pasar `localPreviewUrl` (`src/preview/local-url.ts`); si no, error.
- HTTP: reenvía método, ruta, query, cabeceras (salvo `host`) y cuerpo a `target`, con `accept-encoding: identity`.
  - Respuesta `text/html`: inyecta `<script src="/__orchestos/picker.js"></script>` antes de `</head>` (si no hay,
    al principio del documento); quita `content-length` y `content-encoding`.
  - En toda respuesta: quita `x-frame-options` y la directiva `frame-ancestors` de `content-security-policy`
    (el iframe del dashboard es otro origen).
  - `GET /__orchestos/picker.js` lo sirve el proxy (ver §2), `content-type: text/javascript`, sin reenviar.
- WebSocket (HMR de Vite y similares): petición con `upgrade: websocket` → `server.upgrade(req, { headers })`
  devolviendo el `sec-websocket-protocol` pedido (Vite usa `vite-hmr`); en `open`, `new WebSocket(<target ws>+ruta,
  protocolos)`; mensajes en ambos sentidos (encolar los del cliente hasta que el destino abra); cerrar uno cierra el
  otro.
- Registro por proyecto en el dashboard: `GET /api/projects/:id/preview-proxy?target=<url>` → `{ url }`; reusa el
  proxy si el `target` es el mismo, si cambia para el anterior y abre otro. Se paran al cerrar el dashboard (mismo
  lugar donde `stopDevProcesses`).

### 2. Selector — `src/preview/picker.ts` (nuevo)

- Se empaqueta a JS con `Bun.build` la primera vez que se pide (memoizado en el proceso) y lo sirve el proxy.
- Funciones puras exportadas, testeables con objetos falsos (sin DOM en los tests):
  - `uniqueSelector(el, isUnique)`: `#id` si hay id; si no, desde el elemento hacia arriba `tag.clase1.clase2`
    (clases escapadas con la regla de `CSS.escape`, máximo 3) y `:nth-of-type(n)` si hay hermanos del mismo tag; se
    detiene en cuanto `isUnique(selector)` (inyectado; en el navegador, `querySelectorAll(...).length === 1`) o a los
    5 niveles. Une con ` > `.
  - `elementPayload(el, computed, href)`: `{ url, tag, selector, text, html, styles, rect }` — `text` = `innerText`
    recortado a 200; `html` = `outerHTML` recortado a 1500 con `…`; `styles` = estos computados: display, position,
    width, height, margin, padding, color, background-color, font-family, font-size, font-weight, line-height,
    border, border-radius, box-shadow, gap; `rect` redondeado.
- En el navegador (solo si `window.parent !== window`):
  - Mensaje del padre `{ type: 'orchestos:picker', on: boolean }` activa o apaga el modo.
  - Activo: un recuadro `position: fixed; pointer-events: none` (borde 2 px del color de acento del dashboard,
    `#6366f1`) y una etiqueta chica `tag.clase` siguen al elemento bajo el cursor; `click` en captura con
    `preventDefault` + `stopPropagation` → `parent.postMessage({ type: 'orchestos:pick', element }, '*')`; sigue
    activo (varias selecciones). `Esc` lo apaga y avisa `{ type: 'orchestos:picker-off' }`.

### 3. UI — `DevPreviewPanel.tsx` y `App.tsx`

- Con URL, el panel pide el proxy y el iframe carga la URL del proxy (misma ruta); el input sigue mostrando la URL
  real. Si el proxy falla, iframe a la URL real y el botón Select deshabilitado.
- Botón **Select** en la cabecera (icono `MousePointerClick`, tooltip "Select element", `aria-pressed`), junto a
  Reload. Alterna el modo con `postMessage` al iframe; `orchestos:picker-off` lo apaga. Recargar o cambiar de URL lo
  apaga.
- Mensajes `orchestos:pick` aceptados solo si `event.origin` es el del proxy y `event.source` es el iframe. La `url`
  del payload se reescribe al origen real.
- Bandeja al pie del panel (solo si hay elementos): por elemento, una fila con `<tag>` y el texto recortado a 40,
  un input de una línea (placeholder `What to change`) y `×`. Botón **Add to chat**: arma el bloque y lo agrega al
  final del borrador de la sesión activa con `writeComposerDraft` (`src/dashboard/app/src/lib/composer-drafts.ts`;
  `DevPreviewPanel` recibe `onAddToChat(block)` desde `App.tsx`, que conoce la sesión activa), vacía la bandeja,
  apaga el modo y enfoca el composer. Sin sesión activa, deshabilitado (tooltip `Open a session`).
- Bloque (exacto, en inglés como el resto de lo que lee el agente):

      ## Design feedback: <ruta de la página>

      **URL:** <url real>

      ### 1. <tag> "<texto recortado a 40>"
      **Selector:** `<selector>`
      **Text:** "<texto>"
      **Feedback:** <lo escrito, o "(none)">
      **Styles:** `<prop>: <valor>; …`
      **HTML:**
      ```html
      <html recortado a 600>
      ```

  Elementos numerados en el orden en que se eligieron.

## Qué no tocar

- Captura recortada (VIS.2.3), el servidor de VIS.1, `preview_*` del agente, `styles.css` (clases existentes; el
  recuadro del selector va con estilo en línea dentro del iframe).
- Umbrales de cobertura.

## Tests (rojos antes del cambio)

- Proxy (servidor de destino falso en el test): HTML con y sin `</head>` recibe el script una vez; CSS/JS pasan sin
  tocar; se quitan `x-frame-options` y `frame-ancestors`; `/__orchestos/picker.js` responde JS; `target` no local →
  error; un WebSocket con subprotocolo `vite-hmr` va y vuelve por el proxy.
- `uniqueSelector`: id; clases escapadas (`w-[18px]`); `nth-of-type`; corta al ser único; tope de 5 niveles.
- `elementPayload`: recortes de texto y HTML; solo las 16 propiedades.
- Armado del bloque: numeración, `(none)` sin feedback, URL real (no la del proxy).
- Ruta `/api/projects/:id/preview-proxy`: reusa con el mismo `target`, reemplaza con otro.

## Verificación

1. `bunx tsc --noEmit`, `tsc -p src/dashboard/app/tsconfig.json --noEmit`, `bun run lint`, `bun run test:coverage`.
2. En vivo (lo corre el cerebro, HOME temporal, Vite mínimo con un `<h1>` y un botón): Browser → Select → pasar el
   cursor resalta; clic en el `<h1>` y en el botón → 2 filas en la bandeja; escribir feedback; Add to chat → el
   composer tiene el bloque con los 2 elementos y la URL `localhost:5173`. Editar `index.html` en disco → el Preview
   se actualiza solo (HMR por el proxy). Capturas en `docs/done/evidence/VIS.2.2/`.
