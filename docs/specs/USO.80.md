# USO.80 — Ver qué rol actúa

Criterio: decide qué fase emite el harness y cómo se muestra sin romper la regla de UI.24 (color solo como estado).

## Problema (verificado 12-16)

La tarjeta de tarea en curso no sabe qué rol actúa. `TaskCard.tsx:176-199` solo lee pasos `agent_activity`; el harness
no persiste el inicio de ninguna fase: el ejecutor (`harness.ts:571-587`), los checks (`runChecks`, `harness.ts:1154`)
y el juez (`runQA`, `harness.ts:1370`) corren sin dejar fila en `run_steps`. Rol y modelo aparecen solo al terminar
(`TaskCard.tsx:466-478`).

## Cambio

1. **Paso `phase` en `run_steps`.** `step-event.ts:30` suma `'phase'`; migración que amplía el CHECK de tipos (mismo
   patrón que `migrate.ts:1556/1577/1598`). Contenido: `{ phase: 'executor' | 'checks' | 'reviewer', agent, model }`.
   Se emite al entrar a cada fase en las tres líneas citadas; reintentos vuelven a emitir `executor`. Revisor omitido
   (`harness.ts:1355`) emite `reviewer` con `skipped: true`. `chat-sessions.ts:283` lo salta como a `agent_activity`.
2. **Fila de fases en la tarjeta en curso.** `Executor → Checks → Reviewer` (sin Orquestador: no es una fase del
   harness, la tarea ya la creó). La activa lleva el glifo animado de UX.2b y nombra agente y modelo
   ("Codex · gpt-6-luna"); las pasadas quedan quietas con check; las futuras atenuadas; revisor omitido tachado.
   Vale igual en Solo. Movimiento reducido respetado. Al terminar la tarea la fila desaparece (el resultado ya lo dice).
3. **Color:** el activo usa `--app-accent`, los demás neutros (UI.24). Color propio por rol elegible en Settings queda
   **fuera** salvo GO explícito (ver Decisión).

Prototipo: `docs/specs/USO.80-proto.html`.

## Qué no tocar

`ActivityGlyph.tsx` (se reutiliza tal cual), la línea de actividad de UX.2a, el reporte final de la tarjeta.

## Verificación

- Test del harness: una corrida con fakes deja `phase` executor → checks → reviewer en orden; con revisor omitido,
  `skipped`; con reintento, dos `executor`. Rojo sin el cambio.
- Test de migración sobre una DB con el CHECK viejo.
- Gate en vivo `uso80-phases`: tarea real; captura de cada fase activa y vídeo; la etiqueta cambia < 2 s tras el paso.

## Decisión de Carlos

Color por rol configurable en Settings (lo pedía el ítem) vs. un solo acento para la fase activa (recomendado: UI.24
y `UX.md` dejaron color fuera de la selección; la fila ya dice rol y modelo en texto).
