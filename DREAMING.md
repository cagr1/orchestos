# DREAMING.md — 2026-11-29

> Análisis automático (scheduled task). `runs-summary.json` exportado 2026-11-29T15:02Z: **20 runs nuevos** respecto
> al informe del 2026-11-27. `scripts/export-runs-summary.ts` no cambió desde entonces: ninguna propuesta se aplicó.

## Runs analizados
- Total: 20 runs
- Periodo: 2026-11-27T14:58:47Z → 2026-11-28T21:18:00Z
- failed: 9 | blocked: 0 | done: 11 | qa_failed: 8

Distribución: 20/20 `gate:*`, 0 `chat`. Modelos: `gpt-6-luna` 13, `openai/gpt-6-luna` 5, `haiku` 1, `default` 1.
Por clase: `uso.55-live:implement` 5 (3 failed), `run.3.3-chat-retry-report:implement` 5 (3 failed),
`run.3.4-auto-flow:implement` 3 (1 failed), `run.3.4-restart-mid-run:implement` 2 (1 failed), `uso.50:implement`
2 (1 failed), tres `*:doc` 1 c/u (0 failed).

## Patrones detectados

### Tres rechazos de `tsc` sembrados y luego pase (USO.55-live y RUN.3.3)
- Evidencia: `900da125`, `f1e5a158`, `aab38f2c` → `164462ba`, `1b8a41fd` (uso.55-live); `e9c27dcc`, `ec1de541`,
  `16e598cf` → `466ac105`, `66b9eac9` (run.3.3). Todos gpt-6-luna.
- Frecuencia: 6/20; ambas `task_class` con 60 % de fallo (> 50 %).
- qa_reason recurrente: "check failed: bunx tsc --noEmit exit 2 (expected 0) … broken.ts(1,7): error TS2322" (6 veces,
  igual que USO.49 el 2026-11-26). Fallo provocado por el gate para probar el reintento.

### `checks_failed > 0` recurrente — solo los 6 runs anteriores
- Evidencia: ningún otro run tiene `checks_failed > 0`.
- Frecuencia: 6/20.

### gpt-6-luna con `qa_verdict: fail` en 8 runs
- Evidencia: los 6 de `tsc` + `6022a66d` (auto-flow) + `52bf608e` (uso.50, fallo buscado "ROJO, not AZUL").
- Frecuencia: 8/20. Solo `6022a66d` no es un fallo sembrado: ver el patrón siguiente.

### QA rechaza por "líneas vacías" un archivo que el siguiente intento aprueba
- Evidencia: `6022a66d` (gpt-6-luna, 2026-11-27T17:29:41Z) "El archivo incluye líneas vacías además del texto
  requerido"; `298c6102` (haiku) y `c6a0e783` (gpt-6-luna) pasan la misma tarea. Coincide con el fix `4475a25b`
  (USO.55: "QA recibe el scope de git y sin línea vacía falsa"), posterior a este run.
- Frecuencia: 1/20. Probable falso negativo ya corregido; los runs de USO.55-live (2026-11-28) no lo repiten.

### Run interrumpido sin `qa_verdict` ni `qa_reason`
- Evidencia: `3b34139d` (`run.3.4-restart-mid-run`, `failed`, `qa_verdict` y `qa_reason` null); `5333bc0e` pasa
  después. Es el gate de reinicio a mitad de run: el fallo es esperado, pero el resumen no dice por qué falló.
- Frecuencia: 1/20.

### Ocho de nueve fallos son provocados; tareas que terminan sin verificar
- Evidencia: 20/20 runs son gates. 4 runs `done` con `qa_verdict: skipped` y "Sin revisión LLM y sin checks: nada
  verificó esta tarea" (`1b8a41fd`, `164462ba`, `5333bc0e`, `9a9c7c92`).
- Identificador de modelo inconsistente sigue: `gpt-6-luna` y `openai/gpt-6-luna` el mismo día y la misma clase
  (`run.3.4-restart-mid-run`), más `default` sin resolver (`9a9c7c92`, custom-cli).

## Propuestas

### Propuesta 1 — Separar los gates del resumen (vigente desde 2026-11-24)
- Qué cambiar: `scripts/export-runs-summary.ts` — excluir `task_class` `gate:*` de la ventana de 20 o exportarlos
  en un bloque aparte con su propio conteo.
- Por qué: 20/20 runs son gates y 8/9 fallos son sembrados; el análisis no ve uso real.
- Riesgo: bajo

### Propuesta 2 — Exportar motivo cuando el run falla sin QA
- Qué cambiar: `scripts/export-runs-summary.ts` — si `qa_reason` es null, exportar `failure_kind`/error del run
  (abarca la P4 del 2026-11-24).
- Por qué: `3b34139d` aparece `failed` sin ninguna causa en el resumen.
- Riesgo: bajo

### Propuesta 3 — Normalizar el identificador de modelo (vigente desde 2026-11-27)
- Qué cambiar: donde se guarda `model` del run, o como mínimo el exportador: un solo formato, y resolver `default`
  al modelo real.
- Por qué: `gpt-6-luna` / `openai/gpt-6-luna` partidos en 13 + 5; `default` no dice qué modelo corrió.
- Riesgo: bajo (verificar quién consume el campo).

### Propuesta 4 — Agrupar los intentos de un reintento (vigente desde 2026-11-27)
- Qué cambiar: `scripts/export-runs-summary.ts` — exportar id de tarea y número de intento, o contar como fallo
  solo el último intento.
- Por qué: dos tareas que terminan `done` aportan 6 runs `failed`.
- Riesgo: bajo

### Propuestas vigentes sin aplicar
- 2026-11-24 P1: `failure_kind` de configuración para "requires worktree sandbox mode". Riesgo bajo.
- 2026-11-27 P4: no repetir el informe sin runs nuevos — hoy no aplica (hay runs nuevos).

## Decisión (llenar manualmente)
- [ ] Aplicar propuesta 1
- [ ] Aplicar propuesta 2
- [ ] Aplicar propuesta 3
- [ ] Aplicar propuesta 4
- [ ] Ignorar
- [ ] Requiere revisión
