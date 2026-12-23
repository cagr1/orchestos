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
Los cinco pedidos no delegan, no citan un sitio de referencia, no corrigen al agente ni escriben a otra sesión.

## Instrumento
El navegador del comparador se atascó 2 veces a los 90 s (sembrar el fallo; captura de referencia), antes del agente. Se
reanuda con el mismo comando.

## Segunda parte: `task`, `run` y `gen`, con un pedido que delega (12-22)

Pedido 6: "encargale a otro agente una pagina nueva reservas.html…". Ejecutor fijo, Sonnet 5.6: si no, el orquestador elige
DeepSeek o Sonnet en cada corrida y la comparación no vale. Crudo: `2027-01-04` (control), `2027-01-03` (podado),
`2027-01-02` (`6-B-*`, Claude Code solo; sus `6-A-*` usaron DeepSeek: 246 y 228 s, fuera de la comparación).

| Control | Podado | Claude Code solo | Podado / solo |
|---|---|---|---|
| 179, 207 s | 194, 211 s | 141, 261, 157 s | 1,3 × |

Control y podado se cruzan: no hay empeoramiento visible; dos corridas por lado no prueban más. Todas pasaron la revisión y
funcionan. Claude Code solo carga las reglas globales del usuario y también delegó; en su corrida de 261 s dejó la página en otra rama.

**Salió:** "no seas conservador" (`task/cli-scope.md`), el paso a paso con un sitio de referencia (`task/preview-reference.md`;
queda abrirlo y comparar), la insistencia en no saltarse un gate (`run/qa-gate.md`; sigue siendo obligatorio) y una frase
repetida (`gen/patterns-user.md`). Medido solo lo primero; el pedido 6 no usa los otros tres.
**Se queda:** los formatos que lee un parser, los mensajes de error y las herramientas del ejecutor por API, sin medir.

## Fallos que destapó
- **Tarea perdida:** `create_task` rechazado y corregido en el mismo turno no creaba la tarea. Ahora su corrección
  (mismo título o archivos) reemplaza a la rechazada (`src/dashboard/handlers/chat.ts`). Probado con el handler real y un CLI simulado, no en vivo.
- **10 min parada:** OpenCode pedía permiso para escribir en su carpeta temporal. En `auto-edit` ya no pregunta; en `supervised`
  sí, y no concede nada sobre el proyecto (`src/run/executors/opencode-approval.ts`). Visto en vivo el 12-23: `docs/done/evidence/NORTE.2.19-live.json`.
