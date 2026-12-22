# NORTE.2.19 — Poda de instrucciones: `chat`, `tools`, `shared` (12-22)

Crudo en `~/.orchestos/e2e/compare/`: `2026-12-25` (solo `chat`), `2026-12-26` (control: textos originales, mismo código),
`2026-12-27` (texto final). Claude Code solo: `2026-12-21`. Las carpetas llevan fecha futura para no mezclarse.

| Pedido | Control | Solo `chat` | Final | Claude Code solo | Final / solo |
|---|---|---|---|---|---|
| 1 retoque | 39, 25, 42 s | 36, 44 s | 28, 27 s | 22 s | 1,3 × |
| 2 página | 61, 49 s (12-23) | 49, 56 s | 58, 46 s | 74 s | 0,7 × |
| 3 menú | 31, 30, 45 s | 39, 41, 38, 31 s | 33, 36 s | 32 s | 1,1 × |
| 4 foto | 47, 39 s (12-24) | 50, 50 s | 46, 44 s | 31 s | 1,5 × |
| 5 pregunta | 27, 30 s (12-21) | 32, 27 s | 27, 30 s | 29 s | 1,0 × |

Los cinco cumplen 1,5 ×. Son 2–4 corridas por caso y los rangos se cruzan: prueba que no empeora de forma visible, no que
mejore. Calidad revisada por el cerebro en diffs y respuestas, sabiendo el lado; sin ciego. Ninguna corrida delegó.

## Qué salió
- Cuándo delegar por tipo de trabajo, cómo escribir una tarea y cómo comparar con un sitio de referencia
  (`dev-orchestrator.md`): quedan el costo de una tarea y para qué sirve. El esquema de `create_task` ya pide lo demás.
- Cuándo repetir u omitir capturas (`shared/preview-intermediate.md`; también lo lee el ejecutor).
- Frases que repetían la descripción de su herramienta: `preview_navigate`, `propose_lesson`, `message_session`.

## Qué volvió
`Read file contents with your own file reading`: sin ella el pedido 3 leyó más por terminal (3–5 `Bash`, 0–2 `Read`; control
2–4 y 0–2) y la mediana pasó de 31 a 39 s. Causa probable, no probada.

## Sin medir
Los cinco pedidos no delegan, no citan un sitio de referencia, no corrigen al agente ni escriben a otra sesión. Tampoco usan
`task`, `run` ni `gen`: esos grupos no se tocaron.

## Instrumento
El navegador del comparador se atascó 2 veces a los 90 s (sembrar el fallo; captura de referencia), antes del agente. Se
reanuda con el mismo comando.
