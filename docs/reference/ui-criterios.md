# Criterios de interfaz — obligatorios en todo cambio visual

Carlos, 2026-12-30: "esto es algo que no quiero mencionarlo otra vez mientras no terminemos con la interfaz". Vale para el cerebro, el ejecutor y el revisor: todo spec de UI enlaza este
archivo. Origen: `~/Projects/MemoriesMD/outputs/2026-12-30-orchestos-revision-visual.md` (referencias con enlace, orden de lotes, hallazgos).

Antes de tocar una vista: auditarla con capturas del dashboard real y leer el handler de cada control. Orden de lectura: **estado → motivo → acción → evidencia**. Se conservan acciones,
permisos, datos y evidencia.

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

## Errores ya cometidos — comprobar antes de cerrar

- **Texto que afirma lo que nadie comprueba**: "All Memories Consistent", "requireSpec: true", "36 Languages", "Total runs 50" (era el tope de la API). Cada rótulo se rastrea hasta su dato.
- **Control que no hace nada o filtra por un campo vacío**: "Recompile", "All Sprints", el filtro de lenguaje.
- **El mismo dato dos veces**: motivo y "Raw output" iguales; aviso rojo y fila con el mismo texto; icono repetido entre pestañas.
- **Nombre que promete otra cosa**: "Graph" sin gráfico. Sin jerga ni español en la interfaz en inglés.
- **Error mostrado como vacío**: carga, vacío, sin resultados y error son cuatro estados.
- **Captura mal hecha**: el tema se fija con `localStorage['orchestos-theme']` (`light` / `orchestos`), y se mira la imagen, no solo que exista.
- **Dato quitado de la fila**: buscar los flujos de `scripts/ui-gate/flows/` que lo leían y usar `data-*`, no el texto visible.
