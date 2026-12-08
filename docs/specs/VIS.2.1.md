# VIS.2.1 — El navegador al lado de la sesión

Rol: `criterio`. Escrito con `/effort medium` (2026-12-08). GO de Carlos el mismo día. Referencias:
`docs/specs/VIS-referencias.md` (Orca y Claude desktop muestran el navegador junto al agente, no en otra pestaña).
Sigue VIS.2.2 (señalar un elemento y mandarlo al chat): para señalar y escribir sin cambiar de pestaña, el navegador
tiene que estar al lado del chat.

## Por qué

Hoy el botón Browser de la barra de estado (`ShellStatusBar.tsx:258-273`, `handleOpenPreview` en `App.tsx:790`) abre
Preview como **pestaña** (`openPreviewTab`, `components/dev/session-tabs.ts:43`): al verla se deja de ver la sesión.

## Diseño

- Estado nuevo en `App.tsx`: `devBrowserOpen` por proyecto, persistido en `localStorage`
  (`orchestos-dev-browser-<projectId>`, `'1'`/ausente).
- Botón Browser (`onTogglePreview`) y `DevServersEntry.onOpen` (`App.tsx:2571-2579`): abren/cierran el panel en vez
  de `openPreviewTab`. `previewOpen` (`App.tsx:2601`) = `devBrowserOpen`. `onOpen` además fija la URL como hoy.
- Layout del área principal de Dev: fila con el contenido actual (sesión, terminal, archivo, diff) a la izquierda y,
  si `devBrowserOpen`, `DevPreviewPanel` a la derecha con un borde de arrastre.
  - Ancho redimensionable: extender `ResizableAside` (`components/common/ResizableAside.tsx`) con props opcionales
    `storageId` (clave de `localStorage`; por defecto la de hoy) y `limits` (`{ min, max, initial }`; por defecto
    `limits[side]`). Para el navegador: `side="right"`, `storageId="orchestos-dev-browser-width"`, `min 360`,
    `max 1400`, `initial` = la mitad del área (calcular al montar; si no se puede, 560). No tocar los valores de las
    asides existentes.
  - Al abrir el navegador, si el inspector derecho está abierto (`isRightInspectorOpen`, `App.tsx:2545`) se cierra y
    se recuerda; al cerrar el navegador se restaura ese estado. Si el usuario reabre el inspector con el navegador
    abierto, se respeta (no se vuelve a cerrar solo).
- Pestañas `preview` existentes: al restaurar las pestañas de un proyecto, una pestaña `preview` se descarta y
  `devBrowserOpen` queda `true`. `openPreviewTab` y el tipo `preview` se borran si quedan sin uso (incluida la rama
  `tab.type === 'preview'` de `App.tsx:2412-2425` y de `DevSessionTabs.tsx`); sus tests se ajustan.
- `DevPreviewPanel` se monta una vez por proyecto activo (`key={currentProject.id}` + `previewRevision` como hoy) y
  recibe `active={devBrowserOpen}`; VIS.1 sigue igual (arranca el servidor al activarse).
- Sin textos nuevos; el botón Browser sigue con su tooltip y `aria-pressed`.

## Qué no tocar

- `DevPreviewPanel` por dentro (VIS.1), el proxy y el selector (VIS.2.2), el modo Chat, `styles.css`.
- Umbrales de cobertura.

## Tests (rojos antes del cambio)

- `ResizableAside` con `storageId`/`limits`: usa y guarda su propia clave; sin props, la de hoy.
- Restaurar pestañas con una `preview` → sin esa pestaña y con el navegador abierto.
- Abrir el navegador con el inspector abierto lo cierra; cerrarlo lo restaura; con el inspector cerrado antes, sigue
  cerrado.

## Verificación

1. `bunx tsc --noEmit`, `tsc -p src/dashboard/app/tsconfig.json --noEmit`, `bun run lint`, `bun run test:coverage`.
2. En vivo (lo corre el cerebro, HOME temporal, Vite mínimo como VIS.1): Dev → sesión → Browser: la sesión y el
   composer siguen visibles a la izquierda y la web a la derecha; arrastrar el borde cambia el ancho y persiste al
   recargar; cerrar Browser restaura el inspector. Capturas en `docs/done/evidence/VIS.2.1/`.
