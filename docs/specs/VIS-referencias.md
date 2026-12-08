# VIS — referencias: señalar en el navegador y mandarlo al agente

Investigado 2026-12-08 (rol investigar, Sonnet). Insumo de VIS.1–VIS.3; se archiva al cerrar VIS.3.

**Resumen:** Orca y Claude Desktop mandan al agente HTML, estilos computados y captura recortada. Solo Orca documenta archivo y línea de origen, y solo cuando hay source map. En el arranque del servidor, Claude lo gestiona con `.claude/launch.json`; en Orca no encontré que lo arranque.
## Orca ([stablyai/orca](https://github.com/stablyai/orca))
**Servidor de desarrollo**
- No encontré que lo arranque. El usuario o el agente lo levantan en una terminal (inferencia, no verificado).
- Detecta puertos en escucha y abre `localhost:<puerto>` ([PR #24856](https://github.com/stablyai/orca/pull/24856), [PR #21807](https://github.com/stablyai/orca/pull/21807)).
**Flujo** ([docs Design Mode](https://orca.dev/docs/browser/design-mode))
1. En el navegador integrado se pulsa **Annotate**, **Grab page element** o **Draw on screenshot**. Las teclas `A`, `G` y `D` cambian de herramienta y `Esc` sale.
2. Al pasar el cursor se resalta el elemento.
3. El clic envía el contexto a la terminal del agente activo como un adjunto, y el usuario describe el cambio.
4. Las anotaciones se acumulan en una bandeja, persisten entre recargas y se borran cuando el agente las recibe.
5. El agente edita, hay hot-reload y se vuelve a hacer clic para comprobar.
**Payload**
- HTML, CSS computado, captura recortada y archivo:línea si hay source map en modo dev ([docs](https://orca.dev/docs/browser/design-mode)).
- El selector CSS aparece en el [README](https://github.com/stablyai/orca), que describe "copiar y pegar" en el chat.
- Esquema y nombres de campos: **no verificado**.
**Límites**
- Una anotación tiene un solo elemento ([issue #15333](https://github.com/stablyai/orca/issues/15333)).
- Hay un bug reportado: las herramientas faltan en pestañas de workspace normales ([#36154](https://github.com/stablyai/orca/issues/36154)).
- Atajo global para Annotate reasignable en Settings → Shortcuts, y atajos `C`/`S` para copiar y capturar: vistos solo en el resumen del buscador, **no verificados**.
## Claude Code Desktop ([docs](https://code.claude.com/docs/en/desktop))
**Servidor de desarrollo**
- Claude detecta el proyecto, crea `.claude/launch.json` en la raíz de la carpeta de la sesión y arranca el servidor.
- Campos: `version`, `autoVerify` y `configurations[]` con `name`, `runtimeExecutable`, `runtimeArgs`, `port` (3000 por defecto), `cwd`, `env`, `autoPort`, `program`, `args`, `url`.
- Con `autoPort: true` busca un puerto libre y lo pasa en `PORT`; con `false` falla.
- Se arranca y para desde el menú **Dev servers**.
- `autoVerify` viene activado: tras editar toma capturas y revisa errores.
- En sesiones SSH no están las herramientas del navegador.
**Flujo**
1. `Cmd+Shift+B` abre el panel Browser.
2. `Cmd+Shift+S` activa la selección de elemento (en Windows, `Ctrl`).
3. Se hace clic y el elemento se adjunta al prompt.
**Payload** (las docs que leí no lo describen; sale de issues de usuarios)
- Un bloque `<launch-selected-element>` con tag, ruta DOM, JSON de estilos computados, outerHTML, elementos hermanos y captura ([#110435](https://github.com/anthropics/claude-code/issues/110435)).
- [#103815](https://github.com/anthropics/claude-code/issues/103815) habla de unos 17 valores computados y dice que faltan la hoja de origen, las reglas heredadas, las variables CSS y la URL. Difiere de #110435 en el tamaño del volcado.
- Ruta del archivo fuente: no aparece en ninguno. Nombre de componente React: **no verificado**.
**UI:** un artículo dice que se inserta una etiqueta tipo `<App />` en el input ([Zenn](https://zenn.dev/junko_ai/articles/99f6eb7958cd30?locale=en)), **no verificado**. No leí el último tercio de la página de docs.
## Otros
- **Cursor Design Mode:** envía XPath, componente, atributos, estilos computados, props del fiber y captura; permite multiselección, dibujo y voz ([blog](https://cursor.com/blog/design-mode)). El atajo `Cmd+Shift+D` viene de terceros ([Learn Cursor](https://www.learncursor.dev/learn/cursor-agents/design-mode)).
- **Windsurf (hoy Devin Desktop):** el botón "Send element" inserta el elemento como `@mention` en el prompt; optimizado para Chromium ([docs](https://docs.devin.ai/desktop/previews.md)).
- **v0:** Design Mode sobre el Preview, con panel de estilos o prompt ([docs](https://v0.app/docs/design-mode)); `Option+D` visto solo en un espejo de las docs.
- **Lovable:** "Select elements" (tecla `S`), multiselección, y la selección se adjunta al mensaje ([docs](https://docs.lovable.dev/features/preview-toolbar)).
- **Bolt:** botón **Select** en el chat, edición visual por lotes y "Save changes" al código ([docs](https://support.bolt.new/building/visual-edits)).
El payload interno de v0, Lovable y Bolt: **no verificado**.
