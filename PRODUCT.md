# PRODUCT.md — OrchestOS

Qué es, para quién y qué no hace hoy. Rumbo y estado: `NEXT.md` § Rumbo y `PLAN.md`. Versión anterior (VISION,
PRODUCT, LIMITATIONS de 2026-11): `docs/done/producto-2026-11/`.

## Qué es

- OrchestOS es un entorno local de desarrollo asistido por agentes. Una persona expresa qué quiere lograr, el equipo de agentes ejecuta e itera, y la persona supervisa el resultado, el diff y la evidencia.
- Chat recoge la intención, Dev permite trabajar sobre el proyecto y Workspace expone sesiones, tareas, ejecuciones, evidencia y costos. Son distintas vistas del mismo trabajo.

## Para quién

- Personas que saben qué quieren conseguir aunque no programen. Pueden pedirlo en su idioma, seguir el avance y revisar el resultado sin aprender la arquitectura de agentes.
- Desarrolladores y operadores que delegan trabajo y necesitan inspeccionar cambios, comprobaciones, fallos y costos. Ambos perfiles usan el mismo motor, con el detalle técnico disponible cuando hace falta.

## Norte actual

- Igualar a Claude Code en la calidad del resultado ante el mismo pedido. Repetir el caso de referencia en un proyecto nuevo y comparar capturas.
- Crear una web desde cero con Carlos, verla en el navegador, señalar cambios e iterar hasta verificar el resultado.

## Principios

- Libertad con verificación. El agente puede editar, ejecutar pruebas y corregir en la misma sesión. Los controles guían, dejan evidencia y conservan el trabajo. Los límites duros se reservan para daños reales.
- Evidencia por tarea. Los checks aplicables corren antes del revisor. Cuando hay criterios de aceptación, QA exige evidencia literal por criterio. El humano conserva la revisión del diff.
- Memoria de proyecto y roles configurables. El sistema reutiliza contexto y aprendizajes aprobados, y permite asignar ejecutor y revisor por separado.
- Orquestación liviana. Reutilizar los CLI, medir la RAM de cada runtime residente propuesto y delegar trabajo sin recortar el contexto ni las herramientas del agente que dirige.

## Limitaciones vigentes

- **Concurrencia.** Cada ejecución del grafo espera a que termine una tarea antes de lanzar la siguiente. El dashboard mantiene ejecuciones independientes por proyecto. (`src/run/graph-runner.ts:173–196`, `src/dashboard/handlers/run-graph.ts:65–99`)
- **Aislamiento.** La ruta de tareas usa worktree con una rama base utilizable. Sin repositorio, con `--sandbox=cwd` o con HEAD separado sin base válida, la política devuelve `cwd`. Los ejecutores de tareas de Claude, Codex y OpenCode exigen worktree. El aislamiento adicional depende del motor, como `workspace-write` en Codex. (`src/run/sandbox-policy.ts:86–103`, `src/run/sandbox-policy.ts:123–149`, `src/run/executors/external.ts:951`)
- **Recuperación.** El intento rechazado puede quedar guardado para reanudar. En `cwd`, el código restaura el contenido capturado si logra guardar el intento. Si el proceso muere, el dashboard pausa la tarea que vigilaba. Deshacer una ejecución anterior exige un commit registrado, un árbol limpio y una reversión sin conflictos. (`src/run/harness.ts:185–211`, `src/run/harness.ts:274–284`, `src/dashboard/handlers/task-run-reconcile.ts:160–169`)
- **Variabilidad y QA.** Una misma petición puede producir resultados y veredictos distintos. El revisor es un LLM y puede equivocarse aun cuando el sistema valide la evidencia citada. La ruta de tareas puede omitir el juicio si el perfil indica que la persona programa y faltan criterios y gates de revisión aplicables. (`src/run/executors/single-shot.ts:35–49`, `src/run/harness.ts:1198–1227`, `src/run/qa.ts:174–184`)
- **Contexto.** El preflight de tareas estima tokens por longitud. Si el margen previsto queda por debajo del mínimo, pausa la tarea antes de llamar al modelo. El margen depende de esa estimación. (`src/context/compress.ts:10–12`, `src/run/harness.ts:491–514`)
- **Costo.** Las llamadas por intento dependen del motor y de si corre QA. El historial registra tokens y costo disponible. El grafo admite un tope acumulado que se comprueba entre tareas e intentos. Una ejecución ya iniciada puede superar ese monto. (`src/run/harness.ts:516–551`, `src/run/harness.ts:1223–1239`, `src/run/harness.ts:1494–1509`)
- **Aclaración por CLI.** `task run --clarify` pide una sola respuesta abierta. Los verbos amplios y la ausencia de `input[]` activan el aviso de ambigüedad. El comando pregunta también cuando el aviso no se activa. (`src/spec/clarify.ts:17–50`, `src/cli.ts:2276–2291`)
- **Datos locales.** El dashboard escucha en `127.0.0.1` y protege su API con un token local. El producto es de usuario único, sin cuentas de equipo ni sincronización remota. SQLite usa `~/.orchestos/db.sqlite` por defecto. Las ejecuciones se acumulan salvo borrado explícito. (`src/dashboard/server.ts:931–944`, `src/dashboard/auth-token.ts:41–60`, `src/db/sqlite.ts:6–18`)

## Qué no es

- Un SaaS multiusuario ni un chat genérico. La conversación está al servicio del trabajo verificable sobre proyectos.
- Un reemplazo de Git ni de CI/CD. Automatiza operaciones Git del flujo de tareas y ejecuta checks declarados o derivados del proyecto. (`src/run/harness.ts:1086–1115`, `src/run/harness.ts:1451–1464`, `src/dashboard/handlers/tasks.ts:698–776`)
- Una garantía de corrección ni un sustituto de la revisión humana o de una auditoría de seguridad. QA juzga criterios y puede incorporar gates específicos. El producto coordina los agentes que realizan el trabajo. (`src/run/harness.ts:1198–1227`, `src/run/harness.ts:1248–1276`, `src/run/executors/task-engines.ts:38–69`)

## Restricción: harness liviano — decisión de Carlos (2026-09-17)

**Pedido textual:** *"quiero un harness o orquestador light sin ahogar el trabajo de los agentes
cerebro"*. Origen: usando Orca, Carlos observa que consume ~2 GB de RAM y concluye que OrchestOS
no debe ir por ahí.

**Medición del 2026-09-17, no estimación** (`ps -o rss=`, ambos corriendo en la misma máquina):

| Proceso | RSS |
| --- | --- |
| OrchestOS (`bun run src/cli.ts dashboard`) | **121 MB** |
| Orca (suma de sus procesos, en ese momento) | **1,270 MB** |

OrchestOS ya es ~10× más liviano. **Eso deja de ser una casualidad y pasa a ser un invariante que
se defiende:** toda propuesta que agregue un runtime residente (swarms, memoria vectorial, índice
persistente, servidor extra) declara su costo en RAM antes de entrar, y se compara contra estos
121 MB. Es el mismo criterio con el que `docs/done/ideas-2026-07.md #64` deja a Serena MCP condicionada a medición
antes/después en vez de adoptarla por fe.

**"Sin ahogar al cerebro" es la otra mitad y limita lo anterior:** liviano no puede significar
recortarle contexto, herramientas o criterio al modelo que piensa. El ahorro sale de *dónde corre
el trabajo* (delegar al ejecutor, que gasta su propio contexto y su propio cupo — medido: 145,664
tokens de Luna que nunca entraron en el contexto del cerebro), no de podar al cerebro.

**Libertad con verificación — decisión de Carlos (2026-12-01).** *"Quiero un ADE para agentes con supervisión
humana pero con reglas que permitan llegar a un resultado verificado sin sofocar al agente"*, y que transmita su forma
de desarrollar. Las restricciones de hace un año eran necesarias con agentes menos capaces; hoy estorban. Regla para
todo control, existente o nuevo: **guía y verifica; nunca bloquea sin salida ni descarta trabajo**. Límite duro solo
donde hay daño real (rutas protegidas, secretos, acciones irreversibles); lo demás es aviso, dato para QA o corrección
en la misma sesión. La esencia se queda: equipo por tarea, memoria, contexto, QA con evidencia, revisión humana del
diff. Vara: Orca, T3, bb (getbb.app) — capas sobre el CLI donde el agente itera libre y el humano revisa. Antes
(2026-11-23): "los controles se quedan, falla la calibración"; esta decisión la amplía a todos los controles.
