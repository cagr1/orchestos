# USO.113 — Pestañas en el Browser y partes de varias páginas en un mensaje

GO de Carlos, 2026-12-23: "trata de que se comporte así como lo hace Claude Desktop tal cual".
Caso: tengo varias páginas abiertas, quiero una parte de cada una y se las mando juntas al agente para acoplarlas en mi diseño.

## Referencias leídas (12-23)
- Claude Desktop (https://code.claude.com/docs/en/desktop.md): "tabbed browser", con cualquier sitio junto a la app en marcha; `Cmd+Shift+B`
  abre o cierra el Browser, `Cmd+Shift+S` señala un elemento. La documentación leída no dice cómo se ve el (+), si las pestañas vuelven
  al reabrir ni si junta varias partes. **Antes de codear: capturas de la app real** (barra de pestañas, (+), cierre, parte señalada en el mensaje).
- Orca (https://orca.dev/docs/browser/overview, https://orca.dev/docs/browser/design-mode): pestañas por worktree que se restauran al volver;
  los enlaces `window.open` abren pestaña; las notas se acumulan antes de enviarse. No aclara si junta las de varias páginas.
- Donde Claude Desktop no esté documentado ni se vea en captura, se sigue a Orca.

## Hoy (leído en el código, sin probar en vivo)
- `DevPreviewPanel.tsx` es una sola página: `url` (:233), un iframe (:1388), una clave `previewUrlKey(projectId)` (:234, :308, :536, :682, :689, :775; `App.tsx:3395`).
- Señalar tiene dos vías (`App.tsx:3195`):
  - Chat y Browser a la vez: las partes se acumulan en `selections` (:315), también al cambiar de URL, y van juntas con "Add to chat" (:926).
  - Browser ampliado: `browserPicks` guarda una por proyecto (`App.tsx:299`); la segunda reemplaza a la primera.
- El proxy ya admite sitios externos y 8 a la vez por proyecto; el noveno cierra el más viejo (`src/preview/proxy.ts:218`).

## Cambio
1. **Pestañas:** barra dentro del Browser con título o dominio, × y (+). Cambiar de pestaña no recarga la página ni pierde el scroll. Lista y
   pestaña activa por proyecto en `localStorage`; la clave vieja migra a la primera pestaña. `window.open` y `target=_blank` abren pestaña.
2. **Una página = un componente.** Por pestaña: URL, historial, iframe, zoom y viewport. Por proyecto: servidor, sitios recientes y partes señaladas.
3. **Partes acumuladas en las dos vías:** `browserPicks` pasa a lista. Miniatura, dominio y × por parte. Cambiar o cerrar la pestaña no las borra.
4. **Un envío:** `designFeedbackBlock` recibe todas, cada una con su URL real, y sus capturas.
5. **Atajos** de Claude Desktop, si no chocan con los existentes ni con los del navegador.

## Decidido
- Tope de 8 pestañas: el del proxy. En la octava, (+) queda deshabilitado; nunca se cierra una sola.
- La vista en vivo del agente (USO.66, `AgentLiveView`, :1450) sigue siendo una por panel, no por pestaña.
- Un servidor que arranca o se reinicia actúa sobre la pestaña que lo tenía; nunca cambia la URL de otra.

## No tocar
Terminal y Archivos con pestañas (siguen en `IDEAS.md`), sitios con inicio de sesión, geometría del panel (UX.1a), proxy salvo un fallo probado.

## Cómo se verifica
- Tests: migración de la clave vieja, tope, cerrar la activa, partes de tres dominios en un bloque, quitar una.
- `ui:gate` nuevo, rojo antes y verde después: tres pestañas, volver a la primera sin recarga, una parte de cada una, un mensaje con las tres. En las dos vías.
- Siguen verdes: `browser-pick-layers`, `browser-draw`, `ux1a-geometry`, `ux1b-tools`, `ux1c-unavailable`, `scripts/live/uso66-vista-viva.mjs`.
- En vivo: tres sitios reales y un turno real; el agente nombra las tres partes y su origen. Captura en claro y oscuro.
