# VIS.4.5 — El Browser como pestaña junto al chat

Carlos (12-09): el Browser aparece como pestaña en la barra de pestañas de Dev y, al abrirse, ocupa el panel derecho
junto al chat, que sigue visible. Cerrar la pestaña cierra el panel. El panel en sí (VIS.2.1: `ResizableAside` en
`src/dashboard/app/src/App.tsx:~2518`, `DevPreviewPanel`) no cambia.

## Qué cambiar

1. **Pestaña derivada, no estado nuevo** — `src/dashboard/app/src/components/dev/DevSessionTabs.tsx`. Nuevas props
   `browserOpen: boolean` y `onCloseBrowser: () => void`. Con `browserOpen`, después de las pestañas de
   `state.tabs` y antes del botón "New tab" (~l.270), se dibuja una pestaña más con el mismo marcado y clases que las
   demás (contenedor `group relative flex w-56 min-w-32 shrink …`, l.~152): icono `Globe` 14 px (lucide), título
   `Browser`, botón cerrar `X` con `aria-label="Close tab Browser"` que llama `onCloseBrowser`. Se dibuja siempre con
   el estilo de pestaña **activa** (está visible a la vez que la sesión), sin `onSelect`. No entra en `SessionTabs` ni
   en `localStorage` de pestañas: el estado abierto/cerrado ya vive en `devBrowsers` (`App.tsx:195`,
   `readDevBrowserState`).
2. **Cableado** — `App.tsx`, en `<DevSessionTabs` (~l.2380): `browserOpen={devBrowserOpen}` y
   `onCloseBrowser={handleOpenPreview}` solo si `devBrowserOpen` (el toggle de l.826 lo cierra).
3. Los accesos que ya abren el Browser siguen igual: botón Globe del header (`ShellHeader.tsx:~45`, `aria-pressed`) y
   "Browser" del lanzador de "+" (`AgentLauncher`, `onOpenBrowser`). Abrir por cualquiera hace aparecer la pestaña;
   cerrarla por cualquiera la quita.

## Qué no tocar

- `DevPreviewPanel.tsx`, `picker.ts`, `proxy.ts` (VIS.4.6 está en esos archivos).
- El ancho/redimensionado del panel, `browserInspectorTransition`, Chat (el Browser solo existe en Dev).
- `styles.css`: no sube.

## Cómo se verifica

- Test de `DevSessionTabs` (render a string o el patrón de sus tests actuales): con `browserOpen` aparece la pestaña
  "Browser" con su botón de cerrar; sin él, no; cerrar llama `onCloseBrowser`.
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (cerebro): abrir con el Globe del header → pestaña "Browser" en la barra y panel a la derecha con el chat
  visible; cerrar la pestaña → panel cerrado y Globe sin `aria-pressed`; recargar el dashboard conserva el estado.
