# VIS.4.6 — Opciones del Browser y dirección sincronizada

Carlos (12-09) aprobó este conjunto: Orca tiene más opciones, pero nuestro Browser es un iframe por el proxy
(`src/preview/proxy.ts`), no un webview, así que DevTools, cookies, perfiles e historial no aplican. Archivos:
`src/dashboard/app/src/components/dev/DevPreviewPanel.tsx` y `src/preview/picker.ts` (el script inyectado en la
página; recibe mensajes del padre en su listener de `message`, donde ya están `orchestos:capture`, `orchestos:nav`,
`orchestos:picker-selected` y `orchestos:picker`).

## Qué cambiar

1. **Menú ⋯** — en el header (`DevPreviewPanel.tsx:365`), el botón "Open in browser" (l.465) se reemplaza por un
   botón `MoreHorizontal` (lucide, `w-3.5 h-3.5`, mismo estilo que los botones vecinos, `aria-label="Browser options"`)
   que abre un popover propio (estilo de los vecinos: `absolute right-0 top-full mt-1.5 rounded-control bg-app-surface
   border border-app shadow-2xl p-1 z-50 text-xs`; `Esc`, clic fuera y blur de la ventana lo cierran, como el menú de
   agentes de este mismo archivo). Filas (`flex w-full items-center gap-2 rounded-control px-2 py-1
   hover:bg-app-elevated`):
   - **Zoom**: etiqueta + botones `−` / porcentaje / `+` en la misma fila; pasos 50, 67, 75, 80, 90, 100, 110, 125,
     150, 175, 200 %. Clic en el porcentaje vuelve a 100 %.
   - **Viewport**: separador y una fila por opción con `Check` en la activa: `Default` (ocupa el panel, como hoy) y
     los presets de Orca: Mobile S 320×568, Mobile M 375×667, Mobile L 425×812, Tablet 768×1024, Laptop 1024×768,
     Laptop L 1440×900, Desktop 1920×1080.
   - Separador, **Hard reload**, **Copy URL**, **Open in browser** (la acción que tenía el botón quitado).
   - Zoom y viewport se guardan por proyecto en `localStorage` (clave junto a `previewUrlKey`, `preview-url.ts`).
2. **Zoom** — el padre manda `{ type: 'orchestos:zoom', factor }` a la página al cambiarlo y en cada `load` del
   iframe (el handler `loaded` de l.482); `picker.ts` aplica `document.documentElement.style.zoom = String(factor)`.
   Validar `factor` numérico entre 0.25 y 3.
3. **Viewport** — con un preset, el iframe toma ese ancho y alto en px dentro de un contenedor `overflow-auto` con
   fondo `bg-app-bg` y el iframe centrado horizontalmente; si el preset es más ancho que el panel, se ve con scroll
   (sin escalar). `Default` = comportamiento actual. Las marcas del picker y la captura siguen funcionando (viven
   dentro de la página).
4. **Hard reload** — el padre manda `{ type: 'orchestos:hard-reload' }`; `picker.ts` borra la Cache Storage de la
   página (`caches.keys()` → `caches.delete`), da de baja sus service workers
   (`navigator.serviceWorker?.getRegistrations()` → `unregister`) y hace `location.reload()`. Sin `caches` o sin
   service workers, solo recarga.
5. **Dirección sincronizada** — `picker.ts` avisa al padre `{ type: 'orchestos:location', href }` al cargar, en
   `popstate` y `hashchange`, y tras `history.pushState` / `replaceState` (envolverlos). El padre valida origen y
   fuente como en `previewShot` (l.10), traduce el origen del proxy al real (igual que hace con `element.url` en el
   receptor de `orchestos:pick`) y actualiza `input` **sin** cambiar `url` (no recarga el iframe) y solo si el input no
   tiene el foco. "Copy URL" y "Open in browser" usan esa dirección actual.

## Qué no tocar

- El proxy, el selector y su bandeja (VIS.4.1, 4.3, 4.4), VIS.3, atrás/adelante/recargar.
- `styles.css`: no sube; clases Tailwind copiadas de vecinos. Sin textos explicativos.

## Cómo se verifica

- Tests (`picker.test.ts`, `DevPreviewPanel.test.tsx` o funciones puras nuevas): pasos de zoom (bordes 50/200, vuelta a
  100), validación de `factor`, traducción de la URL del proxy a la real, `orchestos:location` ignorado con otro
  origen o fuente.
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (cerebro): HOME temporal + Vite: menú abierto (captura), zoom 150 % aplicado y persistido tras recargar,
  Mobile M → iframe 375 px, enlace interno → la dirección cambia a `/about.html`, Copy URL copia la real.
