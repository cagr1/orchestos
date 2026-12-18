import { whichCli } from './cli-discovery.ts'
/** Registro de ejecutores de tareas: CLI ↔ motor. Agregar un CLI ejecutor = una entrada acá. */

import { allClis, configuredClis } from './cli-registry.ts'
import type { ExecutorEngine } from './types.ts'

export const TASK_CAPABILITIES = ['image_generation'] as const
export type TaskCapability = (typeof TASK_CAPABILITIES)[number]

const capabilityLabels: Record<TaskCapability, string> = {
  image_generation: 'image generation',
}

export interface TaskEngineEntry {
  cliId: string
  /** Id persistido en tasks.yaml y runs (`external` sigue siendo Claude). */
  engineId: string
  engine: ExecutorEngine
  capabilities: readonly TaskCapability[]
  findBinary(): string | null
  unavailableMessage(pathHint?: string): string
}

/**
 * Los built-ins resuelven sus ejecutores bajo demanda: codex.ts importa la DB, y importar el
 * registro (config/load.ts → engine-cascade) no debe abrirla (LIMP.3).
 */
function lazyBuiltin(
  cliId: string,
  engineId: string,
  module: string,
  names: { engine: string; find: string; message: string },
  capabilities: readonly TaskCapability[] = [],
): TaskEngineEntry {
  const mod = (): Record<string, any> => require(module)
  return {
    cliId,
    engineId,
    capabilities,
    get engine() {
      return mod()[names.engine] as ExecutorEngine
    },
    findBinary: () => mod()[names.find](),
    unavailableMessage: (hint) => mod()[names.message](hint),
  }
}

const entries: TaskEngineEntry[] = [
  lazyBuiltin('claude', 'external', './external.ts', {
    engine: 'externalEngine',
    find: 'findClaudeBinary',
    message: 'claudeUnavailableMessage',
  }),
  lazyBuiltin('opencode', 'opencode', './opencode.ts', {
    engine: 'opencodeEngine',
    find: 'findOpencodeBinary',
    message: 'opencodeUnavailableMessage',
  }),
  lazyBuiltin(
    'codex',
    'codex',
    './codex.ts',
    { engine: 'codexEngine', find: 'findCodexBinary', message: 'codexUnavailableMessage' },
    ['image_generation'],
  ),
]

function load(): TaskEngineEntry[] {
  return [
    ...entries,
    ...configuredClis().map(
      (cli): TaskEngineEntry => ({
        cliId: cli.id,
        engineId: `cli:${cli.id}`,
        capabilities: [],
        get engine() {
          return require('./generic-cli.ts').genericCliEngine(cli) as ExecutorEngine
        },
        findBinary: () => whichCli(cli.command),
        unavailableMessage: () => `${cli.label} binary "${cli.command}" not found in PATH.`,
      }),
    ),
  ]
}

/** Public registration used by built-in and additional CLI executors alike. */
export function registerTaskEngine(entry: TaskEngineEntry): void {
  const all = load()
  if (!allClis().some((cli) => cli.id === entry.cliId))
    throw new Error(`Unknown CLI: ${entry.cliId}`)
  if (all.some((e) => e.cliId === entry.cliId))
    throw new Error(`CLI task engine already registered: ${entry.cliId}`)
  if (all.some((e) => e.engineId === entry.engineId))
    throw new Error(`Task engine id already registered: ${entry.engineId}`)
  entries.push(entry)
}

/** Test helper: quita una entrada registrada (también built-ins). */
export function unregisterTaskEngine(cliId: string): void {
  const all = entries
  const i = all.findIndex((e) => e.cliId === cliId)
  if (i >= 0) all.splice(i, 1)
}

export function taskEngineForCli(cliId: string | undefined): TaskEngineEntry | undefined {
  return load().find((e) => e.cliId === cliId)
}

export function taskEngineById(engineId: string | undefined): TaskEngineEntry | undefined {
  return load().find((e) => e.engineId === engineId)
}

export function cliForTaskEngine(engineId: string | undefined): string | undefined {
  return taskEngineById(engineId)?.cliId
}

export function engineHasCapability(id: string | undefined, cap: TaskCapability): boolean {
  return (taskEngineById(id) ?? taskEngineForCli(id))?.capabilities.includes(cap) ?? false
}

export function capableEngine(
  needs: readonly TaskCapability[],
  preferredCliId?: string,
): TaskEngineEntry | null {
  const covers = (entry: TaskEngineEntry) => needs.every((cap) => entry.capabilities.includes(cap))
  const candidates = load()
  const preferred = candidates.find((entry) => entry.cliId === preferredCliId)
  if (preferred && covers(preferred) && preferred.findBinary() !== null) return preferred
  return candidates.find((entry) => covers(entry) && entry.findBinary() !== null) ?? null
}

export function missingTaskCapabilitiesMessage(needs: readonly TaskCapability[]): string {
  const capable = load()
    .filter((entry) => needs.every((cap) => entry.capabilities.includes(cap)))
    .map((entry) => allClis().find((cli) => cli.id === entry.cliId)?.label ?? entry.cliId)
  const hint = capable.length ? ` (${capable.join(', ')} can)` : ''
  const labels = [...new Set(needs)].map((cap) => capabilityLabels[cap]).join(', ')
  return `This task needs ${labels} and none of your installed CLIs can do it${hint}.`
}

export function cliTaskEngineIds(): string[] {
  return load().map((e) => e.engineId)
}

/** Motores válidos en tasks.yaml / CLI / API de tareas. */
export function validTaskEngineIds(): string[] {
  return ['single-shot', 'agentic', ...cliTaskEngineIds()]
}

/**
 * Motor de tarea para una ruta cuyo agente es un CLI. Lanza si el CLI es conocido y no tiene
 * ejecutor de tareas; `undefined` para agentes no CLI (`api`, `local`).
 */
export function requireTaskEngineForAgent(agent: string | undefined): TaskEngineEntry | undefined {
  if (!agent) return undefined
  const cli = allClis().find((c) => c.id === agent)
  if (!cli) return undefined
  const entry = taskEngineForCli(agent)
  if (!entry)
    throw new Error(
      `${cli.label} no tiene ejecutor de tareas en OrchestOS; asigna otro CLI al rol Ejecutor`,
    )
  return entry
}
