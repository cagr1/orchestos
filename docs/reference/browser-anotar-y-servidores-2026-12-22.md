# Dibujar en el Browser, servidores de todos los proyectos, hover y escribir: cómo lo hacen otros

Investigado 12-22 a pedido de Carlos, antes de pasar las ideas a `PLAN.md`. Código leído en `main` ese día (Orca y T3 Code: MIT).
Continúa `docs/done/specs/VIS-referencias.md`.

## 1. Dibujar
| | Orca | T3 Code |
|---|---|---|
| Sobre qué | captura congelada (`webview.capturePage()`, Electron) | la página viva, capa inyectada |
| Herramientas | lápiz, resaltador, flecha, rectángulo, elipse, texto, borrador | seleccionar, marcar zona, dibujar, borrar |
| Estilo | 7 colores, 3 grosores, 5 tamaños de letra | sin revisar |
| Deshacer | sí, rehacer y borrar todo; `Esc` sale | sin revisar |
| Al agente | PNG con los trazos, al portapapeles; sin selectores | elementos, zonas, trazos, comentario y recorte PNG |
| Código | `browser-pane/annotate/{drawing,capture,markup-tools}` | `apps/desktop/src/preview/{PickPreload,AnnotationStroke,PickTarget}.ts` |

- **Cursor:** Design Mode (`Cmd+Shift+D`) dibuja y selecciona zonas; las formas constan solo en fuentes secundarias; envío interno sin verificar.
- **Codex app:** "Annotate" sobre elemento o zona con comentario; sin lápiz documentado.
- **Claude Code Desktop:** sus docs solo describen seleccionar elemento (`Cmd+Shift+S`). Lápiz, formas y texto: **no encontrados**; Carlos dice
  haberlos visto.

### Lo que medimos en `prueba6c` (Chromium, 1000×700)
- Nuestra captura (`domToPng`, `src/preview/picker.ts`) sobre la pantalla entera **no sirve de fondo**: a 30 % de la página se colgó
  > 20 s; a 55 % perdió plato, hojas y textos. Playwright la sacó bien en 0,2–0,5 s con la página ya abierta.
- La figura dorada no se selecciona porque tiene `pointer-events: none`. Anulándolo un instante, `elementsFromPoint` la encuentra, pero
  encima está `div.grain`, que cubre toda la pantalla: hay que poder bajar de capa. Orca recorre el DOM con las flechas.

### Propuesta
1. **Selector que alcanza todo** (chico; resuelve la figura dorada sin dibujar): anular `pointer-events` al apuntar, saltar capas vacías a
   pantalla completa y flechas ↑/↓ para cambiar de capa.
2. **Dibujo sobre la página viva, como T3**: OrchestOS corre en un navegador y no tiene `capturePage`. Capa en el picker ya inyectado; lápiz,
   flecha, rectángulo, texto, borrador; un color; deshacer y `Esc`. Trazos en coordenadas de la página.
3. **Al agente**: imagen con los trazos + elementos bajo cada trazo (selector, HTML) + texto + URL, ancho y scroll, en el mismo bloque "Design
   feedback". La imagen la saca Playwright en el servidor con la misma dirección, ancho y scroll.
4. **Primer paso, antes de construir:** comprobar que esa captura coincide con lo que ve el usuario en páginas con scroll animado o estado
   propio (menú abierto, sesión). Si no coincide, probar la captura de pestaña del navegador, que pide permiso. Ninguna de las dos está probada.

## 2. Servidores de todos los proyectos
- **Orca** tiene el mismo botón en la barra inferior (`status-bar/host-connections/PortsStatusSegment.tsx`): agrupa por workspace y pone los
  puertos ajenos en una sección "External" plegada. Fila: abrir, copiar, parar, ir al workspace.
- **Al parar** vuelve a comprobar que el proceso sigue siendo de ese workspace, y nunca se mata a sí misma ni a un puerto externo
  (`src/main/ports/workspace-port-ownership.ts`, `killWorkspacePort`).
- **Claude Code Desktop:** menú "Dev servers" con arrancar, parar y parar todos.
- VS Code no agrega proyectos; Conductor, Cursor, Codex, T3 y Superset: sin documentación encontrada.

**Propuesta:** el mismo popover, agrupado por proyecto con el actual primero; Open, Logs y Stop por fila; Open de otro proyecto cambia a él. Solo
los que lanzó OrchestOS, que ya están en `dev-processes.ts` con su proyecto. Externos: después, junto a "Servidores huérfanos".

## 3. Hover y escribir (USO.107)
- **Playwright MCP:** `browser_hover({target})`, `browser_type({target,text})`, `browser_press_key({key})`, `browser_fill_form({fields})`; `target` es una
  referencia del árbol de accesibilidad o un selector. **Chrome DevTools MCP:** `hover`, `fill`, `fill_form`, `press_key`, por `uid`.
- Ninguno documenta límites para contraseñas o sitios externos.

**Propuesta:** `preview_hover({selector|text})` y `preview_type({selector, text, submit?})`, iguales a `preview_click`, y solo en el preview local
como `preview_evaluate`. `preview_resize` sobra: el ancho ya va en navegar y capturar.
