# CUPO.1.1 — Dos rechazos por lo mismo: parar, explicar la causa y cambiar de método
Criterio: dónde enganchar la detección sin duplicarla en los dos bucles (CLI y grafo) y cómo conservar el trabajo al parar.
Referencias: `docs/done/evidence/CUPO.1/hallazgos-2026-12-27.md` (datos propios); evals-faq de Hamel Husain (corregir la causa, prueba solo para fallos vistos).

## Qué pasa hoy
El reintento solo recibe "corrige esto sobre tu trabajo actual" (`src/prompts/task/correction.md`). Nada compara un rechazo con el anterior. El tope de 3 vuelve a
cero al relanzar (`src/dashboard/handlers/tasks.ts:808`), también cuando relanza el orquestador solo, tras un aviso automático.

## Qué debe pasar
1. **Detectar.** Archivo nuevo `src/run/repetition.ts`, función pura sobre los `runs` de la tarea (más nuevo primero): devuelve el punto repetido, cuántas veces
   seguidas y los motivos, o `null`. Un punto es:
   - un criterio de `qa_criteria_json` con `pass: false` → su texto normalizado (`normalizeCriterionText`);
   - un check de `checks_json` con salida distinta de 0 → comando más su salida normalizada (sin números, tiempos ni rutas): el mismo comando con otro error es avance;
   - sin ninguno de los dos, los tipos `merge_conflict`, `output_missing`, `integrity` y `contract` → el tipo más el motivo normalizado.
   Los intentos sin veredicto (cupo, red, `unexpected`, parada del usuario, juez ilegible) no cuentan ni cortan la racha.
2. **Parar.** Al segundo rechazo seguido por el mismo punto la tarea queda `paused`, con el worktree conservado, sin lanzar el tercer intento. Un solo punto de
   enganche que valga para `src/cli.ts` (bucle de `task run`) y `src/run/graph-runner.ts`; `pauseCause: 'repeated'`. El motivo guardado nombra el punto y los
   dos motivos del revisor.
3. **Cambiar de método.** `run_task` acepta `cause` y `new_method` (opcionales en el esquema). Si la tarea está parada por repetición o agotó sus intentos,
   sin ambos se rechaza con un error que dice qué falta. Con ambos: se guardan en la tarea, se abre un hilo nuevo del ejecutor (sin `resume.session_id`, con el
   worktree) y el ejecutor recibe causa, método nuevo y lo ya aceptado, no "corrige esto". `new_method` igual al anterior → rechazado.
4. **Una vez sola.** Tras un relanzamiento con diagnóstico, si el primer rechazo es por el mismo punto, solo el usuario puede abrir otro intento: `run_task` en un
   turno automático (`taskEvent`) se rechaza y dice que haga una única pregunta. Un turno escrito por el usuario o el botón Run/Retry abren cuenta nueva.
5. **El contador no se borra solo.** `launchTask` distingue quién lanza (usuario u orquestador); solo el usuario pone `retry_count` a 0.
6. **Aviso automático** (`src/prompts/task-followup.ts`): para una tarea parada así, pide averiguar si el método puede funcionar (herramienta, criterio imposible o
   entorno) antes de relanzar; si el criterio está mal, corregirlo sin bajar lo que pidió el usuario.
7. **Se ve.** La tarjeta de la tarea dice en una línea "Stopped: rejected twice for the same reason" más el punto, con el estilo de sus vecinas y sin párrafos.

## Prueba que manda (primero en rojo)
`src/run/repetition.test.ts` con las secuencias reales, reducidas a fixture (sin rutas personales ni textos largos):
- Mateo: check, check, y el mismo criterio visual 5 veces → para en el 2.º rechazo visual (hoy sigue 3 más).
- Volcán: fotos ×5, recorte ×9 con dos intentos sin veredicto en medio, `cmp` ×4.
- La Cosecha: build y tests ×4; choque de ramas ×6.
- Sanas: rechazo distinto cada vez; mismo comando con otro error; rechazo y luego aprobado → `null`.
Y de punta a punta con un CLI falso, como `src/__tests__/harness-worktree-resume.test.ts`: dos rechazos iguales → una sola pausa, archivos conservados, el
ejecutor no recibe una tercera llamada; `run_task` sin causa → rechazado; con causa → hilo nuevo y texto nuevo; tercer rechazo igual → solo el usuario.
Amplía `src/dashboard/handlers/chat-run-task.test.ts` para `run_task`.

## No tocar
El modelo de cada rol, los permisos, `MAX_RETRIES`, `src/run/qa.ts`, el límite de cupo (CUPO.1.3) y `PLAN.md`. Una corrida sana no cambia de duración ni resultado.
Sin llamadas nuevas a un modelo para detectar. Los textos para modelos viven en `src/prompts/`.

## Gates
`bunx tsc --noEmit`, `bun run lint` y los tests de lo tocado (en paralelo). Si cambia el texto de una herramienta, actualizar su prueba de equivalencia.
