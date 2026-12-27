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

## Paso 1 — banco
Criterio: elegir la simulación más pequeña que ejercite el camino real de cada causa, sin copiar el motor en el test.
Referencias: PDF p. 48-49 y 58-61; `repeatedFixture` en `src/__tests__/harness-worktree-resume.test.ts`.

Datos ya extraídos: `src/run/__fixtures__/real-rejections.json` (60 filas, con `cause`). No cambies las filas ni las causas.
Archivo nuevo `src/__tests__/real-rejections.test.ts`: un escenario por causa contra el motor real (`runTask`/`runGraph`, CLI y juez simulados, sin red ni modelos). Cada escenario
declara cuántas filas cubre leyéndolas del JSON; un test falla si alguna fila no tiene escenario.

| Causa | Decisión correcta que se afirma |
|---|---|
| `juez-sin-prueba` | Los checks pasan y el agente informa del comando con código 0: el juez recibe la salida de los checks y el informe del agente |
| `juez-aprueba-codigo-rechaza` | El juez dice pass con cita de `index.html` (no escrito) o captura por nombre relativo → la tarea termina `done` |
| `trabajo-malo-juicio`, `trabajo-malo-visual` | El motivo de cada criterio fallido llega entero al agente en el siguiente intento |
| `check-real`, `falta-archivo` | Vuelve al agente, misma sesión, con la salida del comando (final completo, no una frase) o los archivos que faltan |
| `choque-de-ramas` | No gasta intento (`retry_count` igual) |
| `entorno-no-arranca`, `criterio-imposible`, `juez-ilegible` | No llama otra vez al agente ni gasta intento |
| `captura-equivocada` | Capturas de otra página: no rechaza el trabajo del agente |
| `formato`, `salida-de-build` | La tarea termina `done`, con aviso |

Lo que hoy falla se marca `test.failing` (Bun): CI queda verde, no se puede dar por resuelto sin quitar la marca, y quitarla sin arreglarlo pone CI en rojo. Lo que hoy pasa va como `test`
normal. **Comprueba cada `test.failing`:** ejecútalo antes sin la marca y pega en el reporte el mensaje; tiene que fallar por la causa descrita, no por un error del montaje.
Script `bun run rejections` (`scripts/rejections.ts`): imprime una línea por causa, `ok|mal  filas  causa`, y el total `N/60`; saca el resultado de esos mismos tests, no de una lista a mano.

No tocar: el motor (`src/run/*.ts` fuera de fixtures), los prompts, `PLAN.md`. Gates: `bunx tsc --noEmit`, `bun run lint`, el test nuevo (menos de 60 s).
