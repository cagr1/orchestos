# NORTE.2.18 — Inspección: OrchestOS (A) frente a Claude Code solo (B)

En curso. Crudo: `~/.orchestos/e2e/compare/2026-12-21/` (ensayos en `…-ensayo/`). Modelo de ambos: `claude-opus-5-5`, medium.

| Pedido | Lado | Tiempo | Primer cambio | Costo | Caché escrita | Caché leída |
|---|---|---|---|---|---|---|
| 5 pregunta, corrida 1 | A | 27,2 s | – | 0,353 USD | 37 013 | 69 351 |
| 5 pregunta, corrida 1 | B | 29,6 s | – | 0,282 USD | 26 094 | 124 446 |
| 3 error, ensayo | A | 29,3 s | 15,1 s | 0,243 USD | 22 152 | 185 062 |
| 3 error, ensayo | B | 20,8 s | 15,1 s | 0,223 USD | 20 900 | 147 534 |

El ensayo del 3 no cuenta: el fallo sembrado quedaba sin commitear y `git diff` lo mostraba. Corregido.

## Indicios (una corrida por lado)
- Ensayo 3: mismo arreglo. A lo comprobó tocando el menú a 390 px; B dijo que no lo probó. Los 8,5 s de más son esa prueba.
- Pedido 5: A cargó ~11 000 tokens más de contexto nuevo sin mejor respuesta. Por ver: instrucciones, herramientas o archivos.
- Sin huecos, tareas ni intervenciones en A.

## Instrumento
Corregido antes de medir: B heredaba los recortes de OrchestOS (sin Bash, subagentes ni MCP). La cuota semanal no se vigila.
Costo: el pedido 5 completo bajó ~2 puntos la ventana de 5 h; el 3, ~2.

## Falta
Pedido 5 corrida 2; pedidos 1, 2, 3 y 4 completos; puntuación a ciegas; ficha por paso; arreglos.
