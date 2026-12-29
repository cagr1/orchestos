# Bloque CUPO — cerrados

- [x] **CUPO.1.7 — El veredicto del juez se lee aunque lleve una frase delante.** (Cerrado 2026-12-27; pedido de Carlos)
  `parseCompleteJson` (`src/run/qa.ts`) acepta narración en líneas anteriores al veredicto. Sigue rechazando JSON truncado, dos objetos, texto posterior y
  narración con comillas dobles, corchetes o llaves. Casos: las tres respuestas reales del 12-18 y 12-21 (reconstruidas: la base guarda solo su inicio).
  Rojo con el código anterior (1 fallo), verde después: 127 pruebas en tres archivos, 0 fallos; `tsc` y lint limpios. Revisión qa (Codex): dos respuestas
  ambiguas que aprobaban, sangría sin leer y una expresión regular cuadrática → corregidas, sin segunda vuelta de qa.
  Ejecutado por: claude-opus-5-6 (fix chico)

- [x] **CUPO.1.1 — Dos rechazos por lo mismo: parar, explicar la causa y cambiar de método.** (Cerrado 2026-12-27; pedido de Carlos)
  `src/run/repetition.ts` compara los rechazos guardados en `runs`; `runTask` para al segundo seguido por el mismo punto, conserva el worktree y deja la tarea
  `paused`. Relanzar exige `cause` y `new_method`, abre hilo nuevo, y el orquestador solo puede hacerlo una vez: después decide el usuario. Solo el usuario pone
  el contador a 0. El método nuevo no recupera intentos: si ya se gastaron 2 de 3, tiene uno.
  Evidencia: `ui:gate task-repeated` 3/3 (dashboard real, ejecutor y juez simulados: 2 llamadas, no 3), comprobante
  `docs/done/evidence/CUPO.1.1-live.json`, tarjeta vista en captura;
  secuencias de Mateo, Volcán y La Cosecha en `src/run/repetition.test.ts`; suite completa por partes, 0 fallos; `tsc` y lint limpios. El primer spec no se
  probó en rojo antes del código. Revisión qa (Codex), tres vueltas: 6, 7 y 4 hallazgos; corregidos salvo dos descartados (rutas `./build` y `./dist` son errores
  distintos; un criterio de archivo imposible debe parar). Los dos últimos arreglos, de una línea, tienen prueba y no volvieron a qa.
  Sin cubrir: un rechazo del juez sin criterios ni checks no se detecta como repetido.
  Ejecutado por: claude-sonnet-5-6 (código y primera corrección), claude-opus-5-6 (segunda corrección y gate)

- [x] **CUPO.1.2 — Cada reintento empieza en un hilo limpio.** (Cerrado 2026-12-28; Ejecutado por: claude-opus-5-6)
  Lleva la tarea entera, el motivo una vez, los archivos que cambió y lo aceptado. Evidencia: `docs/done/evidence/CUPO.1.2-live.json`, tres intentos con Codex real en `docs/done/evidence/CUPO.1.2-medida.json`, `harness-worktree-resume.test.ts`.
- [x] **CUPO.1.3 — Se ve cuánto gastó cada tarea y en qué.** (Cerrado 2026-12-28; Ejecutado por: claude-opus-5-6)
  Total, intentos, parte fallida y una barra por intento, con la revisión aparte. Evidencia: `docs/done/evidence/CUPO.1.3-live.json`, `ui:gate task-repeated` 9/9 con captura, `task-spend.test.ts`.
- [x] **CUPO.1.5 — Stop no deja arrancar otro turno.** (Cerrado 2026-12-28; Ejecutado por: claude-opus-5-6)
  Descarta los avisos en espera de esa sesión y para el que acabe de abrirse. Evidencia: `docs/done/evidence/CUPO.1.5-live.json`, `chat-stop.test.ts`, `chat-followups.test.ts`, `ui:gate chat-stop` 26/26 y `task-stop` 4/4.
- [x] **CUPO.1.9.9 — Resume recoge lo que cambió en el proyecto.** (Cerrado 2026-12-28)
  `syncWorktreeWithProject` (`src/run/sandbox.ts`) mueve la copia al estado actual del proyecto, con o sin commit, y deja encima el trabajo del agente. Sin choque
  se verifica sin llamar al agente; con choque recibe los marcadores y no gasta intento. Si git falla, la copia vuelve a su base. Fuente: `git help merge-tree` 2.50.1.
  Gate en vivo: navegador y dashboard real, `ui:gate chat-retry-report` 23/23 sin el rodeo que reparaba el archivo; comprobante `docs/done/evidence/CUPO.1.9.9-live.json`.
  Ejecutor y revisor simulados; orquestador real. Rojo sin la llamada: 3 pruebas de `harness-worktree-resume.test.ts`.
  Revisión qa (Codex): 6 hallazgos, 3 corregidos con prueba (copia a medias si git falla, índice perdido, choque con lo que dejó el script de preparación), sin segunda vuelta.
  Sin cubrir: si el usuario ya incorporó todo el trabajo se vuelve a llamar al agente; una salida que el proyecto pasa a ignorar deja de verse; si el agente
  resuelve el choque pero el check falla, ese intento se cobra.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.8 — Lo ya corregido tiene prueba: la tarea arranca en un proyecto nuevo y la web se abre sola.** (Cerrado 2026-12-28)
  Gate nuevo `ui:gate project-new`: carpeta vacía, sin roles, un archivo sin guardar, `.orchestos` ignorado o no, y la web cargada en el Browser abierto al
  arrancarla el agente.
  Fallo hallado y corregido: sin identidad de git el primer commit no se hacía, pero `ensureGitForEmptyProject` daba el proyecto por listo y la tarea habría
  corrido sin copia aislada. Ahora exige un commit; si no lo hay, queda el botón "Initialize git".
  Gate en vivo: navegador y dashboard real, 12/12 con captura mirada; comprobante `docs/done/evidence/CUPO.1.8-live.json`. Agentes y diálogo de carpeta
  simulados; el arranque del servidor se pide por la API como agente. Rojo probado en la prueba unitaria y en el gate.
  Revisión qa (Codex): 2 hallazgos, corregidos, sin segunda vuelta.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.6 — Un error repetido sin check pone en rojo el método.** (Cerrado 2026-12-28)
  `bun run method:report` lee las corridas reales (más de 3 fallos en una tarea) y los ítems que fallaron dos veces tras cerrarse. Sale con error si alguno no
  tiene un test, gate o hook que exista (`docs/method-checks.json`), o si volvió a fallar después de registrarlo. Lo abierto sale también en `bun run next`.
  Datos reales: 13 casos, 4 de tareas y 9 de ítems. Uno estaba abierto (USO.27, el panel de uso fuera del tema): ahora tiene su paso en
  `ui:gate shell-look`, probado en rojo con el defecto original.
  Al correrlo salió un fallo intermitente del gate con causa en el producto: Settings mostraba "Executor" hasta cargar la configuración y luego lo quitaba.
  Corregido en `src/dashboard/app/src/api/settings.ts`. Gate en vivo: navegador y dashboard real, 76/76 tres veces seguidas; antes fallaba más o menos una de
  cada dos. Comprobante `docs/done/evidence/CUPO.1.6-live.json`.
  Sin revisión qa. Sin cubrir: comprueba que la prueba existe y se llama así, no que de verdad cace el error; eso se mira al registrarla.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.9.2 — Saber en qué paso fallan las tareas.** (Cerrado 2026-12-28)
  Matriz de las 73 corridas guardadas: de 60 fallos, 30 ocurren en el juez con los checks ya en verde (101 de 212 min), 13 en los checks, 7 en la entrega,
  7 al unir con la rama y 3 antes. Desde el 12-21, 8 de 11 en el juez. Decide: lo siguiente es medir al juez con las marcas de Carlos.
  Evidencia: `docs/done/evidence/CUPO.1/donde-fallan-2026-12-28.md`. Sin cubrir: ninguna corrida es posterior a los arreglos del 12-27.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.9.4 — Lo objetivo lo decide el código.** (Cerrado 2026-12-28)
  En Tasks, desde los criterios tipados llegan al juez 22 de 69: 2 objetivos, 11 mixtos y 9 de opinión (antes, 29 de 29). `create_task` avisa ahora de que
  la consola y el desborde ya los comprueba el código: esos criterios pasaron de 3 de 3 pedidos a 0 de 6. Pedir "un hecho por criterio" se probó y empeora.
  En el chat, `check_result` (12-28). Evidencia: `docs/done/evidence/CUPO.1.9.4/criterios-2026-12-28.md`.
  No visto en vivo: probado con Opus sobre pedidos guardados, sin un turno en el dashboard.
  Sin delegación: una frase en un archivo.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.9.1 — Medir al juez contra Carlos.** (Cerrado 2026-12-28)
  15 juicios marcados por Carlos con motivo: el juez acertó 13. TPR 5 de 7, TNR 8 de 8. Los errores son rechazar un documento entero por un criterio y una foto que
  luego se quedó. Lo visual lo decide Carlos. Evidencia: `docs/done/evidence/CUPO.1.9.1/resultado.md`. Sin cubrir: casi todo son fotos.
  Sin delegación: solo medición y documentos.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.9.5 — Un juez que mire una cosa a la vez.** (Cerrado 2026-12-28)
  Decidido con las marcas de Carlos: no se parte en varios jueces, porque acertó 13 de 15. Recibe solo lo que el código no comprueba (CUPO.1.9.4) y da hallazgos.
  Se entrega con CUPO.1.9.6; mismo gate en vivo: `docs/done/evidence/CUPO.1.9.6-live.json`.
  Sin delegación: decisión sin código propio.
  Ejecutado por: claude-opus-5-6
- [x] **CUPO.1.9.6 — Un rechazo del juez no le cuesta trabajo al agente.** (Cerrado 2026-12-28)
  Un hallazgo normal vuelve una vez al agente, solo ese punto; si sigue, o el agente explica que no aplica, la tarea termina con la nota. Lo visual nunca vuelve.
  Lo grave (acceso, secretos, datos personales, pagos, pérdida de datos) no termina nunca como nota: tras una vuelta pausa, y el orquestador lo convierte en un
  test que falle o pregunta. En un turno automático no puede aceptar el trabajo por su cuenta. Los checks siguen bloqueando.
  9 escenarios nuevos o cambiados, en rojo antes. `bun run rejections` 59/60, igual que antes. Gate en vivo 11/11: `docs/done/evidence/CUPO.1.9.6-live.json` (agente y juez simulados).
  Juez real (Opus 5.6) con 5 casos sin fotos: marcó grave un login sin contraseña y una pérdida de facturas, y normal un documento y una página. También rechazó
  un login correcto por no ver la ruta HTTP: hoy eso cuesta una vuelta y acaba en nota.
  Revisión `qa` (gpt-6.2-sol): 4 hallazgos, 3 corregidos con test. Descartado: en un turno que abre Carlos, que él dé el sí a aceptar algo grave depende del
  texto del orquestador, no de un control. Sin cubrir: ninguna tarea real de Carlos con estas reglas todavía.
  Sin delegación: el motor ya estaba leído y el cambio eran pocas líneas.
  Ejecutado por: claude-opus-5-6

- [x] **CUPO.1.9.8 — Aviso si dos chats editan a la vez en el mismo proyecto.** (Cerrado 2026-12-29; GO de Carlos 12-28)
  Cada chat muestra una línea, `Also editing this project: <título>`, cuando su respuesta en curso y la de otro chat ya editaron archivos. Solo avisa: no bloquea.
  No cuentan leer, una edición fallida, un archivo de fuera ni una respuesta terminada. El estado en vivo no pasa a "Failed" por el aviso.
  Fuera: buscado el 12-29; la práctica común es un worktree por agente, y no se encontró documentación de Claude Code, Codex o Cursor sobre un aviso propio.
  Comprobante: dos Claude reales, cada uno avisa una vez — `docs/done/evidence/CUPO.1.9.8-claude-real.json` (carpeta sin git: con git, el candado `writer-lock` de Carlos frena al
  segundo chat antes de que escriba); `ui:gate chat-shared-project` 5/5, agente simulado — `docs/done/evidence/CUPO.1.9.8-live.json`, captura `CUPO.1.9.8-aviso.png`.
  Límites: lo que cambia un comando de terminal no se detecta; el primer chat se entera en su siguiente paso, no al instante.
  Ejecutado por: claude-opus-5-6 · qa (Codex): 4 hallazgos, 3 corregidos, 1 descartado (con tres chats, nombrar a los otros dos es correcto)
