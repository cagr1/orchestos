# Cerrados de PUL

- [x] **PUL.1 — Las vistas dicen la verdad.** (Carlos, 2026-12-30, GO del bloque PUL como excepción al alcance: "dejemos de verdad pulido") Health cuenta las tareas
  fallidas; Runs muestra la duración real y no "1m"; el título de una tarea no se corta a 80 caracteres; los textos de Runs salen en un solo idioma.
  Gate en vivo: navegador real (Playwright) sobre copia de la DB: Health '1 paused or failed', Runs 15 s y 1 m 09 s,
  títulos completos; ui:gate settings-shell 35/35 y tasks 43/43. custom-cli falla igual en 2253fe9e, se corrige en PUL.3
  — `docs/done/evidence/PUL.1-live.json`
  Sin delegación: fix chico del cerebro, sin revisor de otro proveedor

- [x] **PUL.2 — Base visual: superficies, botones y controles propios.** Tarjeta distinguible del fondo en los 4 temas, un solo azul, un botón primario, y un `Select` propio
  en lugar de los nativos, en Chat, Dev y Settings. Spec: `docs/specs/PUL.2.md`. Carlos elige sobre capturas de antes y después.
  Gate en vivo: navegador real (Playwright) en los 4 temas; menú pegado a su botón a 80, 100, 125 y 150 %; 13 flujos
  ui:gate en verde. usage-bar, dev-tab-close-running y keybindings ya fallaban o fallan por la misma limpieza que en
  ad6fda67: PUL.3 — `docs/done/evidence/PUL.2-live.json`
  Ejecutado por: claude-sonnet-5-6 · Spec: docs/specs/PUL.2.md

- [x] **PUL.3 — Settings, pestaña por pestaña.** Las 15 de la app, con el inventario de `docs/specs/PUL.3.md`. Requiere PUL.2.
  Gate en vivo: navegador real (Playwright): 15 pestañas en oscuro y claro, título en la misma x (328) en 6 medidas; 14
  flujos ui:gate en verde, entre ellos custom-cli, keybindings y dev-tab-close-running que estaban rotos;
  chat-permissions, model-routing y usage-bar fallan igual en master: PUL.8 — `docs/done/evidence/PUL.3-live.json`
  Ejecutado por: claude-sonnet-5-6 y gpt-6-luna · Spec: docs/specs/PUL.3.md

- [x] **PUL.7 — El modelo registrado es el que respondió.** `resolvedCliModel` (`src/run/executors/external.ts:226`) toma la primera clave de `modelUsage`; Claude Code lista ahí también
  su modelo auxiliar, y turnos de Opus o Fable quedan como Haiku en Runs, Usage y en el modelo con que sigue el chat.
  Gate en vivo: Claude Code real: sesión en Haiku reanudada con Sonnet registra claude-sonnet-5-6. Revisión de
  gpt-6.2-sol: dos avisos teóricos, descartados. No toca la interfaz ni el navegador
  — `docs/done/evidence/PUL.7-live.json`
  Sin delegación: fix chico del cerebro, revisado por qa de otro proveedor

- [x] **PUL.9 — El costo de un turno reanudado es el del turno, no el de la sesión.** `claude --resume` informa `total_cost_usd` acumulado; los tokens de `usage` no acumulan. Se resta el último
  `cost-state` del transcript (`src/run/executors/claude-session-cost.ts`); un intento cortado sin resultado cobra lo que alcanzó a guardar.
  Gate en vivo: Claude Code real, tres turnos reanudados suman 0,00036 USD, igual al total del CLI. Revisión de gpt-6.2-sol: un hallazgo (reintento por inactividad), corregido
  con test. No toca la interfaz ni el navegador. Lo ya guardado: PUL.9.1 — `docs/done/evidence/PUL.9-live.json`
  Sin delegación: fix chico del cerebro, revisado por qa de otro proveedor

- [x] **PUL.4 — Tasks y Runs: primero lo que pide atención.** Orden por atención, motivo y acción en la fila, IDs en el detalle; incluye la tarjeta de tarea pausada. Requiere PUL.2.
  Gate en vivo: navegador real con las tareas y runs de este repo en una copia, oscuro y claro. Flujos: tasks 43/43, project-tabs 40/40, runs-graph 16/16, custom-cli 14/14,
  task-repeated 11/11 y task-stop 4/4. Revisión de gpt-6.2-sol: seis hallazgos, cinco corregidos; el sexto (Run sin rol Executor) ya lo resuelve el aviso del servidor.
  Sin probar: restart-mid-run (solo se actualizó cómo busca la fila). qa-negative falla igual en la versión anterior y model-routing ya fallaba: PUL.8
  — `docs/done/evidence/PUL.4-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.4.md

- [x] **PUL.9.1 — El costo de Claude ya guardado se corrige.** GO de Carlos (12-30: "debemos poner el costo exacto siempre"). 90 de 228 runs: 91,35 → 45,75 USD, restando solo en la entrada
  del ejecutor (la estimación previa, 45,66, restaba también al revisor). 24 de 25 sesiones cuadran con el total de Claude; la otra (`ee616a76`) tiene un turno que OrchestOS no guardó.
  Copia previa: `~/.orchestos/db.sqlite.pre-PUL.9.1-20261230`. Sin gate en vivo: corrección única de datos, comprobada contra los transcripts.

- [x] **PUL.6 — Las pestañas de proyecto dicen la verdad.** GO de Carlos (12-30). Quedan General, Context (`CONTEXT.md` como documento), Skills, Lessons y Danger zone, más Tasks, Runs y Plan
  hasta PUL.5; fuera Memory y Specs (su mecanismo sigue). Cada skill dice cuándo se usa y se apaga por proyecto, incluidas las incorporadas y las pro; `qa-structured` no, es el método del
  revisor. El aviso "OrchestOS … available" pasa abajo a la izquierda (GO de Carlos, 12-30).
  Gate en vivo: navegador real, cada pestaña mirada en oscuro y claro. Flujos: project-tabs 26/26, skills-library 16/16, project-delete 12/12; aud25-ui, keybindings, lessons y
  project-isolation en verde. Revisión de gpt-6.2-sol: cuatro hallazgos, los cuatro corregidos. Sin la regla de apagado, 3 de 6 pruebas nuevas fallan. Suite completa: al cierre del lote.
  — `docs/done/evidence/PUL.6-live.json`
  Ejecutado por: claude-sonnet-5-6 · Spec: docs/specs/PUL.6.md

- [x] **PUL.5 — El trabajo sale de Settings.** Elegido por Carlos (12-30). Pestaña central "Work" en Dev, desde el menú del proyecto, con Tasks (y búsqueda), Runs y `PLAN.md` como
  documento; fuera el tablero y la tabla. "Explain" pasa al detalle de la tarea como "Run preview". La evidencia de Chat y Dev, Health y la paleta abren Work. Work relee al abrirse.
  Gate en vivo: navegador real con las tareas y runs de este repo en una copia, oscuro y claro. Flujos: tasks 42/42, plan-doc 12/12, runs-graph 14/14, shell-look 76/76, custom-cli 14/14,
  project-tabs 25/25, keybindings 42/42, aud25-ui 15/15, restart-mid-run 34/34, chat-retry-report 23/23. Revisión de gpt-6.2-sol: siete hallazgos, cinco corregidos; ampliar el Browser tapa
  Work igual que tapa el hilo, y el clic en su pestaña lo devuelve; el estado de Git salió de Context en PUL.6. auto-flow y ver32-live siguen rojos: PUL.8.
  Corregido el mismo día: Carlos no la encontraba porque solo se abría desde el menú `⋯`; Work es ahora la primera pestaña de Dev, fija y sin cerrar. dev-session-tabs 65/65, plan-doc 13/13.
  — `docs/done/evidence/PUL.5-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.5.md

- [x] **PUL.10 — Las lecciones aprenden de verdad.** GO de Carlos (12-30). Fuera el porcentaje, que era un valor fijo; cada lección está en Proposed, In use u Off. A la tarea entran solo las que
  comparten palabras con ella y con su condición; un fallo ya no las apaga. La fila dice en cuántos runs se usó y si el fallo se repitió. Health deja de contar propuestas apagadas.
  Gate en vivo: navegador real, oscuro y claro. Flujos: lessons 18/18, project-tabs, aud25-ui y project-isolation en verde. Revisión de gpt-6.2-sol: seis hallazgos, cinco corregidos (flujo viejo,
  una lección larga dejaba fuera a las demás, contaba como usada sin ejecutor, "were" bastaba para entrar, faltaba la prueba de dos fallos); el tope de 15 en el chat se queda. Rojas sin el arreglo.
  — `docs/done/evidence/PUL.10-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.10.md

- [x] **PUL.8 — Los flujos viejos en rojo, al día.** Uno señalaba un fallo real: al guardar permisos o modelos en Settings, el chat ya abierto en Chat o Dev seguía con lo anterior; ahora lo relee. La barra de cupo dice "used".
  Los demás exigían reglas que ya cambiaron: roles opcionales (USO.78), rojo solo por encima de 90 %, la tarea se pide (CUPO.1.9), solo Manual la retiene (USO.86), el juez devuelve una vez y después anota.
  El rechazo de `qa-negative` lo provoca ahora un CLI de prueba que siempre escribe mal; el juez sigue siendo real.
  Gate en vivo: navegador real con agentes reales: chat-permissions 9/9, model-routing 24/24, usage-bar 21/21, qa-negative 25/25, auto-flow 36/36, ver32-live 13/13. En 1 de 4 corridas de qa-negative la respuesta del juez no se
  pudo leer y la tarea terminó "not reviewed", como está previsto.
  — `docs/done/evidence/PUL.8-live.json`
  Sin delegación: fix chico del cerebro, sin revisor de otro proveedor

- [x] **PUL.11 — Work vuelve a Settings de cada proyecto.** (Carlos, 12-30: ocupaba el área de trabajo sin sentido) Tasks, Runs y PLAN.md son pestañas del proyecto en Settings; Dev ya no tiene pestaña fija. "View run" de Chat y Dev,
  Health, la paleta y la búsqueda de Settings llegan ahí. "Back to app" vuelve al proyecto que estaba abierto. Una pestaña Work guardada de antes se ignora.
  Gate en vivo: navegador real, oscuro y claro. Flujos: project-isolation 13/13, project-tabs 25/25, plan-doc 12/12, keybindings 42/42, shell-look 76/76, dev-session-tabs 65/65, aud25-ui 15/15, runs-graph 14/14, tasks 42/42,
  custom-cli 14/14, restart-mid-run 34/34, model-routing 24/24, auto-flow 36/36. Revisión de gpt-6.2-sol: dos hallazgos; corregido el regreso al proyecto; el otro (elegir en la búsqueda la pestaña ya abierta no relee) se deja.
  — `docs/done/evidence/PUL.11-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.11.md

- [x] **PUL.12 — Una skill se añade con su enlace y de verdad actúa.** Se acepta el enlace del repo, `owner/repo`, una carpeta o el `SKILL.md`; con varias skills se elige de una lista. Se guarda la carpeta entera, hasta 256 KB el
  `SKILL.md`, y las de biblioteca se pueden quitar. El chat por CLI recibe nombre, descripción y ruta de cada skill encendida y la lee cuando encaja; por API no se anuncia. Una añadida entra apagada: se enciende en cada proyecto.
  Gate en vivo: navegador real contra GitHub: `rileycx/better-microcopy`, `gwevans/skills` y `heydamir/unslop` añadidas desde la pantalla, y la lista de 20 de `anthropics/skills` en oscuro y claro. Chat real (Claude Haiku): apagada no
  lee la skill; encendida lee su `SKILL.md` y la respuesta cambia. skills-library 19/19. Codex y los CLI genéricos, sin turno real.
  Revisión de gpt-6.2-sol: siete hallazgos; corregidos cuatro (tag confundido con rama, carpetas anidadas, repo con una sola skill válida, tope de la tarea). Se dejan: resto invisible si el proceso muere al guardar (se limpia al
  reinstalar), lectura de toda la biblioteca con skills antiguas de un solo YAML, y la etiqueta según el agente por defecto y no el de cada sesión.
  — `docs/done/evidence/PUL.12-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.12.md

- [x] **PUL.13 — Context enseña lo que el agente lee.** La pestaña pasa a llamarse Instructions: una fila por archivo (`AGENTS.md`, su override de Codex, `CLAUDE.md`, el global) con quién lo lee, y se edita o se crea ahí sin pisar
  cambios hechos fuera. `CONTEXT.md` ya no sustituye nada: la tarea recibe siempre el resumen del proyecto. El ejecutor por API recibe el `AGENTS.md` real (o `CLAUDE.md`), hasta 32 KB; a los CLI no se les repite. Fuera
  `orchestos context compress` y su endpoint.
  Gate en vivo: navegador real, oscuro y claro: lista, abierto, editando, conflicto, error al crear y creado. project-tabs 26/26, keybindings 42/42. Lo que recibe la API se comprobó con un proveedor de prueba, sin llamada real de pago.
  Revisión de gpt-6.2-sol: cuatro hallazgos, los cuatro corregidos; además, abrir otra fila ya no borra un borrador sin guardar. Un `AGENTS.md` vacío sigue dejando paso a `CLAUDE.md` en la API, a propósito.
  — `docs/done/evidence/PUL.13-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.13.md

- [x] **PUL.14 — Los ajustes que ya hay dicen lo que hacen.** Auditados 116 controles contra el código; corregidos 17. La URL de Ollama se usa de verdad; "In model picker" también quita el CLI del chat; Auto-clean pide confirmación y dice qué
  borra, también al acortar el plazo; quitar un CLI revisa todos los proyectos; un fallo de carga muestra error y "Retry", no ajustes vacíos; Health pone "—" si no tiene el dato; la clave del entorno se ve como tal. Tooltips en Base branch y
  "Do you write code?"; Model routing nombra el proyecto. El buscador encuentra dictado, cierre de pestaña y atajos.
  Gate en vivo: navegador real, oscuro y claro. settings-controls (nuevo) 41/41, composer-picker 11/11, model-routing 24/24. Ajustes, almacenamiento y reset simulados en el flujo; sin probar contra un Ollama real en otra URL.
  Revisión de gpt-6.2-sol: seis hallazgos; corregidos, salvo que "$0.00" sin ejecuciones se deja porque es cierto. Language queda en PUL.14.1.
  — `docs/done/evidence/PUL.14-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6 · Spec: docs/specs/PUL.14.md

- [x] **PUL.14.1.1 y PUL.14.1.2 — Toda la interfaz sale de un catálogo; español completo.** `src/dashboard/app/src/i18n`: la clave es el texto en inglés, el idioma se carga al elegirlo y cambia sin recargar. Unos 1.100
  textos; también los avisos del servidor. Language es un menú; sin elección, arranca en inglés. `scripts/check-i18n.ts` (en `bun run lint`) falla con un texto sin declarar, una clave que falta o sobra, un hueco o un plural mal;
  probado en rojo y verde.
  Gate en vivo: navegador real, oscuro y claro. languages (nuevo, 24 vistas en español) 10/10, settings-pages 33/33, settings-shell 35/35, shell-look 76/76, keybindings 42/42, settings-controls 41/41, appearance 23/23.
  shell-look falló una vez de tres, con otros procesos corriendo: midió a mitad de una animación.
  Revisión de gpt-6.2-sol: cinco hallazgos; tres corregidos. Se dejan dos: un aviso de actualización ya visible no cambia de idioma, y un título que contenga " · Scenario added: " se lee como escenario.
  Límite: el check no ve un `msg()` pintado sin `t()`; eso lo caza el flujo `languages` solo en las vistas que recorre (no entra en tareas en curso ni en diálogos).
  — `docs/done/evidence/PUL.14.1.2-live.json`
  Ejecutado por: gpt-6-luna, claude-sonnet-5-6 y claude-opus-5-6

- [x] **PUL.14.1, 14.1.3 y 14.1.4 — Nueve idiomas.** Inglés, español, francés, alemán, portugués (Brasil), japonés, coreano, chino simplificado y ruso; 1.091 textos cada uno. Añadir otro es un archivo y dos líneas en `i18n/index.ts`.
  Tradujo claude-sonnet-5-6; revisó gpt-6.2-sol: 100 correcciones aplicadas (79 en coreano, que había dejado términos en inglés; se rehízo). Nadie nativo los ha leído.
  Gate en vivo: navegador real. languages: fr y de 14/14; pt-BR, ja, zh-Hans y ru 22/22; ko 6/6. Alemán y japonés, también en claro. El dictado sigue solo en español, inglés o automático.
  — `docs/done/evidence/PUL.14.1.4-live.json`
  Ejecutado por: claude-sonnet-5-6 y claude-opus-5-6
