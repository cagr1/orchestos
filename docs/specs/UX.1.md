# UX.1 — Un solo reparto de espacio en Dev

Contrato visual y números: `docs/specs/UX.md` § 01 (GO de Carlos 12-15); este archivo solo fija el corte y el dónde.
Rol: `criterio`. Una parte por delegación, en este orden; no commitear. Rutas relativas a `src/dashboard/app/src/`.

## Estado actual (verificado 12-16)
- Anchos: `common/ResizableAside.tsx:26-51` guarda cada uno en `localStorage` por su cuenta:
  `orchestos-aside-left-width-v2` (nav, `layout/ShellSidebar.tsx:136`, publica `--nav-width`),
  `orchestos-aside-right-width-v2` (inspector, `dev/OrcaRightInspector.tsx:521`, publica `--inspector-width` en
  `document.documentElement`, `ResizableAside.tsx:95`), `orchestos-dev-browser-width` (Browser, `App.tsx:3081`).
  Límites 200–420 izq., 280–640 der. (`ResizableAside.tsx:3`). `layout/ShellHeader.tsx:166` lee `--inspector-width`.
- Inspector con pestañas Files/Diff/History (`OrcaRightInspector.tsx:181,532-578`): se desmontan al cambiar.
  Browser (`DevPreviewPanel`, `App.tsx:3068-3090`) es otro panel; Terminal abre una pestaña de sesión
  (`ShellHeader.tsx:79`, `App.tsx:2684`). La nav se pliega por estado (`App.tsx:245`, `layout/SlidePane.tsx`), sin
  breakpoints.
- `src/preview/proxy.ts:159` devuelve `Preview target unavailable` en texto plano con 502.

## UX.1a — Geometría única
- Un hook/módulo de geometría en el contenedor de Dev (p. ej. `layout/useDevGeometry.ts`) es la única fuente de
  anchos de nav, hilo y columna derecha; cabecera y cuerpo leen de él (variables CSS en el contenedor, no en
  `documentElement`). Migrar las claves viejas una vez (leerlas si no hay preferencia nueva) y dejar de escribirlas.
- Reparto y breakpoints exactamente como `UX.md` § 01 (256/200, 420, 360, 780, 980, 46 % con límites, preferencia
  manual que vuelve al crecer, ancho efectivo vs. guardado). Función pura `computeDevLayout(viewport, prefs)` con
  tests de tabla: 1440, 1280, 1024 (256/672 → 244/420/360), 979, 780, 779, y vuelta a 1440 (256/512/672).
- Separador (`ResizableAside.tsx:96` como base de interacción): línea 1 px, zona 10 px, también en la cabecera;
  pointer capture (soltar sobre el iframe no lo recarga ni pierde el arrastre); Escape revierte; doble clic
  restablece; flechas 8 px, Mayús 32; `role="separator"` con `aria-valuenow/min/max`.
- Ampliado/Split: en ampliado sin divisor inactivo y con acceso de vuelta a Split; al cerrar Browser, restaurar el
  inspector anterior y el foco.
- No tocar: contenido de Browser, Terminal y Archivos; el selector (UX.1b).

## UX.1b — Selector de herramientas solo con iconos
- Columna derecha con una herramienta activa: Browser (globo), Terminal (terminal con cursor), Archivos (carpeta),
  en ese orden; sin rótulos ni pestaña Browser duplicada en el chat. Detalle visual, a11y (tablist, flechas,
  Inicio/Fin, tooltip 400 ms) y movimiento: `UX.md` § 01 "Selector del panel derecho".
- Las tres quedan montadas y se ocultan (no se desmontan): terminal en ejecución, carpeta expandida, scroll,
  historial e iframe se conservan, por proyecto. Archivos conserva sus subpestañas Files/Diff/History y los accesos
  a cambios. La barra de URL es solo de Browser.
- Test: cambiar Browser → Terminal → Archivos → Browser no desmonta (contador de montajes / mismo nodo iframe).

## UX.1c — Destino caído: superficie "Unavailable"
- `src/preview/proxy.ts:159`: respuesta distinguible por la UI (cabecera propia o JSON en una ruta de estado), sin
  romper a quien consume el 502. La UI no lee el DOM de la página para inferir la caída.
- `dev/DevPreviewPanel.tsx`: superficie del tema con el destino visible en la URL, "Unavailable" y "Retry"; si hay
  servidor configurado y parado, "Start" con el flujo existente `actOnServer('start')` (`DevPreviewPanel.tsx:1140`,
  USO.106), deshabilitado mientras arranca; conserva logs y la URL pedida.

## Verificación (cada parte)
`bunx tsc --noEmit && bunx tsc -p src/dashboard/app/tsconfig.json --noEmit`, `bunx biome check` de lo tocado,
`bun test` de los tests tocados y nuevos. Informe con archivos:línea y lo no verificado. El gate visual en vivo de
`UX.md` § 01 (anchos, arrastre sobre iframe, 125 %, cargas del iframe) lo corre el cerebro.
