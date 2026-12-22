# NORTE.2.20 — Dónde pierde tiempo OrchestOS frente a Claude Code solo (12-22)

**Causa: la comprobación en el navegador.** Mismo modelo y esfuerzo. OrchestOS mira la página antes de terminar; Claude Code solo no la
abrió en las corridas revisadas de los pedidos 1, 3, 4 y 5. Sin navegador (pedido 5) empatan: 29 s y 29 s.

## Pedidos 1 y 4, ocho corridas de A (`2026-12-24`, `2026-12-27`)
| Tramo | Segundos |
|---|---|
| Arranque del turno en OrchestOS | 0,5–0,7 |
| Último paso previo → captura lista | 9,9–12,8 |
| Captura → último paso (lee las fotos y responde) | 3,4–5,1 |
| Último paso → fin (incluye hasta ~1 s del sondeo del comparador) | 0,6–1,4 |

Hasta el último `Edit` del retoque van casi iguales: A 11,6–11,9 s; B 10,4 s en su corrida más rápida, que terminó a los 13,8 s sin comprobar.
La hora de un paso de A es la de su registro, sin duración: el reparto entre pedir la captura y hacerla sale de la medida siguiente.

## `preview_screenshot` sola, sin modelo (sitio de `base-prueba6b.bundle`, selector `.step__num`)
Total 8,9–10,0 s en seis corridas, en serie, primero 390 y luego 1280 px:
| Fase | Segundos |
|---|---|
| Abrir el navegador | 0,4 (1,4 la primera vez) |
| Cargar la página, dos veces | 1,6–1,7 + 1,9–2,3 |
| Bajar hasta el elemento y esperar que se quede quieto | ~1,6 + ~3 |
| Sacar la foto | 0,03–0,08 cada una |

- La espera de quietud exige `y` y `transform` idénticos 2 lecturas seguidas (`src/mcp/preview-scroll.ts`, `settleWheel`). Con Lenis, los
  últimos 2–3 px tardan ~0,5–0,7 s por ancho con el elemento ya visible y opaco.
- Los dos anchos a la vez, en dos sesiones: 6,0 y 6,1 s contra 9,1 y 8,9 s en serie. Una tercera corrida, la primera, tardó 15,9 s: causa
  sin diagnosticar.

## Descartado
Los textos (NORTE.2.19), el arranque del turno y el modelo: antes de la captura no hay diferencia que explique la brecha.
