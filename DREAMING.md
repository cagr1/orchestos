# DREAMING.md — 2026-11-30

> Análisis automático (scheduled task). `runs-summary.json` exportado 2026-11-30T03:02Z: **7 runs nuevos** respecto
> al informe del 2026-11-29 (4 `chat`, 3 `implement` reales). Por primera vez la ventana trae tareas de uso real.
> `scripts/export-runs-summary.ts` no cambió desde el último informe: las propuestas de exportación siguen sin aplicar.

## Runs analizados
- Total: 20 runs
- Periodo: 2026-11-27T17:29Z → 2026-11-29T23:25Z
- failed: 8 | blocked: 0 | done: 12 | qa_failed: 7
- Composición: 13 gates (`gate:*`), 4 `chat`, 3 `implement` reales. Costo total exportado: USD 1,4650.

## Patrones detectados

### Primera tarea real de un proyecto nuevo: 3/3 fallan en QA
- Evidencia: `ff60be78`, `cd989239`, `a2d4417f` — `task_class: implement`, `gpt-6-luna` (codex), 2026-11-29 23:03→23:25Z,
  todos `failed` / `qa_verdict: fail`, `checks_failed: 0`.
- Frecuencia: 3/3 tareas `implement` reales (100 %); 3/20 de la ventana.
- qa_reason recurrente: criterios no comprobables por el ejecutor ("faltan las cinco capturas requeridas", "no
  acreditan … las pruebas ni las capturas") y un output declarado ausente ("missing declared output(s):
  src/pages/Home.tsx").
- Costo: USD 0,215, 1979 s (~33 min) y 356730 tokens sin una tarea aprobada; `cd989239` tardó 17,7 min.
- Estado: el commit `d93a022a` (USO.60, 2026-11-30T03:02Z, posterior a los 3 runs) apunta justo a estas causas
  (create_task guía outputs y criterios comprobables; QA ve outputs preservados tras `output_missing`). No hay aún
  ningún run posterior al fix que lo confirme.

### `gpt-6-luna` con `qa_verdict: fail` en 3+ runs
- Evidencia: 7 runs `fail`, todos `gpt-6-luna`: 3 reales (arriba), 3 `gate:uso.55-live` (fallo de `tsc` sembrado en
  `broken.ts`, esperado), 1 `gate:run.3.4-auto-flow` (`6022a66d`, líneas vacías extra).
- Frecuencia: 7/20 runs; 7/14 runs de luna (sumando `openai/gpt-6-luna`).
- Lectura: luna es el único modelo de las tareas `implement`, así que la tasa refleja la tarea, no se puede
  atribuir al modelo sin una comparación. Sin cambio de modelo propuesto (el modelo es decisión de Carlos).

### Tareas que terminan `done` sin que nada las verifique
- Evidencia: `9a9c7c92`, `5333bc0e`, `164462ba`, `1b8a41fd` — `qa_verdict: skipped`, "Sin revisión LLM y sin checks:
  nada verificó esta tarea".
- Frecuencia: 4/20 (todas gates). Ya reportado; el aviso existe, sin acción nueva.

### Ruido de exportación persistente
- 13/20 runs son gates; `3b34139d` sigue `failed` sin motivo; `gpt-6-luna` vs `openai/gpt-6-luna` partidos (11 + 3);
  `default` en `9a9c7c92`. Los 4 `chat` exportan `qa_verdict: null` y `qa_reason` vacío, lo que es correcto pero
  ocupa la ventana de 20.

## Propuestas

### Propuesta 1 — Verificar USO.60 con una tarea real nueva
- Qué cambiar: ningún archivo; correr una primera tarea en un proyecto vacío (como Demo Agro) tras `d93a022a` y
  comprobar en el próximo `runs-summary.json` que llega a `qa_verdict: pass`.
- Por qué: 3/3 tareas reales fallaron por criterios no comprobables y output faltante; el fix no tiene evidencia
  de run todavía.
- Riesgo: bajo

### Propuesta 2 — Separar gates y chat del resumen (vigente desde 2026-11-24, ampliada)
- Qué cambiar: `scripts/export-runs-summary.ts` — ventana de 20 solo con tareas reales; gates y `chat` en bloques
  aparte con su propio conteo.
- Por qué: 17/20 runs no son tareas reales; el patrón relevante de hoy salió de 3 runs.
- Riesgo: bajo

### Propuesta 3 — Exportar motivo cuando el run falla sin QA (vigente desde 2026-11-29)
- Qué cambiar: `scripts/export-runs-summary.ts` — si `qa_reason` es null, exportar `failure_kind`/error del run.
- Por qué: `3b34139d` sigue `failed` sin causa.
- Riesgo: bajo

### Propuesta 4 — Exportar el id de tarea y número de intento (vigente desde 2026-11-27)
- Qué cambiar: `scripts/export-runs-summary.ts`.
- Por qué: no se puede saber si `ff60be78`/`cd989239`/`a2d4417f` son 3 tareas o 3 intentos de la misma.
- Riesgo: bajo

### Propuestas vigentes sin aplicar
- 2026-11-27 P3: normalizar el identificador de modelo (`openai/` prefijo, `default`). Riesgo bajo.
- 2026-11-24 P1: `failure_kind` de configuración para "requires worktree sandbox mode". Riesgo bajo.

## Decisión (llenar manualmente)
- [ ] Aplicar propuesta 1
- [ ] Aplicar propuesta 2
- [ ] Aplicar propuesta 3
- [ ] Aplicar propuesta 4
- [ ] Ignorar
- [ ] Requiere revisión
