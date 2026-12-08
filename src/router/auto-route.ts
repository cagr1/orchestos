import type { OrcheConfig, RoleAgent } from '../config/schema.ts'
import { cliForTaskEngine } from '../run/executors/task-engines.ts'
import type { Task } from '../tasks/schema.ts'

interface RouteResult {
  agent: RoleAgent
  provider: string
  model: string
  effort?: string
  source: 'task' | 'executor'
  level: NonNullable<Task['executor_level']>
  levelFallback?: true
}

export function autoRoute(task: Task, cfg: OrcheConfig): RouteResult | null {
  const level = task.executor_level ?? 'mechanical'
  const levelFallback = level === 'judgment' && !cfg.roles.executor_judgment
  const executor =
    level === 'judgment' ? (cfg.roles.executor_judgment ?? cfg.roles.executor) : cfg.roles.executor
  const levelFields: Pick<RouteResult, 'level' | 'levelFallback'> = {
    level,
    ...(levelFallback ? { levelFallback: true as const } : {}),
  }
  const cliAgent = cliForTaskEngine(task.engine)
  if (cliAgent) {
    // Una regla de proyecto fija el motor y gana sobre el nivel: si el rol judgment es de otro CLI, rige el mecánico.
    const cliExecutor = executor?.agent === cliAgent ? executor : cfg.roles.executor
    if (cliExecutor !== executor) {
      levelFields.level = 'mechanical'
      delete levelFields.levelFallback
    }
    const model =
      task.executor_model ?? (cliExecutor?.agent === cliAgent ? cliExecutor.model : undefined)
    // Modelo vacío = default del CLI; solo `undefined` es "sin modelo".
    if (model === undefined) return null
    return {
      ...levelFields,
      agent: cliAgent,
      provider: cliAgent,
      model,
      effort: cliExecutor?.agent === cliAgent ? cliExecutor.effort : undefined,
      source: task.executor_model !== undefined ? 'task' : 'executor',
    }
  }
  if (task.executor_model)
    return {
      ...levelFields,
      agent: 'api',
      provider: task.executor,
      model: task.executor_model,
      source: 'task',
    }
  const a = executor
  if (!a) return null
  return {
    ...levelFields,
    agent: a.agent,
    provider: a.provider ?? (a.agent === 'api' ? 'openrouter' : a.agent),
    model: a.model,
    effort: a.effort,
    source: 'executor',
  }
}

export function formatRoute(route: RouteResult): string {
  return `${route.agent}/${route.model} (${route.source})${route.effort ? ` · ${route.effort}` : ''}`
}

/** Quién ejecuta la tarea según la config y la tarea; `null` = sin rol Executor y sin modelo propio. */
export function describeTaskExecutor(
  task: Task,
  cfg: OrcheConfig,
): { agent: string; model: string } | null {
  const route = autoRoute(task, cfg)
  return route ? { agent: route.agent, model: route.model } : null
}
