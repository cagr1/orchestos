# CUPO.1.9 — El trabajo bueno pasa (GO de Carlos, 2026-12-27)
Carlos: "ya no confío en la palabra sino en lo que está escrito que HACE cumplir la palabra". "Mi intención era que cualquier cosa se convierta en tarea,
pero eso fue de mal en peor". Quiere su forma de trabajar: el agente hace, se corrige y entrega; luego el juez mira si es verdad.

## Raíz (leída en el código y reproducida el 12-27)
El agente prueba su trabajo, pero quien decide no ve esa prueba.
1. El juez recibe `comando — exitCode`, sin salida ni informe del agente (`src/run/qa.ts` `qaCheckLine`; `runQA` en `src/run/harness.ts` no pasa `outcome.finalText`).
2. El juez aprueba, pero si la cita no tiene la forma exacta el código anula la aprobación (`parseVerdict`: `evidenceIsReal`).
3. Al agente le vuelve una frase: el prompt no pide motivo por criterio (`qa-system-criteria.md`) y `parseVerdict` lo descarta si llega.
4. Un criterio fallido rechaza todo (`qa-system-criteria.md`; `anyFailed`), aunque sea un detalle o el juez solo diga "no acreditado".

## Contraste con el PDF de Hamel Husain (62 páginas, leídas enteras el 12-27)
| Dice | OrchestOS hoy |
|---|---|
| Analizar errores reales; anotar el primer fallo (p. 8-9) | Hecho con 9 trabajos; pide al menos 30 anotados por la persona |
| Casi nunca usar un juez LLM como bloqueo síncrono (p. 53) | **Al revés:** bloquea cada tarea |
| Un falso positivo que bloquea es un bug de producción (p. 52) | **No:** se cobra como intento del agente |
| Validar el juez contra etiquetas humanas: TPR y TNR (p. 26-27) | **No:** nunca se midió contra Carlos |
| Error más común: un juez que busca demasiadas cosas a la vez (p. 28) | **Al revés:** un juez para todos los criterios |
| Falta de contexto, causa habitual de desacuerdo del juez (p. 28, 30) | **Al revés:** no ve la prueba |
| Código antes que juez para lo objetivo (p. 23-24) | A medias: solo si el orquestador tipa el criterio |
| Agentes: primero éxito de punta a punta, luego por paso; matriz de transición (p. 60-61) | **No** |
| Los fallos reales entran en CI (p. 48-49) | **No** → paso 1 |

## Pasos
1. **Banco de 60 rechazos reales en CI** (abajo). Primero en rojo; se le enseña a Carlos antes de tocar el motor.
2. **Una sola prueba:** el agente corre en su sesión los mismos checks que deciden y ve la salida completa. En verde no se discuten.
3. **El juez deja de bloquear:** una revisión, con motivo por criterio; vuelve al agente una vez, en su misma sesión, solo por algo pedido que falta o está roto. El resto
   se anota en la tarjeta y la cadena sigue. Se mide contra las etiquetas de Carlos (TPR/TNR) antes de devolverle ningún poder de bloqueo.
4. **Un fallo del sistema no llega al agente:** se repite solo el paso que falló.
5. **La tarea deja de ser el camino por defecto:** el agente del chat hace el trabajo en su conversación, como en Orca. Una tarea aparte solo si el usuario la pide o hay
   trabajo en paralelo. Spec propio y visto bueno de Carlos sobre la pantalla antes de tocarla.

## Regla de cierre
Nada se da por resuelto por explicación. Cada paso: `bun run rejections` antes y después, el escenario pasa de `test.failing` a `test`, y las cifras van al cierre. Datos, líneas de
código, casos y límites: `docs/done/evidence/CUPO.1/raiz-reintentos-2026-12-27.md`.

## Paso 1 — banco: hecho 12-27 (`bbb8166a`), 21/60
| Pendiente | Filas | Paso |
|---|---|---|
| `trabajo-malo-juicio`, `trabajo-malo-visual`: el motivo por criterio no llega | 20 | 2-3 |
| `juez-sin-prueba` | 4 | 2 |
| `captura-equivocada` | 2 | 3 |
| `juez-aprueba-codigo-rechaza` | 1 | 3 |
| `choque-de-ramas`: gasta intento | 7 | 4 |
| `falta-archivo`: sesión nueva y sin decir cuál | 4 | 4 |
| `git-desaparece`: sin reproducir | 1 | 4 |

Los pasos 2 y 3 apuntan a 27 filas: 48/60. Es una meta, no un resultado.

## Pasos 2 y 3 — hechos 12-27, 48/60
El juez ve la salida de los checks y el informe del agente, da un motivo por criterio, devuelve el trabajo una sola vez y después solo anota (`Done · N notes` en la tarjeta,
visto en el dashboard con datos sembrados). El agente recibe los comandos que deciden. Los checks siguen bloqueando.
- **El número mide la decisión con agente y juez simulados**, no que el juez acierte ni que un juez real siga el prompt nuevo. Falta una tarea real.
- `captura-equivocada` (2 filas) se reescribió: simulaba capturas de otra página, que el motor ya impide. Ahora prueba "no lo puedo comprobar".
- **Seguridad:** `security-audit` pasa por este juez, así que tampoco bloquea tras la primera vuelta. Decide Carlos si es la excepción.
- Un veredicto ilegible sigue pausando la tarea: paso 4.
- Sin hacer: si la salida es un `.js` nuevo, el agente no ve por adelantado el `node --check` que se añade después.
- `qa` (gpt-6.2-sol) dio 6 hallazgos: 3 corregidos con cambio de código (compuerta tapada por un criterio sin comprobar, secretos cortados antes de ocultarse, motivos recortados
  a 4000), el del `.js` avisado en el prompt, 2 descartados (1501 caracteres en vez de 1500; respuesta a medias tras la vuelta, que ya queda como nota).

## Paso 3b — corregir solo lo roto: hecho 12-27, banco 48/60
Regla de Carlos (12-27): **código y datos, estricto; diseño y creación, decide el usuario.**
- Un criterio `visual`, o uno cuya evidencia es una imagen real, queda como nota (`Done · N notes` en verde) y nunca devuelve el trabajo. 16 de los 20 rechazos por calidad citaban una imagen.
- Objeción objetiva: 1.ª al ejecutor, solo los puntos que fallan; 2.ª (o `CANNOT_FIX:`) al cerebro, que relanza con otro método, acepta el trabajo (`accept_work`) o pregunta; 3.ª, `done` con nota.
- Lo aprobado no se vuelve a juzgar si su archivo no cambió (`src/run/carry.ts`). Los checks corren completos y siguen bloqueando.
- Una objeción de compuerta o del pedido (`other_fail`) no se esconde tras una nota de diseño: vuelve al agente.
- `ui:gate task-repeated` 8/8. `qa` (gpt-6.2-sol): 7 hallazgos, los 7 corregidos.

Fuentes leídas el 12-27:
| Fuente | Qué apoya o contradice |
|---|---|
| https://www.anthropic.com/engineering/harness-design-long-running-apps | Hallazgos accionables, van directo a quien construye: por eso el cerebro entra en la 2.ª, no en todas |
| https://arxiv.org/pdf/2306.09896 | La explicación del fallo es el cuello de botella; la humana lleva a GPT-4 de 33,3 % a 52,6 % de programas reparados |
| https://arxiv.org/pdf/2612.02313 | En lo difícil, el consejo de otro LLM no da ventaja; ayudan más las pruebas que fallan |
| https://arxiv.org/pdf/2511.16858 | Un arreglo que pasa sus tests puede romper otra cosa: checks completos |
| PDF de Hamel, p. 28, 39, 58, 60 | Juez enfocado; la causa de fondo la ve una persona; primer fallo primero |

Sin evidencia encontrada para fotos y diseño. Todo medido con agente y juez simulados.

**Condición para el paso 5 (Carlos se plantea quitar la verificación):** tras el paso 4, tareas reales contra chat libre: aprobadas a la primera, minutos perdidos y su juicio.
Si las tareas no ganan, el chat libre es el camino normal y quedan solo los checks de código. Falta su confirmación.

## Paso 4 — un fallo del sistema no lo paga el trabajo: hecho 12-27, banco 59/60
- **Choque de ramas:** se resuelve en la misma sesión sin gastar intento; el tercero seguido pausa con el trabajo. Corregido además un commit de merge que fallaba si el
  agente dejaba su versión.
- **Falta un archivo:** la primera vez vuelve a la misma sesión con los nombres de los que faltan.
- **Juez ilegible:** se repite solo el juez, una vez. Si vuelve a fallar, con un check real en verde termina `Done · not reviewed`; sin él, pausa. Que compile (`tsc`
  automático) no basta; esa regla no tiene test propio.
- `git-desaparece` (1 fila) sigue sin reproducirse y no cuenta como resuelta.

## Pasos 2-3 — criterios que se siguieron
- Spec con `archivo:línea` para el ejecutor (`criterio`); `qa` revisa el diff.
- El juez recibe la salida de los checks y el informe del agente, no la traza entera: el PDF avisa que el contexto de más lo empeora (p. 30).
- El informe del agente es una afirmación: si nombra un comando que decide, lo corre el sistema; no se aprueba por palabra.
- Riesgo a vigilar: que un juez que ya no bloquea deje pasar trabajo roto. Por eso los checks sí bloquean y el banco conserva `check-real` en verde.

## Medir después de aplicar
1. `bun run rejections`.
2. Etiquetas de Carlos (bien/mal) sobre los 20 juicios, con su imagen si aún existe: TPR y TNR del juez. El PDF pide 100 o más por tipo de fallo (p. 13); 20 solo orienta.
3. Tareas reales nuevas, que lanza Carlos: aprobadas a la primera y minutos en intentos fallidos, contra 5/19 y 78 %. Con pocas tareas se dice "aún no se sabe".

## Paso 5 — la tarea deja de ser el camino por defecto: texto hecho 12-28
El prompt del chat (`src/prompts/chat/dev-orchestrator.md`) ya no reparte por tamaño. Falta deshacer (USO.74.2), avisar de dos chats a la vez y medir con tareas reales.
