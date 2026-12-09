# VIS.4.3 + VIS.4.4 — Bandeja flotante y elegir a qué agente mandar

Pedido de Carlos (12-09). Los dos tocan la bandeja de `src/dashboard/app/src/components/dev/DevPreviewPanel.tsx`.

## VIS.4.3 — Bandeja flotante

Hoy (`DevPreviewPanel.tsx`, bloque `{selections.length > 0 && (` ~l.446) la bandeja es una franja `shrink-0
border-t` bajo el iframe: achica la página.

- La bandeja pasa a una tarjeta **flotante sobre el iframe**: el `<section>` raíz (~l.305) suma `relative`; la
  tarjeta va `absolute bottom-3 right-3 left-3` con `max-w-[420px] ml-auto` (alineada a la derecha), `max-h-60
  overflow-auto`, y el estilo de los popovers vecinos (`rounded-control bg-app-surface border border-app shadow-2xl
  p-3`, como `components/layout/CliUpdatesEntry.tsx:147`). El iframe vuelve a ocupar todo el alto.
- Filas: mismo contenido (miniatura, `<tag> texto`, input "What to change", quitar). Quitar pasa de `×` texto a
  icono `X` de lucide 14 px con el estilo de los botones del header (`p-1 rounded-control text-app-muted
  hover:text-app hover:bg-app-elevated`), conservando `aria-label`.
- Sin título ni texto explicativo nuevo.

## VIS.4.4 — Elegir el agente

Hoy `App.tsx:~2526` pasa `onAddToChat` solo si hay `activeAgentId` y siempre escribe en ese agente.

- `DevPreviewPanel` recibe `targets: { id: string; name: string; agent: string }[]` (las pestañas `type ===
  'session'` del proyecto, en el orden de `activeDevTabs.tabs`, con `name`/`agent` de `currentProject.agents`, igual
  que `DevSessionTabs.tsx:140-150`) y `activeTargetId: string | null`. `onAddToChat(block, images, targetId)`.
- Con 0 sesiones: botón deshabilitado con tooltip "Open a session" (como hoy). Con 1: el botón "Add to chat" como
  hoy, manda a esa. Con 2 o más: botón partido — "Add to chat" manda a la activa (o a la primera si la activa no es
  sesión) y un chevron abre un menú (popover propio, mismo estilo que arriba, `bottom-full`) con una fila por sesión:
  `ProviderLogo` 14 px (`components/common/ProviderLogos`) + nombre; la activa marcada con `Check`. Elegir una manda
  ahí. `Esc` y clic fuera cierran el menú.
- En `App.tsx`, el handler escribe el borrador y los archivos de `targetId` (`readComposerDraft`/`writeComposerDraft`/
  `queueComposerFiles` con ese id) y, si no es la pestaña activa, la activa con `selectDevTab(targetId)` antes del
  foco al textarea.

## Qué no tocar

- El formato del bloque (`design-feedback.ts`), el picker, VIS.3 (antes/después) y la barra del Browser.
- `styles.css`: no sube; clases Tailwind copiadas de vecinos.

## Cómo se verifica

- Tests unitarios: la lógica de destino como función pura (`addToChatTarget(targets, activeTargetId, chosen?)` → id
  o null) con 0/1/2 sesiones y activa no-sesión.
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (cerebro): HOME temporal + Vite, dos sesiones (Claude y Codex), señalar 1 elemento → tarjeta flotante con
  la página visible detrás; menú lista las dos; elegir la no activa → cambia de pestaña y el bloque está en su
  composer con el PNG adjunto.
