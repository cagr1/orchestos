# NORTE.2.20 — Los anchos se capturan a la vez (12-22)

Sitio de `base-prueba6b.bundle` (`c1e8d3b`), selector `.step__num`, 10 llamadas seguidas con el código final.

| | Antes | Ahora | Meta |
|---|---|---|---|
| `preview_screenshot`, mediana | 8,9–10,0 s (rango) | 5,58 s | ≤ 5 s: **no cumple** |
| `preview_screenshot`, máximo | — | 8,13 s | ≤ 8 s: **no cumple** |
| Pedido 1 (`2026-12-28`, 2 corridas) | 25–47 s | 21,2 y 23,2 s | ≤ 24 s: cumple |
| Pedido 4 | 39–47 s | sin medir: cupo de Claude al 29 % | ≤ 41 s |

El pedido 1 se midió antes de los cuatro arreglos de la revisión. En las 10 llamadas, los dos anchos salen visibles y sin recortar.

## La corrida de 15,9 s
`page.goto` espera el evento `load`, que incluye fuentes y scripts externos (gstatic, jsDelivr).
- Recursos externos servidos al instante: 5,02–5,06 s en seis corridas.
- Fuentes retrasadas 10 s: 13,88 s.
La corrida original no se registró: una descarga lenta es la causa más probable, no comprobada en ella. No la causa la carga paralela.

## Lo que queda en 5,05 s
En 1280 px y sin el otro ancho: ~1,3 s de JavaScript del sitio en `load`, ~1,2 s con la página bloqueada al bajar y ~0,5 s de su animación de
opacidad. Forzar la GPU no cambia nada (Chrome ya la usa).

## Revisión independiente (Codex)
Cuatro defectos, corregidos: popup atribuido al otro ancho, pestaña que abre tras su plazo (sin test: el plazo es de 105 s), tolerancia de
1 px aplicada a `scale`, y reintento que heredaba la compilación cancelada.
