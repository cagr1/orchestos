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

## Criterios de las guías (leídas completas el 2026-12-30)

Fuentes: `rileycx/better-microcopy`, `gwevans/skills` (deslop-ui), `heydamir/unslop` (SKILL y signs); por README, `better-t3` y `unslop-anything`. Si chocan con las reglas del
proyecto, mandan las del proyecto. Unslop pide "modo pulido" para una pantalla ya diseñada: conservar tema, tipografía y orden, y corregir solo lo hallado.

- **Predecir lo que pasa** (microcopy): leer el handler; etiqueta = acción y objeto; restaurar solo la consecuencia que cambia la decisión. Nunca inventar un dato.
- **Texto secundario al tooltip**, no a una segunda línea fija (deslop). Un dato, una vez. Un término por concepto.
- **Un botón lleno por vista** (deslop). Las acciones destructivas de rutina son neutras hasta confirmar; en Danger zone sí van en rojo.
- **Sin bordes anidados ni un campo con borde en cada fila de tabla**: valor como texto con flecha; el borde sale al pasar y al enfocar. Es la forma de la tabla de Model routing.
- **Elegir no cambia el grosor de letra** (mueve la fila). `SettingsSegmented` lo hace hoy: mismo grosor siempre; se distingue por color y fondo.
- **Tarjeta de cifra = etiqueta, cifra, comparación** (unslop): fuera las mini barras de las cinco tarjetas de Usage; ya hay un gráfico principal debajo.
- Etiquetas en minúscula normal, sin versalitas ni espaciado; mono solo para comandos, rutas e IDs. Sin icono de destellos (`Sparkles`): otro de lucide.
- Un esqueleto que coincide con lo que carga; nunca un cero ni un vacío mientras se mide.
- Rejilla de 4 px; filas hermanas con la misma altura; el control junto a lo que cambia.

## Comunicar mejor: texto por texto

Comprobado en el handler. Lo marcado con (t) va en el tooltip de la etiqueta. Versión en español con la misma información donde la vista ya traduce.

| Hoy | Qué hace de verdad | Texto |
|---|---|---|
| I write code · Yes/No | Con No, cada tarea suma una revisión de seguridad (`src/run/harness.ts:2012`); ver también su uso en `App.tsx:231` | "Do you write code?" (t) "No adds a security review to every task" |
| Agent permissions · Yolo/Manual + dos frases | Las tareas que crea el chat corren solas o esperan aprobación | "Tasks created in chat" · "Run automatically" / "Ask first". Sin las dos frases. El valor guardado sigue siendo `yolo`/`manual` |
| Use Claude for unassigned roles | Rellena los roles vacíos | "Assign Claude to 1 empty role" (número real) |
| Source: orchestos.config.yaml | De dónde sale | (t) del título |
| Show in picker, tres veces | Muestra u oculta el CLI en el selector | Encabezado de columna "In model picker", una vez; el interruptor conserva su nombre accesible |
| Health: "5/5 system checks passing in /Users/…" | Requisitos del proyecto | "5 of 5 checks passed"; ruta en (t); si falla uno, su nombre y cómo se arregla, a la vista |
| Health: "0 draft specs and 1 instincts awaiting approval." | Cola de aprobación | Solo lo que hay: "1 instinct to review", singular y plural correctos |
| Health: Pending review → View | **Fallo**: siempre abre Specs aunque lo pendiente sea un instinct | Abre Specs si hay specs; si no, Instincts. Con test |
| Health: View | | "View tasks", "Review", "View usage" |
| Notifications: "Notifications / denied" | Permiso del navegador | "Browser permission": Allowed, Not requested o "Blocked. Allow it in the browser's site settings" |
| Test | Envía un aviso de prueba | "Send test" |
| Browser: On launch · Follow server/Keep page | Leer el handler de `OrchestSettingsView.tsx:2425-2520` y nombrar el resultado | Según lo que haga |
| Browser: Clear… | Borra el historial de sitios del proyecto | "Clear history"; el "…" solo si abre confirmación |
| Usage: Escapes "0/8 · 0%" | Tareas aprobadas que después fallaron (confirmar en el handler) | Título que lo diga; "0 of 8 tasks" |
| Usage: "≥ $1.49 per run + unpriced" | Hay runs sin precio | "At least $1.49 per run" (t) "Some runs have no known price" |
| Storage: Free up X | Leer qué borra | Decir qué borra y qué se conserva antes de confirmar |
| Danger zone | Borra runs e instincts sin verificar del proyecto y pone sus tareas en pending; config, skills, contexto y memoria se quedan | "Reset <proyecto>" y esa consecuencia, una vez |

## No tocar

Handlers (salvo el destino de Pending review), API, valores guardados, persistencia, `data-settings-anchor`, búsqueda de Settings, ni la confirmación de Reset. Las pestañas de proyecto son PUL.4 a PUL.6.

## Verificación

- `rg` de cada texto cambiado en `src/`, `scripts/ui-gate/` y tests; actualizar los flujos que lo asumen y nombrarlos en el reporte.
- `bun run typecheck`, `bun run lint` y tests de lo tocado, exit 0. Los `ui:gate` y las capturas los corre el cerebro.
- `scripts/ui-gate/flows/custom-cli.mjs:104` ya falla en master: sin roles asignados, Model routing arranca plegado y no hay `routing-executor`. Pulsar antes "Customize"
  (o su reemplazo), y revisar lo mismo en `providers.mjs:241`.
- Flujos ya rotos en master, a diagnosticar (el flujo quedó viejo o el producto falla) y arreglar la causa: `usage-bar` (color de cupo con 50 %), `dev-tab-close-running` y
  `keybindings` ("Fixture sessions remain after purge": ¿el purge del proyecto debe borrar sus chats?). Si es el producto, no tocarlo: reportarlo.
- Caso no cubierto: lo más simple, y anotarlo en el reporte.
