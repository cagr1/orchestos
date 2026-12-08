# MET.1.3 — Dos niveles del Executor

Rol: `criterio`. GO de Carlos 2026-12-08 (`PLAN.md` § MET.1): dos niveles del rol Executor; el orquestador elige el
**nivel** en `create_task`, nunca el modelo; lo ejecutado distinto de lo configurado **avisa, no bloquea**.

## Decisiones cerradas (no reabrir)

- Niveles: `mechanical` (por defecto; Luna en la config de Carlos) y `judgment` (Sonnet). Identificadores en inglés
  como el resto del producto; equivalen a `mecanico`/`criterio` del método.
- `roles.executor` sigue siendo el nivel `mechanical`: ningún llamador actual de `roles.executor` cambia.
- El nivel `judgment` es un rol nuevo `executor_judgment` en `ROLE_NAMES` (`src/config/schema.ts:15`), con la misma
  forma `RoleAssignment` y el mismo parseo/guardado genérico (`src/config/load.ts:188`,
  `src/dashboard/handlers/config.ts:88,192`). YAML: `roles: { executor_judgment: { agent: claude, model: … } }`.
- Sin `executor_judgment`, una tarea `judgment` corre con `roles.executor` y la tarjeta lo dice. Nunca bloquea.

## Qué cambiar

1. **Schema de tarea** (`src/tasks/schema.ts:53-85` y `validateTask`): `executor_level?: 'mechanical' | 'judgment'`;
   valor distinto → error de validación como los demás campos.
2. **`create_task`** (`src/mcp/server.ts:145-205`): propiedad opcional `level`, enum `['mechanical','judgment']`,
   descripción: "mechanical: a bounded, fully specified change. judgment: needs design decisions, debugging or
   rigor. Defaults to mechanical. You choose the level, never the model." `parseCreateTaskArgs` la valida y la
   devuelve en `args.level` (ausente = no se emite). Lo usan los tres caminos (MCP, `adapters.ts:149,168`).
3. **Persistir**: `src/dashboard/handlers/chat.ts:1518-1535` pasa `executor_level: proposal.args.level` a
   `createTaskRecord` cuando viene.
4. **Routing** (`src/router/auto-route.ts:13`): si `task.executor_level === 'judgment'` y existe
   `cfg.roles.executor_judgment`, ese rol sustituye a `executor` en toda la función (incluida la rama de motor CLI,
   donde solo aplica si su `agent` coincide con el CLI del motor). `RouteResult` gana `level` y, si se pidió
   `judgment` sin rol, `levelFallback: true`. `executor_model` de la tarea sigue ganando (source `task`).
5. **Harness** (`src/run/harness.ts:298-353`): las comprobaciones `!effectiveConfig.roles.executor` no cambian
   (el respaldo al agente del chat sigue siendo por falta de `executor`). En `rolesJson`, `configured` es el rol del
   nivel efectivo (el de `executor_judgment` si se usó) y `executor` añade `level` y `levelFallback` si aplica.
6. **Recibo** (`src/dashboard/handlers/task-report.ts:70-83`, `RunRolesSchema`, tipo en
   `src/dashboard/app/src/types/orchestos.ts:289`, `TaskCard.tsx:428-434`): nuevo `reason: 'no-judgment-level'`
   cuando `levelFallback`; la tarjeta dice `No Judgment level` (misma línea y estilo que `No Executor role`). Cuando
   corrió el nivel `judgment` sin fallback, la línea de estado no cambia (el modelo ya se ve).
7. **Settings › Model routing**: `ROUTING_ROLE_KEYS` (`src/dashboard/app/src/components/settings/routing-roles.ts`)
   incluye `executor_judgment` justo después de `executor`; etiqueta de fila `Executor · Judgment`; la de
   `executor` pasa a `Executor · Mechanical`. Misma fila, mismo control que las demás; sin texto explicativo nuevo.
   Revisar dónde se cuentan roles (tarjeta Solo/Team, "All roles: chat agent", avisos de `config.ts:93-97`): un
   `executor_judgment` vacío no convierte la config en "Team" ni dispara avisos.
8. **NORTE** (`scripts/norte/run.mjs:51-70`, `roleMismatches`): un run vale si coincide con `executor` **o** con
   `executor_judgment`; test nuevo para ambos y para un tercer modelo que sigue fallando.

## Qué no tocar

- `chatAgentTaskFields` (`chat.ts:233-240`) ni la regla USO.78: sin `executor`, ejecuta el agente del chat.
- `taskAgentRules`: siguen ganando sobre el nivel (regla de proyecto > nivel).
- Ningún LLM recibe nombres de modelo para elegir; el esquema de `create_task` no lista modelos.
- `scripts/check-coverage.ts`, umbrales congelados.

## Cómo se verifica

- Tests rojo→verde: `parseCreateTaskArgs` (level válido, inválido, ausente); `validateTask`; `autoRoute` (judgment
  con rol, judgment sin rol → executor + `levelFallback`, mechanical, `executor_model` gana, motor CLI distinto);
  `executorNote` → `no-judgment-level`; `loadOrcheConfig` lee y guarda `executor_judgment`;
  `routing-roles.test.ts` con la fila nueva; `roleMismatches`.
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (el cerebro, HOME temporal): proyecto con `executor` Haiku y `executor_judgment` Sonnet; pedir en el chat
  una tarea que el orquestador marque `judgment` → run con Sonnet, `roles_json.executor.level = judgment`, sin aviso;
  quitar `executor_judgment` → misma tarea corre con Haiku y la tarjeta dice `No Judgment level`. Captura de
  Settings › Model routing con las dos filas.
