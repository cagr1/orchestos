# DREAMING.md — 2026-12-04

> Análisis automático (scheduled task). `runs-summary.json` exportado 2026-12-03T22:33Z. **Cero runs nuevos** desde el
> informe del 2026-12-03: la ventana es idéntica (mismos 20 runs). Los commits del 2026-12-03 son docs, USO.70.5 y
> LRN.3; ninguno corrió tareas. Patrones y propuestas se mantienen; solo se actualizan las líneas de `harness.ts`.

## Runs analizados
- Total: 20 runs
- Periodo: 2026-11-30T14:55Z → 2026-12-02T21:27Z
- failed: 11 | blocked: 0 | done: 9 | qa_failed: 3
- Composición: 11 `fix`/gate (`gpt-6-luna`) y 9 `chat` (`claude-opus-5-5`).

## Patrones detectados

### Una sola tarea causa los 10 fallos de `fix`
- Evidencia: `chat-2a2daa02…` (Demo Agro), runs del 2026-12-01 13:25Z a 14:32Z: 3 `qa`, 1 `unexpected`,
  6 `merge_conflict`, y al final `d95365ea` `done`.
- Frecuencia: `fix` 10/12 fallidos (83 %). No mide 10 problemas distintos: es una tarea reintentada durante los gates en
  vivo de USO.61.2 y USO.61.3.
- qa_reason recurrente: ver el patrón siguiente.

### QA pedía `npm run build/test` y los checks corrían `bunx tsc` y `bun test`
- Evidencia: `22cf2dde`, `e090a297`, `1fe999e1` (13:25–13:26Z). El ejecutor corrió npm con salida 0 en dos de ellos.
- Frecuencia: 3/3 fallos de QA de la ventana; `checks_failed: 0`.
- qa_reason recurrente: "Los checks no acreditan que npm run build y npm run test terminaran sin errores."
- Estado: corregido por USO.61.2 (`bf7ca410`, 13:43Z). `d95365ea` corrió `npm run build` y `npm run test` como checks y
  pasó. Falta verlo en otra tarea.

### Seis conflictos de merge seguidos, mismo mensaje
- Evidencia: `c983ad19`, `5c3f752e`, `0b03abae`, `6c70fc98`, `410d584b`, `e12dc899` (14:14–14:24Z); antes, `877f8be8`
  `unexpected` (rebase roto).
- Frecuencia: 6/20 runs; siempre `.gitignore`, `src/lib/pedido.test.ts`, `src/main.tsx`. Unos 670 s en total.
- Estado: USO.61.3 (`56a36def`) se commiteó a las 14:35Z, después de los seis; corrieron con código en desarrollo
  (inferido por horario). `d95365ea` resolvió el conflicto. No hay evidencia de fallo tras el commit.

### Runs fallidos con costo 0 aunque el agente haya trabajado
- Evidencia: los 6 `merge_conflict` y `877f8be8` guardan 0 tokens, USD 0, sin archivos ni checks, con 47–339 s de
  duración. `src/run/harness.ts:1433-1458` escribe esos ceros fijos en el bloque de errores.
- Frecuencia: 7/20 runs (35 %). El merge ocurre después de que el agente trabaja, así que el costo se pierde
  (no verificado run por run).
- qa_reason recurrente: ninguna; `qa_verdict` también se pierde. El informe de USO.61.2 dice que el Retry pasó QA y
  llegó al merge, pero `877f8be8` sale con `qa_verdict: null`.

### El resumen no muestra la causa del fallo
- Evidencia: 8 de 11 fallidos salen con `qa_reason: null`. La base sí tiene la causa en `failure_kind` y `result`.
- Frecuencia: 8/11 fallidos (73 %). Incluye `a385a6bd` (`chat`): "Claude Code CLI usage limit reached", un límite de
  cupo que hoy parece un error del sistema.

### `gpt-6-luna` con `qa_verdict: fail` en 3+ runs
- Evidencia: 3 `fail`, 2 `pass`, 7 sin QA. Los 3 `fail` vienen del desajuste de checks, ya corregido. No es culpa
  del modelo; sin propuesta.

## Propuestas

### Propuesta 1 — Guardar el costo y el resultado reales cuando falla el merge
- Qué cambiar: `src/run/harness.ts:1425-1460` — usar los tokens, costo, checks, archivos y veredicto QA ya conocidos
  (`outcome`) en vez de ceros y nulos. Test: un run que choca al mergear conserva su costo.
- Por qué: 7/20 runs con costo 0; el gasto visible y el historial de QA quedan incompletos.
- Riesgo: bajo

### Propuesta 2 — Exportar `failure_kind`, `task_id` y la causa (reúne P4 y P5 del 2026-12-01)
- Qué cambiar: `scripts/export-runs-summary.ts` — sumar `failure_kind`, `task_id` y, si `qa_reason` es null, un recorte
  de `result`.
- Por qué: 8/11 fallos sin causa; sin `task_id`, diez reintentos parecen diez problemas.
- Riesgo: bajo (el archivo se publica en git: recortar `result` y quitar rutas locales)

### Propuesta 3 — Contar por tarea, no por intento
- Qué cambiar: `scripts/export-runs-summary.ts` — agregar "tareas: aprobadas al primer intento / tras reintentos /
  sin aprobar". Depende de la propuesta 2.
- Por qué: 83 % de fallo en `fix` es una sola tarea que terminó bien; la tasa por intento engaña.
- Riesgo: bajo

### Propuesta 4 — Un límite de cupo del CLI no cuenta como fallo
- Qué cambiar: evaluar dentro de USO.70.3 ("una interrupción es pausa, no fin") que el chat con
  `usage limit reached` quede en pausa, con su propia `failure_kind`.
- Por qué: `a385a6bd` sale `failed` sin clasificación. Es 1 solo caso.
- Riesgo: medio

### Run nuevo sin ninguna verificación
- Evidencia: `1ecfd614` (`gate:uso.73:implement`, 1,4 s, 0 tokens): `done` con `qa_verdict: skipped` y
  `qa_reason: "Sin revisión LLM y sin checks: nada verificó esta tarea"`. Es un gate en vivo, no una tarea real.
- Frecuencia: 1/20. Sin propuesta; el sistema ya lo marca como no verificado.

### Seguimiento de propuestas anteriores
- Sin cambios respecto al 2026-12-03: ningún run nuevo ni fallo nuevo en `fix` desde el 2026-12-01 14:24Z.
- P1 y P2 siguen sin aplicar: `harness.ts:1458` aún escribe `usd_cost: 0` y `scripts/export-runs-summary.ts` no
  exporta `failure_kind` ni `task_id`.
- 2026-12-01 P2 (criterios que nada acredita): cubierta en parte por USO.61.2 para build/test; vigente para el resto.
- 2026-12-01 P3 (`dist/` bloquea): sin repetición y `d95365ea` corrió build sin bloqueos; cerrar.
- 2026-12-01 P1 (error completo al reintento): sin casos nuevos.
- 2026-11-30 P2 (separar `chat`): vigente, 8/20 de la ventana.

## Decisión (llenar manualmente)
- [ ] Aplicar propuesta 1
- [ ] Aplicar propuesta 2
- [ ] Aplicar propuesta 3
- [ ] Aplicar propuesta 4
- [ ] Ignorar
- [ ] Requiere revisión
