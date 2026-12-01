# USO.70 — Auditoría de controles: libertad con verificación

Rol: analizar (sin editar código). Salida única: `docs/specs/USO.70-mapa.md`.

## Contexto

Decisión de Carlos (2026-12-01, `PLAN.md` § "Libertad con verificación"): OrchestOS es un ADE con supervisión
humana. Todo control **guía y verifica; nunca bloquea sin salida ni descarta trabajo**. Límite duro solo ante daño
real: rutas protegidas (`.git/`, `.orchestos/`, `orchestos.config.yaml`), secretos, acciones irreversibles. Vara:
Orca, T3, bb (getbb.app): el agente itera libre en su sesión/worktree y el humano revisa el diff.

Ya recalibrados (no re-proponer, sí señalar si quedó un resto): USO.49 reintento, USO.50 QA "no verificado", USO.51
lectura fuera del proyecto, USO.61 outputs efectivos + fallo vuelve al agente + conflicto de merge vuelve al agente,
USO.62 worktree conservado.

## Qué hacer

Recorrer el camino completo de un pedido: chat del proyecto → `create_task` (MCP) → harness/ejecución (Claude, Codex,
opencode, generic-cli) → validación de contrato/outputs → checks → juez QA → reintentos → merge. Más: prompts que
prohíben cosas al agente (`cli-registry.ts`, prompts de chat/tarea), flags de permisos/sandbox/red por CLI
(`--restricted`, `--add-dir`, `networkAccess`, `allowedTools`, etc.), límites de turnos/tiempo/tokens, gates de
routing, skills inyectadas automáticamente.

Para cada punto donde se bloquea, veta, descarta, trunca o restringe al agente, una fila:

| # | `archivo:línea` | Qué hace hoy | Efecto visto o posible en el agente | Daño real que evita (o "ninguno") | Propuesta: quitar / aviso / dato para QA / corrección en sesión / se queda | Riesgo de la propuesta |

Reglas:
- Solo filas verificadas en el código leído; cita la línea. Nada de suposiciones.
- Ordenar por impacto en el uso real (lo que más tumba o sofoca primero).
- Incluir evidencia de uso si existe (`PLAN.md`, `NEXT.md`, `docs/done/`): tareas fallidas por ese control.
- Al final, 5 líneas máx.: qué 3–5 cambios darían más libertad con menos riesgo.
- No editar nada fuera de `docs/specs/USO.70-mapa.md`.
