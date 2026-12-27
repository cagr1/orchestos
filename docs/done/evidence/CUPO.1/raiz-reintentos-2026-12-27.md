# Raíz de los reintentos: datos, código y lo que falta (2026-12-27)
Fuente: `runs`, `chat_messages`, `chat_turns` de `~/.orchestos/db.sqlite`; proyectos de Carlos del 11-23 al 12-26, sin OrchestOS ni proyectos temporales. La causa
de cada fallo la clasificó el agente leyendo el motivo; Carlos aún no la validó. Filas: `src/run/__fixtures__/real-rejections.json`.

## Línea base (contra esto se mide después)
| Medida | Hoy |
|---|---|
| `bun run rejections` (el sistema decide bien) | 21/60 |
| Tareas aprobadas a la primera | 5 de 19 |
| Tareas nunca aprobadas | 6 de 19 |
| Intentos fallidos | 60 de 73 |
| Tiempo en intentos fallidos | 212 de 270 min (78 %) |
| Tokens releídos de caché | tareas 82 M en 73 corridas; chat directo 23 M en 99 |

Chat directo: 97 de 99 terminadas. No es comparación limpia: nadie juzga el chat, "terminada" no es "buena", y muchos fallos de tareas son anteriores a los arreglos de
diciembre. Desde el 12-21 hay muy pocas tareas para saber si aquellos arreglos bajaron la tasa.

## Lo que se lee en el código
1. `src/run/harness.ts`, llamada a `runQA`: pasa archivos, criterios, capturas y checks. No pasa `outcome.finalText` (lo que el agente dice que probó).
2. `src/run/qa.ts` `qaCheckLine(c.cmd, c.exitCode)`: el juez ve comando y código, nunca la salida.
3. `src/prompts/run/qa-system-criteria.md`: "A single failing criterion makes the whole verdict fail"; "If no written file contains evidence… pass: false"; pide un solo
   `reason` de una frase y ninguno por criterio.
4. `parseVerdict` (`src/run/qa.ts`): descarta el motivo por criterio si llega, y anula un `pass` cuya cita no coincide exacta (`evidenceIsReal`). El 12-17 eso era un
   rechazo; hoy pausa la tarea.
5. `src/run/executors/retry-prompt.ts` + `correction.md`: al agente le vuelve solo `retry_reason`.
6. `MergeConflictError`, final de `runAttempt`: devuelve `retry` y gasta intento.
7. Sin archivos escritos, el siguiente intento abre sesión nueva y recibe "no changes".
8. `src/prompts/tools/create_task.md`: si una tarea falla, las siguientes del mismo turno esperan.

## Casos que lo prueban
- **Demo Agro, 11-30 y 12-01** (`2a2d`): el agente informó `npm run build` y `npm run test` con código 0; rechazado por "no acreditan". En dos intentos no cambió nada porque
  no había nada que arreglar.
- **Prueba4, 12-17 21:12** (`a06b`): el motivo del rechazo dice que todo está bien ("the screenshots match"). Lo rechazó nuestro código.
- **Volcán** (`f13f`): Codex no recorta a una persona de una foto existente; 9 intentos hasta que Carlos dio la causa y otro método.
- **Mateo** (`ca53`): el pedido de Carlos sí exigía recortes limpios sobre blanco y negro, pero también decía "si una capa no sale limpia, usa menos capas". El criterio de la tarea
  perdió esa salida; el juez rechazó 5 veces y Carlos después aceptó las capas horizontales tal como estaban.

## Afuera
- Aider devuelve el fallo de los tests a la misma conversación (https://aider.chat/docs/usage/lint-test.html). Claude Code, hook `Stop`: el fallo vuelve a la misma sesión
  (https://code.claude.com/docs/en/hooks-guide). El revisor de Codex solo informa, con prioridades P0–P3.
- OpenAI: un revisor con solo el diff da muchas falsas alarmas (https://openai.com/safety-alignment/scaling-code-verification/). Lo buscó el rol `investigar`; las URL no se reabrieron.
- Sin encontrar: una medición de "misma sesión con salida completa" contra "proceso nuevo con resumen".

## Límites del banco
- Agente, juez y sonda web simulados: mide la decisión, no la calidad de lo hecho ni si el juez acierta.
- `git-desaparece` (12-18 02:23, 33 min perdidos) no se sabe reproducir; cuenta como no resuelto.
- `falta-archivo`: 3 de las 4 filas eran entregas parciales; el escenario cubre "no escribió nada". Hoy una entrega parcial sigue con aviso y decide el juez.
- Fallos con trabajo malo de verdad: cerca de 30 de 60. Arreglar el sistema no los elimina.
- `trabajo-malo-*`, 20 filas: solo Carlos puede decir si el juez acertó. Hasta entonces no hay TPR/TNR.

## Por qué se dijo "resuelto" tantas veces
Cada síntoma se cerró con su prueba y ninguna medía si el trabajo bueno pasa. Del PDF de evals solo se había aplicado el análisis de errores, y no se dijo.
CUPO.1.1 frena la repetición; no quita la causa.
