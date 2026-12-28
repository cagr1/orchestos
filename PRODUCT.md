# PRODUCT.md — OrchestOS

Qué es, para quién y qué no hace hoy. Rumbo y estado: `NEXT.md` § Rumbo y `PLAN.md`. Versión anterior (VISION,
PRODUCT, LIMITATIONS de 2026-11): `docs/done/producto-2026-11/`.

## Qué es

- OrchestOS es un entorno local de desarrollo asistido por agentes. Una persona expresa qué quiere lograr, el equipo de agentes ejecuta e itera, y la persona supervisa el resultado, el diff y la evidencia.
- Chat recoge la intención, Dev permite trabajar sobre el proyecto y Workspace expone sesiones, tareas, ejecuciones, evidencia y costos. Son distintas vistas del mismo trabajo.

## Para quién

- Personas que saben qué quieren conseguir aunque no programen. Pueden pedirlo en su idioma, seguir el avance y revisar el resultado sin aprender la arquitectura de agentes.
- Desarrolladores y operadores que delegan trabajo y necesitan inspeccionar cambios, comprobaciones, fallos y costos. Ambos perfiles usan el mismo motor, con el detalle técnico disponible cuando hace falta.

## Rumbo acordado con Carlos · 28 de diciembre de 2026

**Pido un resultado, dejo trabajar al equipo y puedo comprobar qué me entrega, qué queda incierto y cómo recuperar mi trabajo.**
El primer hito es completar un cambio real en un módulo existente bajo supervisión, sea cual sea su lenguaje. El ERP de Carlos (.NET, en Windows) lo
pone a prueba después de quitar lo que estorba en OrchestOS (Carlos, 12-28). Una web sigue siendo
un caso de uso. Una captura bonita o una suite verde por sí solas no demuestran que el módulo cumpla su función.

### Qué conservar, cambiar y retirar

| Decisión de producto | Cómo se reconoce en una entrega |
| --- | --- |
| Conservar la conversación, la memoria aprobada, las herramientas y la colaboración libre | El agente investiga, edita, prueba y corrige en su sesión. Pide ayuda cuando aporta algo. El usuario puede inspeccionar quién hizo qué. |
| Preservar la intención al delegar | Cada colaborador puede consultar el pedido original y sus aclaraciones autorizadas. Recibe su parte y la evidencia pertinente. Si Carlos permite una alternativa, ningún resumen puede convertir la primera opción en obligatoria. |
| Retirar Tasks de la experiencia cotidiana | Pedir ayuda, trabajar en paralelo o crear una imagen debe dejar actividad en la conversación sin exigir administrar otra cola. Se conservan el historial y los trabajos en curso. |
| Separar la verificación de Tasks | La misma modificación recibe las mismas comprobaciones pertinentes, venga del chat o de un colaborador. Un fallo reproducible vuelve con la salida al agente. Si falla el verificador, se conserva el trabajo y se indica qué falta comprobar. |
| Retirar los reintentos provocados solo por opinión del juez | El revisor señala riesgos y cómo reproducirlos. Una duda queda visible. Una prueba fallida sigue fallida. Se mantienen los controles de seguridad y la exigencia de evidencia para aprobar criterios. |
| Conservar la supervisión y la recuperación | El usuario puede revisar el diff, continuar o deshacer dentro de los límites indicados. Se protegen secretos, rutas y operaciones irreversibles. |

### La entrega que buscamos

Ejemplo hipotético para un pedido de evitar facturas duplicadas al reintentar un envío.

> Cambié el registro de facturas. Al enviar dos veces la misma solicitud, la prueba de integración encontró una sola factura.
> Pasaron las pruebas del módulo. Falta probar dos envíos simultáneos. Deshacer restaura archivos, no revierte facturas.

Cada afirmación comprobable debe llevar al cambio y a la ejecución que la respalda sobre esa versión. El usuario ve
**comprobado, falló o sin verificar** por resultado. Si cambia el código relevante, la prueba anterior queda como historial.
Un agente que informa correctamente de una limitación conserva el progreso. El requisito pendiente sigue abierto.

### Por qué empezar por el ERP

El [registro de reintentos](docs/done/evidence/CUPO.1/raiz-reintentos-2026-12-27.md) muestra cómo se perdió una
alternativa permitida en Mateo. En la muestra histórica, 5 de 19 tareas pasaron a la primera. Las 97 conversaciones
terminadas de 99 carecen de una evaluación equivalente. El banco simulado de 59/60 mide decisiones del sistema.
Ninguna cifra establece la calidad actual sobre un ERP.

**Tasks.** Carlos quiere retirar las Tasks visibles. Cada pieza se retira cuando el chat demuestra lo mismo en verificación, colaboración,
historial y recuperación; si una ruta gana, primero se identifica qué aportó. Plan: [piloto](docs/specs/CUPO.1.9.md#piloto-de-entrega-en-erp-net).

## Limitaciones vigentes

- **Concurrencia.** Cada ejecución del grafo espera a que termine una tarea antes de lanzar la siguiente. El dashboard mantiene ejecuciones independientes por proyecto. (`src/run/graph-runner.ts`, `src/dashboard/handlers/run-graph.ts`)
- **Aislamiento.** La ruta de tareas usa worktree con una rama base utilizable. Sin repositorio, con `--sandbox=cwd` o con HEAD separado sin base válida, la política devuelve `cwd`. Los ejecutores de tareas de Claude, Codex y OpenCode exigen worktree. El aislamiento adicional depende del motor, como `workspace-write` en Codex. (`src/run/sandbox-policy.ts`, `src/run/sandbox-policy.ts`, `src/run/executors/external.ts`)
- **Recuperación.** El intento rechazado puede quedar guardado para reanudar. En `cwd`, el código restaura el contenido capturado si logra guardar el intento. Si el proceso muere, el dashboard pausa la tarea que vigilaba. Deshacer una ejecución anterior exige un commit registrado, un árbol limpio y una reversión sin conflictos. (`src/run/harness.ts`, `src/run/harness.ts`, `src/dashboard/handlers/task-run-reconcile.ts`)
- **Variabilidad y QA.** Una misma petición puede producir resultados y veredictos distintos. El revisor es un LLM y puede equivocarse aun cuando el sistema valide la evidencia citada. La ruta de tareas puede omitir el juicio si el perfil indica que la persona programa y faltan criterios y gates de revisión aplicables. (`src/run/executors/single-shot.ts`, `src/run/harness.ts`, `src/run/qa.ts`)
- **Contexto.** El preflight de tareas estima tokens por longitud. Si el margen previsto queda por debajo del mínimo, pausa la tarea antes de llamar al modelo. El margen depende de esa estimación. (`src/context/compress.ts`, `src/run/harness.ts`)
- **Costo.** Las llamadas por intento dependen del motor y de si corre QA. La tarjeta muestra el gasto por intento: dólares equivalentes, o tokens si un intento no trae precio. El grafo admite un tope acumulado que se comprueba entre tareas e intentos. Una ejecución ya iniciada puede superar ese monto. (`src/run/harness.ts`, `src/run/harness.ts`, `src/run/harness.ts`)
- **Aclaración por CLI.** `task run --clarify` pide una sola respuesta abierta. Los verbos amplios y la ausencia de `input[]` activan el aviso de ambigüedad. El comando pregunta también cuando el aviso no se activa. (`src/spec/clarify.ts`, `src/cli.ts`)
- **Datos locales.** El dashboard escucha en `127.0.0.1` y protege su API con un token local. El producto es de usuario único, sin cuentas de equipo ni sincronización remota. SQLite usa `~/.orchestos/db.sqlite` por defecto. Las ejecuciones se acumulan salvo borrado explícito. (`src/dashboard/server.ts`, `src/dashboard/auth-token.ts`, `src/db/sqlite.ts`)

## Qué no es

- Un SaaS multiusuario ni un chat genérico. La conversación está al servicio del trabajo verificable sobre proyectos.
- Un reemplazo de Git ni de CI/CD. Automatiza operaciones Git del flujo de tareas y ejecuta checks declarados o derivados del proyecto. (`src/run/harness.ts`, `src/run/harness.ts`, `src/dashboard/handlers/tasks.ts`)
- Una garantía de corrección ni un sustituto de la revisión humana o de una auditoría de seguridad. QA juzga criterios y puede incorporar gates específicos. El producto coordina los agentes que realizan el trabajo. (`src/run/harness.ts`, `src/run/harness.ts`, `src/run/executors/task-engines.ts`)

## Restricciones de producto

**Harness liviano (Carlos, 2026-09-17).** *"Quiero un harness o orquestador light sin ahogar el trabajo de los agentes cerebro".* Todo runtime
residente nuevo declara su costo en RAM antes de entrar, contra 121 MB medidos ese día (Orca, 1.270 MB). El ahorro sale de dónde corre el
trabajo, nunca de recortarle contexto, herramientas o criterio al modelo que piensa.

**Libertad con verificación — decisión de Carlos (2026-12-01).** *"Quiero un ADE para agentes con supervisión
humana pero con reglas que permitan llegar a un resultado verificado sin sofocar al agente"*, y que transmita su forma
de desarrollar. Las restricciones de hace un año eran necesarias con agentes menos capaces; hoy estorban. Regla para
todo control, existente o nuevo: **guía y verifica; nunca bloquea sin salida ni descarta trabajo**. Límite duro solo
donde hay daño real (rutas protegidas, secretos, acciones irreversibles); lo demás es aviso, dato para QA o corrección
del propio agente. La esencia se queda: equipo por tarea, memoria, contexto, QA con evidencia, revisión humana del
diff. Vara: Orca, T3, bb (getbb.app) — capas sobre el CLI donde el agente itera libre y el humano revisa. Antes
(2026-11-23): "los controles se quedan, falla la calibración"; esta decisión la amplía a todos los controles.
