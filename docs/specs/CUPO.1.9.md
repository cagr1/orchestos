# CUPO.1.9 — El trabajo bueno pasa (GO de Carlos, 2026-12-27)
Carlos: "ya no confío en la palabra sino en lo que está escrito que HACE cumplir la palabra". "Mi intención era que cualquier cosa se convierta en tarea,
pero eso fue de mal en peor". Quiere su forma de trabajar: el agente hace, se corrige y entrega; luego el juez mira si es verdad.

## Raíz (leída en el código y reproducida el 12-27)
El agente prueba su trabajo, pero quien decide no ve esa prueba.
1. El juez recibe `comando — exitCode`, sin salida ni informe del agente (`src/run/qa.ts` `qaCheckLine`; `runQA` en `src/run/harness.ts` no pasa `outcome.finalText`).
2. El juez aprueba, pero si la cita no tiene la forma exacta el código anula la aprobación (`parseVerdict`: `evidenceIsReal`).
3. Al agente le vuelve una frase: el prompt no pide motivo por criterio (`qa-system-criteria.md`) y `parseVerdict` lo descarta si llega.
4. Un criterio fallido rechaza todo (`qa-system-criteria.md`; `anyFailed`), aunque sea un detalle o el juez solo diga "no acreditado".

## Contraste con el PDF de Hamel Husain (62 páginas, leídas enteras el 12-27; estado al 12-28, comprobado en código)
| Dice | Estado | Falta |
|---|---|---|
| Casi nunca usar un juez LLM como bloqueo síncrono (p. 53) | Hecho 12-28 | Devuelve una vez; después anota. Lo grave pausa |
| Falta de contexto, causa habitual de desacuerdo del juez (p. 28, 30) | Hecho | — |
| Los fallos reales entran en CI (p. 48-49) | Hecho | 59/60 con agente y juez simulados |
| Analizar errores reales; anotar el primer fallo (p. 8-9) | A medias: 9 revisados; el resto, en el piloto del ERP (12-29) | CUPO.1.9.3 |
| Un falso positivo que bloquea es un bug de producción (p. 52) | Hecho 12-28: una vuelta y nota; solo pausa lo grave | — |
| Código antes que juez para lo objetivo (p. 23-24) | Hecho 12-28: 2 objetivos de 22 llegan al juez | — |
| Error más común: un juez que busca demasiadas cosas a la vez (p. 28) | Decidido 12-28: un juez, acierta 13 de 15 | — |
| Validar el juez contra etiquetas humanas: TPR y TNR (p. 26-27) | Hecho 12-28: TPR 5/7, TNR 8/8 | Casos que no sean fotos |
| Agentes: primero éxito de punta a punta, luego por paso; matriz de transición (p. 60-61) | Hecho 12-28: 30 de 60 fallan en el juez | — |

## Pasos
1. **Banco de 60 rechazos reales en CI** (abajo). Primero en rojo; se le enseña a Carlos antes de tocar el motor.
2. **Una sola prueba:** el agente corre en su sesión los mismos checks que deciden y ve la salida completa. En verde no se discuten.
3. **El juez deja de bloquear:** una revisión, con motivo por criterio; vuelve al agente una vez, en un hilo limpio (CUPO.1.2, 12-28), solo por algo pedido que falta o está roto. El resto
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
Si las tareas no ganan, el chat libre es el camino normal y quedan solo los checks de código. Decisión actual en PRODUCT.md, 12-28.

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
El prompt del chat (`src/prompts/chat/dev-orchestrator.md`) ya no reparte por tamaño. Deshacer se integró en USO.74.2. El piloto precede al aviso de simultaneidad.

## Piloto de entrega en ERP .NET

Plan del 28 de diciembre. Estado inicial en `eb17be4a`. El piloto sigue pendiente.
La decisión de producto está en [PRODUCT.md](../../PRODUCT.md). Antes de ejecutar cada punto, volver a consultar
la documentación primaria para las versiones reales, registrar aquí qué decisión respalda y qué resultado la refutaría.
Si una fuente contradice la hipótesis, ajustar la prueba antes de implementar.

### 1. Demostrar qué verifica el chat (CUPO.1.9.4)

[Detección](../../src/detect/manifest.ts#L107) reconoce .csproj y [scaffold](../../src/skills/scaffold.ts#L30)
sugiere comandos. En un directorio temporal con Demo.csproj, Pedido.cs y PedidoTests.cs,
`defaultChecksFor(["Pedido.cs","PedidoTests.cs"], dir)` devolvió `[]`.
[El selector](../../src/run/checks.ts#L144) y [runVerification](../../src/run/verification.ts#L288) son rutas distintas.
La segunda busca scripts de Bun o npm. Falta observar un turno real. No se compiló el ERP.

- Identificar solución, SDK, ejecutor de pruebas y comandos de CI. [Microsoft sobre dotnet test](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-test)
  distingue VSTest y MTP. Elegir los comandos compatibles con ese repositorio. Respetar aislamiento y permisos.
- En una copia desechable empezar con una regla de negocio rota que compile. Registrar resultado actual sin cambios al motor.
  Probar después la reparación, la ausencia de SDK y la selección de cero pruebas. Solo la reparación con el caso esperado
  ejecutado puede aparecer como comprobada. Ante fallo devolver la salida pertinente a la misma sesión. Ante ausencia
  informar qué falta. Nunca gastar reintentos corrigiendo código por un entorno incompleto.
- Conservar versión del cambio, comando, salida depurada, pruebas ejecutadas y resultado. Repetir con la vía delegada.
  Reutilizar evidencia válida del mismo estado para evitar trabajo duplicado. El agente no puede aprobar su propia afirmación.

#### Resultado del 28 de diciembre (SDK 10.0.405, macOS arm64, solución xUnit desechable)

Antes: `verify_project` respondía `Verification denied: no "test" script` y la vía delegada no hacía ningún check.

| Caso | Chat (`runVerification`) | Delegada (`defaultChecksFor` + `runOneCheck`) |
|---|---|---|
| Regla rota que compila | exit 1, nombra la prueba y el valor | exit 1, igual |
| Reparada | exit 0, nombra las 2 pruebas ejecutadas | exit 0, 2 pasadas |
| Cero pruebas, o proyecto de pruebas fuera de la solución | denegado, `no tests ran` | exit 1, aunque `dotnet` salga con 0 |
| Sin SDK | denegado, lo dice | `verifierFailure`, no cuenta contra el código |
| SDK fijado en `global.json` ausente | denegado, nombra la versión | `verifierFailure`, nombra la versión |
| Paquetes sin restaurar | denegado, pide `dotnet restore` | restaura con red |

- [dotnet test con VSTest](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-test-vstest): sale con 0 si no encuentra pruebas, salvo
  `TreatNoTestsAsError`. Comprobado. Contraprueba: una solución sin proyecto de pruebas sale con 0 aun con ese ajuste, por eso se exige además el recuento.
- [dotnet test](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-test): MTP se elige en `global.json` y usa otros argumentos. En el chat se deniega; la vía delegada solo compila.
- VSTest necesita `localhost`. El aislamiento abre solo TCP IPv4 local y cierra los puertos ya ocupados al empezar. Una prueba C# dentro del
  aislamiento no llegó ni al dashboard (4242) ni a internet; fuera, sí. Un servicio que arranque durante la prueba quedaría alcanzable.
- Límites: un solo nodo de compilación y 120 s; sin medir con una solución grande. Si `package.json` tiene script `test`, gana ese y .NET no se comprueba.
- `qa` (gpt-6.2-sol): 8 hallazgos. Corregidos 4 (cero pruebas y SDK ausente en la vía delegada, solución ajena al cambio, nombre del fallo perdido al
  recortar), 3 descartados y el puerto que se abre durante la prueba queda como límite.

#### Cualquier lenguaje (Carlos, 12-28: "indistinto del lenguaje de programación")

No se escribe un adaptador por lenguaje; el de .NET se queda y no se amplía. El agente ya sabe probar su proyecto; OrchestOS observa lo que ejecutó
de verdad (comando, resultado, salida) y no depende de su relato.
- Hallazgo: los 134 pasos `Bash` de Claude guardados tenían salida y ok/fallo, pero ninguno el comando (`chat.ts` lo descartaba al unirlo con su
  resultado). Corregido con `stepCommand`.
- Turno real 12-28 (Opus 5.6, proyecto Python temporal, 14 s, sin tareas): corrigió la regla, añadió 2 pruebas y el comando quedó guardado, igual que
  las fotos del proyecto antes y después (`chat_turn_checkpoints`).
- **Refutado por ese turno:** deducir el veredicto de los comandos ejecutados. El agente probó, editó, volvió a probar y mostró el diff en un solo
  `Bash`: el ok es del comando entero y no hay un «después del último cambio» visible.
- **Hecho 12-28, `check_result`:** el agente da el comando que demuestra su trabajo, OrchestOS lo ejecuta sin shell y guarda código, salida y foto del
  proyecto. La fila de cambios dice `Checked`, `Failed` o `Not checked`; si algo se edita después, `Not checked`. El agente ve el fallo y corrige en su sesión.
  Pide permiso si el modo lo pide. Codex en Auto-edit conserva `verify_project`, porque su shell no tiene red.
- Turnos reales: Claude (14 s) y Codex (28 s) la llamaron por su cuenta. Evidencia: `docs/done/evidence/CUPO.1.9.4/`.
- `qa` (gpt-6.2-sol): 5 hallazgos; corregidos la salida recortada y la carpeta en la petición de permiso; 3 descartados.
- Límites: `Checked` dice que ese comando pasó, no que la prueba sea buena; un comando que no ejecuta ninguna prueba y sale con 0 pasa. Tiempo
  límite 300 s; OpenCode puede cortar antes, sin comprobar. Sin turno real en Auto-edit con permiso (solo prueba automática).

### 2. Comparar el resultado real (CUPO.1.9.7)

[Anthropic sobre evaluaciones](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) separa el relato del
estado final. Elegir con Carlos un cambio pendiente real y fijar de antemano la regla de negocio y el resultado observable.
Usar copias independientes desde el mismo commit, con datos sintéticos, sin secretos ni conexiones a producción. Si usa EF Core,
consultar [la estrategia de Microsoft](https://learn.microsoft.com/en-us/ef/core/testing/choosing-a-testing-strategy)
y comprobar las transacciones sobre el mismo motor de base de datos en un entorno aislado. Deshacer archivos no revierte datos.

Comparar CLI directo, chat y Tasks con idéntico pedido, modelo, recursos y estado inicial. Registrar por intento
el diff, la evidencia independiente, aceptación a la primera, intervenciones, minutos perdidos, coste conocido y defectos
posteriores. Ante fallo localizar la primera divergencia entre pedido, delegación, ejecución y verificación. Repetir
los casos dudosos y publicar también los fallos. El 5/19 histórico sirve de contexto, no de grupo de control.

**Salida del piloto.** El caso pasa si Carlos acepta la regla demostrada, se mantienen las pruebas de regresión y
no hay daños ni afirmaciones sin respaldo. Contrastar además una denegación de permisos, una operación interrumpida
y una delegación con alternativa permitida antes de ampliar el uso. Un fallo crítico detiene la ampliación.
Si falta evidencia, el resultado sigue abierto. Un caso acertado no autoriza producción ni demuestra una tasa de éxito.

### 3. Retirar fricción sin perder capacidades

[Anthropic sobre agentes](https://www.anthropic.com/research/building-effective-agents) propone comenzar con soluciones simples.
[OpenTelemetry sobre trazas](https://opentelemetry.io/docs/concepts/signals/traces/) ilustra cómo relacionar operaciones.
Usar primero los turnos, pasos y puntos de recuperación existentes. No se propone instalar otro servicio.

Comparar una delegación y su recuperación con y sin Tasks visibles. Deben conservarse pedido, alternativas, autoría,
diff, evidencia, costes disponibles e historial previo. Probar por separado paralelo e imágenes antes de retirar sus rutas.
Si una capacidad se pierde, conservar esa ruta mientras se resuelve. Si solo cambia la opinión del juez,
registrar la observación sin repetir el trabajo. Mantener los controles objetivos y las protecciones de seguridad.
