# NORTE.2.18 — Inspección: OrchestOS (A) frente a Claude Code solo (B)

Corridas completas 12-21. Crudo: `~/.orchestos/e2e/compare/2026-12-21/` (repetición del 1: `2026-12-22/`). Orquestador de
ambos: `claude-opus-5-5`, medium. El ejecutor de lo delegado varió entre corridas (Sonnet 5.6, DeepSeek, Sol).

| Pedido | A | B | Umbral 1,5 × B |
|---|---|---|---|
| 1 retoque | 47, 68 s → **23, 22 s** tras 2.18.a; 28, 47, 25 s con la variante | 22, 14, 26 s | cumple |
| 2 página nueva | 271, 196 s → **61, 49 s** con la variante (integrada 12-22) | 63, 84 s | cumple |
| 3 error del menú | 26, 28 s | 30, 33 s | cumple |
| 4 aclarar la foto | 270, 155, 275 s → **45, 48 s** tras 2.18.b; 47, 39 s con la variante | 32, 29 s | cumple (1,4 ×) |
| 5 pregunta | 27, 30 s | 30, 28 s | cumple |

## Hallazgos
- **Retoque (cerrado, 2.18.a).** El cambio estaba a los 9–10 s; el resto eran 5–10 llamadas para revisar.
  `preview_screenshot` con `selector` devuelve celular, escritorio y errores en una. Costo: 0,30–0,32 → 0,15–0,20 USD.
- **Terminal del orquestador (cerrado, 2.18.b).** En Auto-edit Claude no tenía shell, aunque la pantalla lo promete; por eso
  delegaba una foto. Ahora lo tiene con el sandbox de las tareas. Publicar se deniega con motivo: el chat no tiene tarjeta
  de aprobación. En vivo: `wc` corre; `git push` y `git -C . push` denegados, remoto vacío. Sol halló dos huecos, cerrados:
  `vercel deploy` y la terminal Dev. La detección es por expresión regular: no frena a quien quiera esquivarla.
- **Delegado (abierto: 2).** El ejecutor se comprueba, corre el juez y el orquestador vuelve a abrir la página. En
  2-A-2, 38,9 s de comprobaciones a juez, 33,8 s hasta el orquestador y 16,8 s de turno final. El juez ya es condicional
  (`src/run/harness.ts:1748`); el turno final no recibe capturas ni detalle (`src/dashboard/handlers/task-report.ts:213`).
  Quitar juez y turno final no basta para llegar a 1,5 × (Astra).
- **Atasco del navegador.** Reproducido con Playwright bajo Bun en capturas de página completa a 1280 px (~2 MB): 4 de 22;
  en Node, 0 de 20; capturas de pantalla, 0 de 16. Candidato a causa de NORTE.2.16, sin confirmar. Las herramientas del
  agente usan ya JPEG del tamaño de la pantalla; `fullPage` sigue expuesto, con corte a los 6 s.
- **Instrumento:** los pasos de A no traen duración; no se puede separar herramienta de modelo.

- **Comprobación web en serie (cerrado, 2.18.c, `87c241a4`).** Cuatro vistas independientes, una tras otra: 28 → 15 s en
  local con las mismas 24 capturas. Lo que queda es el loader de la página y el desplazamiento.

## Variante medida 12-22: una página en un estilo existente la hace el orquestador
Crudo en `2026-12-23/`; resultado visible en `~/Projects/projects/prueba6c` (corrida 2, sin commit).

| Media de 2 corridas | Tiempo | Opus | Total |
|---|---|---|---|
| Delegado | 234 s | 0,39 USD | 1,03 (Sonnet) / 0,46 USD (DeepSeek gratis) |
| Directo | 55 s | 0,51 USD | 0,51 USD |

Título, tres párrafos y enlace del pie correctos en ambas; falta el indicador "Abierto · hasta 21h00" de la cabecera.
Coinciden Cursor, Claude Code y Anthropic (cambio puntual o si importa la espera → agente principal) y Cognition (uno solo
escribe). Cambio, en `src/prompts/chat/dev-orchestrator.md`:
- antes: `a new page or feature, long or parallel work, generating an image from scratch. Adjust existing files yourself,
  even across several`
- después: `a feature or several pages, long or parallel work, generating an image from scratch. Do yourself what takes about
  as long to explain as to do: one page in an existing style, adjusting existing files, even across several`

## Integrada 12-22: los pedidos 1 y 4 no empeoran
Crudo en `2026-12-24/` (clave del ciego: `mapa-ciego.json`). Pedido 1: mediana 28 s (1,3 ×), sin delegar y con el mismo
cambio; la corrida de 47 s miró la página dos veces y afinó un tamaño. Pedido 4: 43 s (1,4 ×).
- **Página nueva, a ciegas (Astra; cumplimiento/calidad):** directa 10/8 y 10/8,5; delegada 3/2 (grave: el cargador tapa la
  página en la captura; no se comprobó si es permanente) y 9/8; Claude Code solo 9/8 y 10/9.
- **Pedidos 1 y 4:** el ciego no pudo ordenarlos: las capturas no activan las secciones que aparecen al bajar. Se
  reconstruyó cada web desde su diff y las comparó el cerebro, sabiendo el lado: número en el mismo dorado y 77 → 96 px en
  las cinco; brillo medio de la foto 118 → 150 y 142 (A), 151 y 150 (B).

## Publicar desde el chat pide permiso (2.18.d, 12-22)
Dev, Auto-edit, Claude: `git push`, `vercel deploy` y similares detienen el turno y muestran el comando con Approve / Reject;
10 min sin respuesta, Stop o perder el turno lo deniegan. La terminal Dev sigue sin publicar.
- **En vivo, Claude real (Haiku) y remoto local vacío:** Approve publica; Reject y Stop no. La tarjeta aparece a los ~3 s.
- **Sol (`qa`) halló dos huecos, cerrados:** con la pestaña cerrada, el aviso abría Chat, sin botones (en vivo: abre Dev y
  Approve publica); al perder el turno, el permiso quedaba abierto (test en rojo y verde).
- **Límite:** quien abre la página con el permiso ya pendiente ve el icono y la tarjeta, no una notificación.

## Captura de la comparación (12-22)
`compare-live.mjs` recorre la página antes de capturar: en `prueba6c` se ven las secciones que aparecen al bajar, a 1280 y
390 px. Una sección fija animada con el scroll sale en un solo fotograma.

## Sin arreglar
Los pasos de A no separan herramienta de modelo.
