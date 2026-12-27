/**
 * src/run/middleware.ts  — S31.1
 *
 * Middleware chain para la fase de enrichment del harness.
 *
 * Scope: pasos de preparación previos al LLM call (classify → skill →
 * context → prompt). La fase de ejecución (LLM call, parse,
 * contract, checks, QA, revert, insertRun) permanece orquestada por harness.ts
 * porque su lógica de error y revert es una máquina de estados, no pasos
 * independientes.
 *
 * Orden canónico de la cadena de enrichment (harness.ts la construye en este orden
 * con las implementaciones de src/run/middlewares/*.ts, S31.2–S31.5):
 *
 *  spec-gate         — lanza si requireSpec y el spec no está aprobado
 *  sandbox-setup     — crea el worktree, fija effectiveRoot
 *  classify-route    — resuelve taskClass, model y provider
 *  skill-route       — carga skill YAML → skillInstructions
 *  context-source    — elige CONTEXT.md vs AGENTS.md → effectiveContext
 *  instinct-apply    — (S33) inyecta instincts verificados → instinctBlock
 *  prompt-build      — ensambla system + userContent desde todos los campos ctx
 *
 * Cada middleware llama next() para continuar o retorna sin llamarlo para
 * cortocircuitar (patrón: spec-gate lanza, sandbox-setup en dry-run salta).
 */

import type { ContextWarning } from '../hooks/context-monitor.ts'
import type { ProviderClient } from '../providers/index.ts'
import type { TaskClass } from '../router/classify.ts'
import type { PhaseSkillEvaluation } from '../skills/catalog.ts'
import type { Task } from '../tasks/schema.ts'
import type { HarnessOpts } from './harness.ts'
import type { BuiltPrompt } from './prompt.ts'
import type { Worktree } from './sandbox.ts'

// -- core types ----------------------------------------------------------------

export type MiddlewareFn<TCtx> = (ctx: TCtx, next: () => Promise<void>) => Promise<void>

interface MiddlewareChain<TCtx> {
  use(fn: MiddlewareFn<TCtx>): MiddlewareChain<TCtx>
  run(ctx: TCtx): Promise<void>
}

export function createChain<TCtx>(): MiddlewareChain<TCtx> {
  const fns: MiddlewareFn<TCtx>[] = []
  return {
    use(fn) {
      fns.push(fn)
      return this
    },
    run(ctx) {
      return compose(fns, ctx, 0)
    },
  }
}

function compose<TCtx>(fns: MiddlewareFn<TCtx>[], ctx: TCtx, index: number): Promise<void> {
  if (index >= fns.length) return Promise.resolve()
  const fn = fns[index]!
  return fn(ctx, () => compose(fns, ctx, index + 1))
}

// -- run context ---------------------------------------------------------------

/**
 * Bolsa mutable que fluye por el middleware chain de enrichment.
 * El harness lee los campos resueltos para construir el LLM call.
 *
 * Invariante: todos los campos deben estar poblados al salir del chain.
 * Cada middleware es responsable de rellenar sus campos; si falla, debe
 * lanzar para que el harness capture el error en su catch-all.
 */
export interface RunContext {
  // --- input inmutable ---
  opts: HarnessOpts

  // --- classify-route ---
  taskClass: TaskClass
  model: string
  providerName: string
  provider: ProviderClient
  cliEffort?: string

  /** Copia de la tarea que los middlewares pueden enriquecer */
  task: Task

  // --- skill-route ---
  /** Applied and omitted automatic execution skills for this phase. */
  phaseSkills: PhaseSkillEvaluation[]
  /** Instrucciones compiladas de las skills activas; '' si no hay skill */
  skillInstructions: string

  /** Roadmaps aplicables, seleccionados por el perfil efectivo del proyecto. */
  roadmapInstructions?: string
  /** Checks de roadmap sin verificar; se transmiten al juez QA como missing. */
  roadmapMissingChecks?: string[]

  /** Bloque `## Progress` (memoria de dependencias + commits recientes); vacío sin datos. */
  progressBlock?: string

  // --- context-source ---
  /** Contenido de CONTEXT.md (si existe) o AGENTS.md */
  effectiveContext: string
  /** 'CONTEXT.md' | 'AGENTS.md' — para logging y registro en runs */
  contextSource: string
  contextTokens: number

  // --- sandbox-setup ---
  /** Ruta efectiva al proyecto (worktree path o projectRoot) */
  effectiveRoot: string
  worktree: Worktree | null

  // --- instinct-apply (S33) ---
  /** IDs seleccionados antes de crear la fila del run. */
  instinctIds?: string[]
  /** Bloque de instincts verificados inyectado en el system prompt. */
  instinctBlock: string

  // --- prompt-build ---
  prompt: BuiltPrompt
  /** Commands that will decide the task, listed to CLI executors. */
  verificationCommands?: string[]

  // --- acumulado durante la ejecución (lo escribe context-monitor, lo lee harness) ---
  contextWarnings: ContextWarning[]
}

// -- context factory -----------------------------------------------------------

/**
 * Crea un RunContext con valores por defecto seguros.
 * El harness pasa HarnessOpts y el chain rellena el resto.
 */
export function createRunContext(opts: HarnessOpts): RunContext {
  return {
    opts,
    taskClass: 'implement' as TaskClass,
    model: '',
    providerName: '',
    provider: null as unknown as ProviderClient,
    task: opts.task,
    skillInstructions: '',
    phaseSkills: [],
    roadmapInstructions: '',
    roadmapMissingChecks: [],
    effectiveContext: opts.contextText,
    contextSource: 'AGENTS.md',
    contextTokens: Math.round(opts.contextText.length / 4),
    effectiveRoot: opts.projectRoot,
    worktree: null,
    instinctBlock: '',
    instinctIds: [],
    prompt: { system: '', userContent: '' },
    contextWarnings: [],
  }
}
