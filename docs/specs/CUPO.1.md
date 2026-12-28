# CUPO.1 — Una tarea no puede comerse el cupo (Carlos, 2026-12-26: "no puede volver a pasar nunca más")
Datos: `docs/done/evidence/NORTE.2/consumo-2026-12-26.md`. Prioridad máxima: antes que NORTE.2 y USO.74.2. Excepción al alcance, pedida por Carlos.

## Causa de fondo
1. **Ya pasaba y nadie lo miraba.** Intentos fallidos de una misma tarea desde octubre: 18 en prueba5, 13 en Demo Agro, 7 en portfolio-mateo, 6 en Prueba4.
   Estaba en la tabla `runs`; ningún check la lee.
2. **El tope existe pero se borra.** `MAX_RETRIES = 3` (`src/run/qa.ts:416`); al volver a encolar, `retry_count = 0` (`src/dashboard/handlers/tasks.ts:809`).
3. **El reintento sigue el mismo hilo** (`t.resume`, `src/run/harness.ts:439`): 25 k → 260 k de contexto, 99,4 % releído.
4. **El cupo se conoce en vivo y no se usa.** Codex lo manda en cada paso; el harness solo pausa si el proveedor ya devolvió error (`harness.ts:966`).
5. **Las reglas eran texto, y dos decían lo contrario:** "informar el cupo, nunca detenerse" (12-22) y "un tope solo limita" (10-13). La que sí aplicaba
   ("mismo fallo tras 2 intentos → volver al usuario") no la hace cumplir nada.
Sin verificar: por qué corridas anteriores más grandes no agotaron el cupo (peso por modelo, sesiones a la vez, tamaño del hilo). Es el primer paso.

## La prueba que manda (primero, en rojo)
Repetición de la tarea de fotos con un CLI falso que emite su secuencia real de rechazos y de cupo. Hoy: 7 intentos, 64 puntos. Verde: se detiene al segundo
rechazo por el mismo motivo, conserva los archivos y pregunta una vez. Relanzar desde el orquestador no lo salta.

## Pasos
1. **CUPO.1.1 Tope real.** Los intentos se cuentan en `runs`, no en un contador que se borra. Solo el usuario abre más. Un check que falla por algo ajeno a los
   archivos de la tarea (hoy, las pruebas de la web) no gasta intento ni relanza al ejecutor.
2. **CUPO.1.2 Reintento limpio.** Hilo nuevo con el motivo, los archivos y lo ya aceptado. Meta: no empezar por encima del doble del primer intento (25 k hoy).
   **Hecho 12-28.** Mismo hilo solo si no hubo rechazo: pausa, primer archivo que falta o choque de ramas. Con Codex real, tokens de cada intento: 91 k → 74 k → 36 k.
   Fuentes: [Claude Code](https://code.claude.com/docs/en/best-practices) pide empezar de cero tras dos correcciones fallidas; [Codex](https://learn.chatgpt.com/guides/best-practices.md)
   prefiere el mismo chat si el problema no cambia. Manda el plan de Carlos y el dato propio (25 k → 260 k en un hilo).
3. **CUPO.1.3 Gasto a la vista.** La tarjeta muestra los puntos gastados y en qué intentos. Sin límite ni pausa por gasto (Carlos, 12-28).
   **Hecho 12-28** en dólares equivalentes, o tokens si un intento no trae precio. No en puntos de cupo: con varias sesiones a la vez no se sabe de quién es cada punto.
4. **CUPO.1.4 Retirado (Carlos, 12-28):** bloquear por cupo es otro límite.
5. **CUPO.1.5 Stop para de verdad:** no arranca el turno de aviso que estaba en espera. **Hecho 12-28:** el resultado queda en el chat; parar una tarea tampoco abre turno.
6. **CUPO.1.6 Aprender = check.** `method:report` lista tareas con más de 3 fallos y errores repetidos, y falla si uno repetido no tiene test, gate o hook que
   lo cace. Una lección que solo es texto cuenta como abierta. Con los datos de octubre tiene que salir en rojo.
   **Hecho 12-28:** `scripts/method-repeats.ts`; los checks se registran en `docs/method-checks.json` y lo abierto sale también al arrancar la sesión.

## No tocar
El modelo de cada rol; las corridas sanas no deben notar nada (misma duración y resultado).
