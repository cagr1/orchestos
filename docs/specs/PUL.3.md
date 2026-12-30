# PUL.3 — Settings, pestaña por pestaña

Criterio: reordenar cada pestaña por lo que el usuario decide en ella no se reduce a copiar un patrón.

Carlos, 2026-12-30: "debes revisar cada 'tab' de settings". Inventario hecho sobre capturas completas del dashboard real. Requiere PUL.2.
Archivo principal: `src/dashboard/app/src/components/settings/OrchestSettingsView.tsx`. No commitear ni tocar `PLAN.md`/`NEXT.md`.

## Todas

- La etiqueta y su control quedan a ~900 px. Las pestañas de ajustes van en una columna de 760 px como máximo; Usage, Storage, Providers y Model routing, 1040 px.
- Un dato que solo repite el título de la página se quita.

## Una por una

| Pestaña | Qué se ve hoy | Cambio |
|---|---|---|
| General | Dos filas | Solo la columna |
| Appearance | El tema activo es un bloque gris; los demás no tienen borde; los círculos saltan 4 px; los colores del ejemplo no son los reales (`:1729`) | Cuatro tarjetas iguales con una miniatura de la app (barra lateral, panel, tarjeta, acento) pintada con los tokens reales del tema por `data-theme`; activa = borde de acento y marca. Reset solo si la escala no es la inicial |
| Keybindings | 18 filas y una columna When que dice App 11 veces; divisores más fuertes que en el resto; búsqueda sin icono | Grupos por contexto (App, Dev, Settings, Turn running) con título, sin columna When; divisores y campo de búsqueda comunes |
| Terminal | Font size, Line height y Scrollback parecen texto, no se ve que se editan | `SettingsStepper`; escribir el valor sigue siendo posible |
| Editor | Auto save y Word wrap usan segmentado Off/On y al lado hay interruptores | Interruptor en ambos (Auto save encendido = after delay). Expand folders deshabilitado va apagado, no azul a medias |
| Chat | Correcta | Solo base común |
| Browser | "Server –" no dice nada | Sin servidor, la fila no se muestra |
| Notifications | La cuarta fila repite el título y su botón es el más fuerte de la vista | Fila "Permission" con el estado; Test secundario y deshabilitado si está bloqueado |
| Providers | 15 CLIs que no están ocupan 3/4 de la vista en dos grupos con dos estilos; el logo de Kimi no se ve en oscuro | Installed arriba; un solo grupo "Available (15)" plegado, en rejilla compacta: logo, nombre, enlace de instalación. Arreglar el logo |
| Model routing | 5 tarjetas con 14 selectores a todo el ancho y 30 círculos de color; hueco en la rejilla | Una tabla: rol, agente, modelo, esfuerzo, color; una fila por rol. El color es un punto que abre la paleta. Título "Model routing" |
| API keys | "Save key" cuando aún no hay nada escrito; URL de Ollama separada de Ollama | "Add key"; la URL dentro de la fila de Ollama |
| Health | Cuatro View iguales, tres llevan a un cero | Valor a la derecha; View solo si hay algo que ver; las filas con pendientes primero y con su color |
| Usage | "DecJan" encimado; fila y leyenda "unknown" en cero; huecos bajo las tarjetas cortas | Ocultar el primer mes si no cabe; quitar agentes en cero; tarjetas de la misma fila con la misma altura |
| Storage | Mientras mide, dice "Free up 0 B" | El botón aparece cuando termina de medir y hay algo que liberar |
| Danger zone | "Reset OrchestOS" dos veces, y solo borra datos del proyecto activo | Una fila: "Reset <proyecto>", la consecuencia y el botón destructivo a la derecha |

## No tocar

Handlers, API, persistencia, `data-settings-anchor`, búsqueda de Settings, ni la confirmación de Reset. Las pestañas de proyecto son PUL.4 a PUL.6.

## Verificación

- `rg` de cada texto cambiado en `src/`, `scripts/ui-gate/` y tests; actualizar los flujos que lo asumen y nombrarlos en el reporte.
- `bun run typecheck`, `bun run lint` y tests de lo tocado, exit 0. Los `ui:gate` y las capturas los corre el cerebro.
- `scripts/ui-gate/flows/custom-cli.mjs:104` ya falla en master: sin roles asignados, Model routing arranca plegado y no hay `routing-executor`. Pulsar antes "Customize"
  (o su reemplazo), y revisar lo mismo en `providers.mjs:241`.
- Caso no cubierto: lo más simple, y anotarlo en el reporte.
