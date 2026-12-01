# DREAMING.md — 2026-12-01

> Análisis automático (scheduled task). `runs-summary.json` exportado 2026-11-30T20:43Z: **17 runs nuevos** respecto al
> informe del 2026-11-30. La ventana ya no trae gates: 12 `chat`, 6 `fix` y 2 `implement` (todos de uso real, Demo
> Agro). Primer run real con `qa_verdict: pass` (`7690ea15`).

## Runs analizados
- Total: 20 runs
- Periodo: 2026-11-29T23:03Z → 2026-11-30T17:42Z
- failed: 7 | blocked: 1 | done: 12 | qa_failed: 7
- Composición: 12 `chat` (claude-opus-5-5, todos `done`), 6 `fix` + 2 `implement` (gpt-6-luna). Costo exportado: USD 3,267
  (chat USD 2,99; tareas USD 0,28).

## Patrones detectados

### Tareas de Demo Agro: 7/8 fallan antes del primer `pass`
- Evidencia: `ff60be78`, `cd989239`, `a2d4417f` (implement, 2026-11-29), `ccc81b34`, `53c647bc`, `ee222f4b`, `7afb3385`
  (fix, 2026-11-30) → `failed`; `eeea58d6` → `blocked`; `7690ea15` (14:53Z) → `pass`.
- Frecuencia: `task_class: fix` 4/6 fallidas + 1 bloqueada (83 %); `implement` 2/2 en la ventana (100 %).
- Cronología frente a los fixes (UTC): USO.61-A 12:39Z, USO.61-B 13:42Z, USO.62 14:21Z. Antes de USO.61-A: `ccc81b34`
  "missing declared output(s)" (7 rutas) y `eeea58d6` bloqueado. Después: ya no aparece ningún `missing declared
  output` ni bloqueo, y la tarea llega a `pass` a la 4.ª vuelta. Primera evidencia de run a favor de USO.61/62.

### Mismo error de `tsc` en 2 runs seguidos: `React` como global UMD
- Evidencia: `53c647bc` (14:09Z) y `ee222f4b` (14:47Z), gpt-6-luna, `checks_failed: 1`.
- qa_reason recurrente: "check failed: bunx tsc --noEmit exit 2 … src/main.tsx(2,54): error TS2686: 'React' refers to a
  UMD global, but the current file is a module".
- Lectura: el reintento (USO.61-B, mismo agente sobre su trabajo) recibió el mismo error y no lo corrigió en la 2.ª
  vuelta; recién la 3.ª/4.ª pasó. Sugiere que el feedback del check no llega con suficiente foco al reintento, o que el
  tail de stdout es lo único que ve el agente.

### Criterios que el ejecutor no puede acreditar (persistente)
- Evidencia: `a2d4417f`, `ff60be78`, `7afb3385` — "no acreditan los comandos npm solicitados", "faltan las cinco
  capturas", "no permiten verificar las pruebas de pedido".
- Frecuencia: 3/8 tareas. Sigue tras USO.60 (`7afb3385` es del 2026-11-30 14:48Z): criterios piden evidencia
  (comandos corridos, capturas) que no queda en los archivos ni en los checks.

### `gpt-6-luna` con `qa_verdict: fail` en 3+ runs
- Evidencia: 7/7 `fail` son luna; luna es el único modelo de las tareas, así que no es atribuible al modelo sin
  comparación. Sin propuesta de cambio de modelo (decisión de Carlos).

### Bloqueo por artefactos de build
- Evidencia: `eeea58d6` `blocked`, `files_blocked: dist/index.html, dist/assets/*`, `qa_reason: null`, 286 s y 87787
  tokens perdidos. Anterior a USO.61-A; sin repetición después.

### Chat domina el costo
- 12 runs `chat` = USD 2,99 de 3,27 (91 %); exportan `qa_verdict: null`, correcto, pero ocupan 12/20 de la ventana.

## Propuestas

### Propuesta 1 — El reintento tras un check fallido recibe el error completo y lo prioriza
- Qué cambiar: el prompt de reintento (USO.61-B) — incluir stderr+stdout completos del check fallido (no solo el tail)
  y ponerlo como primera instrucción: "el check `<cmd>` falló con: … corrígelo antes que nada".
- Por qué: `53c647bc` → `ee222f4b` repitieron el mismo TS2686 en `src/main.tsx`.
- Riesgo: bajo

### Propuesta 2 — `create_task` convierte criterios de evidencia en checks
- Qué cambiar: la guía de criterios de `create_task` (USO.60) — un criterio "corre npm X" o "pruebas pasan" se declara
  como check ejecutable; "capturas" solo si hay un check que las genere, si no, se quita del criterio.
- Por qué: 3/8 tareas fallaron en QA por criterios que nada acredita, incluida una posterior a USO.60.
- Riesgo: medio (toca cómo el orquestador redacta tareas)

### Propuesta 3 — `dist/` y artefactos de build no bloquean
- Qué cambiar: la lista de rutas protegidas / ignoradas del contrato de archivos — tratar `dist/`, `build/` como
  generados (ignorar o descartar), no como bloqueo.
- Por qué: `eeea58d6` se bloqueó por `dist/*`. Verificar primero si USO.61-A ya lo cubre (no hay repetición después).
- Riesgo: bajo

### Propuesta 4 — Exportar motivo de `blocked`/`failed` sin QA (vigente desde 2026-11-29)
- Qué cambiar: `scripts/export-runs-summary.ts` — si `qa_reason` es null, exportar `failure_kind`/error del run.
- Por qué: `eeea58d6` sale con `qa_reason: null`; la causa solo se infiere de `files_blocked`.
- Riesgo: bajo

### Propuesta 5 — Exportar id de tarea e intento (vigente desde 2026-11-27)
- Qué cambiar: `scripts/export-runs-summary.ts`.
- Por qué: no se puede saber cuáles de los 8 runs son reintentos de la misma tarea (la lectura de arriba es inferida
  por horario).
- Riesgo: bajo

### Propuestas vigentes sin aplicar
- 2026-11-30 P2 / 2026-11-24 P1: separar `chat` del resumen de tareas (hoy 12/20 son chat). Riesgo bajo.
- 2026-11-27 P3: normalizar identificador de modelo. Sin casos en esta ventana.
- 2026-11-30 P1 (verificar USO.60 con tarea real): parcialmente cumplida — `7690ea15` pasó QA; queda ver la tasa al
  primer intento.

## Decisión (llenar manualmente)
- [ ] Aplicar propuesta 1
- [ ] Aplicar propuesta 2
- [ ] Aplicar propuesta 3
- [ ] Aplicar propuesta 4
- [ ] Aplicar propuesta 5
- [ ] Ignorar
- [ ] Requiere revisión
