# NORTE.2.18 — Inspección: OrchestOS (A) frente a Claude Code solo (B)

Corridas completas 12-21. Crudo: `~/.orchestos/e2e/compare/2026-12-21/` (repetición del 1: `2026-12-22/`). Orquestador de
ambos: `claude-opus-5-5`, medium. El ejecutor de lo delegado varió entre corridas (Sonnet 5.6, DeepSeek, Sol).

| Pedido | A | B | Umbral 1,5 × B |
|---|---|---|---|
| 1 retoque | 47, 68 s → **23, 22 s** tras 2.18.a | 22, 14, 26 s | cumple |
| 2 página nueva | 271, 196 s | 63, 84 s | no |
| 3 error del menú | 26, 28 s | 30, 33 s | cumple |
| 4 aclarar la foto | 270, 155, 275 s → **45, 48 s** tras 2.18.b | 32, 29 s | al borde (1,53 ×) |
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

## Falta
Pedido 2 dentro del umbral; tarjeta de aprobación en el chat para publicar; puntuación a ciegas; duración por paso en A.
