import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { hasMagic } from 'glob'
import { parseJson, z } from '../boundary/index.ts'
import { BROWSER_UNAVAILABLE_EXIT } from '../browser/launch.ts'
import {
  defaultCliAssignment,
  loadOrcheConfig,
  primeCliHealth,
  RoleUnassignedError,
} from '../config/load.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import type { OrcheConfig, RoleAssignment } from '../config/schema.ts'
import { readUserProfile } from '../config/user-profile.ts'
import { estimateTokens } from '../context/compress.ts'
import { escapeScenarios } from '../db/escapes.ts'
import { getProject } from '../db/projects.ts'
import { clearRunSteps, insertRunStep } from '../db/run-steps.ts'
import { insertRun, listRunsByTaskId, type RunFailureKind } from '../db/runs.ts'
import type { ContextWarning } from '../hooks/context-monitor.ts'
import {
  checkContextHealth,
  lastCallContext,
  type RunState,
  shouldCheck,
} from '../hooks/context-monitor.ts'
import { recordInstinctOutcome } from '../instincts/store.ts'
import { validPreviewShotName } from '../preview/paths.ts'
import { harnessText, resumeNote, savedAttemptNote } from '../prompts/run-text.ts'
import { newMethodText } from '../prompts/task-text.ts'
import { getProvider } from '../providers/index.ts'
import { supportsToolCalling } from '../providers/tool-call.ts'
import { autoRoute } from '../router/auto-route.ts'
import { classifyTask } from '../router/classify.ts'
import {
  contextWindowFor,
  ensureCatalogLoaded,
  knownMaxOutputTokensFor,
} from '../router/model-catalog.ts'
import { knownCost } from '../router/pricing.ts'
import { clientFromAssignment, roleClient } from '../router/role-runner.ts'
import { redactSensitive } from '../security/secrets.ts'
import { loadInstalledSkill, resolveGates } from '../skills/catalog.ts'
import { loadSpec } from '../spec/store.ts'
import { tasksExist, updateTaskStatus } from '../tasks/loader.ts'
import type { Check, Task } from '../tasks/schema.ts'
import { type DeadClick, deadClickSchema, isClickShot } from '../verify/dead-clicks.ts'
import { writeImagePreviews } from '../verify/image-previews.ts'
import {
  isScenarioShot,
  type Scenario,
  type ScenarioOutcome,
  scenarioOutcomeSchema,
} from '../verify/scenarios.ts'
import { resolveVerifyPath, verifyTaskDir } from '../verify/shots.ts'
import { detectWeb, servedTaskWebPages } from '../verify/web.ts'
import { createApprovalRun, finishApprovalRun, watchPendingApprovals } from './approvals.ts'
import { restoreAttempt, saveRejected } from './attempts.ts'
import { carriedCriteria, lastJudged, mergeCarried, sameHashes } from './carry.ts'
import { classifyCheckFailure } from './check-failure.ts'
import {
  type CheckResult,
  defaultChecksFor,
  formatCheckFailure,
  roadmapChecksFor,
  runChecks,
  webVerifyChecksFor,
} from './checks.ts'
import {
  enforceContract,
  type LLMFileResponse,
  normalizeRelPath,
  snapshotHashes,
} from './contract.ts'
import {
  commandChecks,
  describeFailure,
  FILE_CRITERIA_CMD,
  fileFailureResult,
  judgedCriteria,
  persistedCriteria,
  resolveCriteria,
  resolveFileCriteria,
  webCriteria,
} from './criteria.ts'
import { isBuildArtifact, isProtectedPath, resolveEffectiveOutputs } from './effective-outputs.ts'
import { recoveryCostEntry, recoveryUsageFor } from './executors/agent-recovery.ts'
import { agenticEngine } from './executors/agentic.ts'
import { missingBinary, retryIfCliMissing } from './executors/cli-discovery.ts'
import { actionApprovalPolicy } from './executors/cli-registry.ts'
import { correctionPrompt } from './executors/retry-prompt.ts'
import { ExecutorParseError, singleShotEngine } from './executors/single-shot.ts'
import { releaseTaskWriterLock } from './executors/task-cli-env.ts'
import {
  cliForTaskEngine,
  engineHasCapability,
  missingTaskCapabilitiesMessage,
  requireTaskEngineForAgent,
  taskEngineById,
  taskEngineForCli,
} from './executors/task-engines.ts'
import type { ExecutorEngine, ExecutorOutcome } from './executors/types.ts'
import {
  fileChangeFromBytes,
  isHostToolingArtifact,
  listCommittedWorktreePaths,
  listWorktreeChanges,
  readGitBaseline,
  readWorktreeDiff,
  worktreeForkPoint,
  worktreeSetupArtifacts,
} from './executors/worktree-diff.ts'
import { providerFailureKind } from './failure-kind.ts'
import { withGitLock } from './git-lock.ts'
import { detectIntegrity, formatIntegrityReason } from './integrity.ts'
import type { RunLogger } from './logger.ts'
import { createChain, createRunContext, type RunContext } from './middleware.ts'
import {
  contextInject,
  instinctApply,
  progressContext,
  roadmapContext,
  skillRoute,
} from './middlewares/index.ts'
import { isSafeRelPath, resolveProjectPath } from './path-policy.ts'
import { buildPrompt, previousFailureForTask } from './prompt.ts'
import {
  type ContentSnapshot,
  computeFileDiffs,
  MAX_RETRIES,
  type QACriterionResult,
  restoreContents,
  runQA,
  snapshotContents,
  uncheckedVisual,
} from './qa.ts'
import {
  acceptedSoFar,
  isVerdict,
  judgeStop,
  rejectionPoints,
  repetitionStop,
  runsSince,
} from './repetition.ts'
import { taskRuns } from './repetition-state.ts'
import type { Worktree } from './sandbox.ts'
import {
  createWorktree,
  IntegrationBaseChanged,
  IntegrationBlockedError,
  MergeConflictError,
  mergeWorktreeBack,
  openWorktree,
  rebaseWorktreeForChecks,
  syncWorktreeWithProject,
} from './sandbox.ts'
import { listDirtyFiles, resolveSandboxMode, type SandboxMode } from './sandbox-policy.ts'
import { requestScenarios, type TaskScenarios, writesScenarios } from './scenario-writer.ts'
import { costBreakdownToJson } from './transcript-parser.ts'

// -- public types --------------------------------------------------------------

/** `runs.snapshot_before/after`: ruta → hash (o `absent`). */
const SnapshotSchema = z.record(z.string(), z.string().nullable())
const VERIFY_FIRST_RESULT = 'verify-first · '

function projectLongLineCheck(root: string, originals: Map<string, string | null>) {
  const byExtension = new Map<string, boolean>()
  return (ext: string): boolean => {
    const cached = byExtension.get(ext)
    if (cached !== undefined) return cached
    const tracked = Bun.spawnSync(['git', 'ls-files', '-z', '--', `*.${ext}`], { cwd: root })
    const paths = tracked.exitCode === 0 ? tracked.stdout.toString().split('\0') : []
    const found = paths
      .filter((path) => path && !path.includes('.min.') && !/(^|\/)(dist|build)\//.test(path))
      .slice(0, 200)
      .some((path) => {
        try {
          const full = resolveProjectPath(root, path)
          const source = originals.has(path)
            ? originals.get(path)
            : lstatSync(full).isFile()
              ? readFileSync(full, 'utf8')
              : null
          return source?.split(/\r?\n/).some((line) => line.length > 400) ?? false
        } catch {
          return false
        }
      })
    byExtension.set(ext, found)
    return found
  }
}

export interface HarnessOpts {
  readProfile?: typeof readUserProfile
  /** Ruta absoluta al proyecto objetivo */
  projectRoot: string
  /** Contenido de AGENTS.md + context.json renderizado como texto (de loadContext) */
  contextText: string
  /** Tarea ya validada, con dependencias verificadas */
  task: Task
  /** Proyecto guardado en SQLite, requerido para sugerir contexto desde el grafo */
  projectId?: string
  /** Logger ya abierto para esta tarea */
  logger: RunLogger
  /** Si true, construye el prompt pero no llama al LLM ni escribe archivos */
  dryRun?: boolean
  /** Sobrescribe el modelo inferido por el router (highest priority) */
  modelOverride?: string
  /** Config loaded from orchestos.config.yaml — used by autoRoute */
  orcheConfig?: OrcheConfig
  /** True if an orchestos.config.yaml file was actually found (vs defaults) */
  orcheConfigFound?: boolean
  /** Sandbox mode resolved by sandbox-policy */
  sandboxMode?: SandboxMode
  /** Base branch to use when creating worktree */
  sandboxBranch?: string | null
  /** If true, keep worktree on failure for debugging */
  keepWorktree?: boolean
  /** Zero checks every invocation; a positive call count enables debounce. */
  monitorCallCount?: number
}

export interface TaskResult {
  status: 'done' | 'retry' | 'failed' | 'blocked' | 'pending' | 'paused'
  /** ID del run insertado en SQLite (vacio si dryRun o fallo antes de insertar) */
  runId: string
  qaVerdict?: 'pass' | 'fail' | 'skipped'
  qaReason?: string
  /** Razon del fallo o retry - para pasarla a updateTaskStatus como retry_reason */
  retryReason?: string
  verificationFailed?: boolean
  pauseCause?: 'exhausted' | 'repeated'
  failureKind?: RunFailureKind
  /** The loops must not spend an attempt on this `retry`. */
  uncharged?: true
  saved_attempt?: string
  resume?: Task['resume']
  filesWritten: string[]
  filesBlocked: string[]
  cost: { inputTokens: number; outputTokens: number; usd: number; usdUnknown?: boolean }
  elapsedMs: number
  /** Context-monitor warnings fired during this run. */
  contextWarnings: ContextWarning[]
}

/** The reviewer's objection that goes to the orchestrator instead of back to the executor. */
type AttemptResult = TaskResult & { toBrain?: { cannotFix?: string } }

// -- main ----------------------------------------------------------------------

class MissingForkPointError extends Error {
  constructor() {
    super('fork-point: missing')
  }
}

// Una base que cambia sin parar no debe dejar la corrida en un bucle.
const MAX_BASE_CHANGES = 3
// Choques de ramas seguidos que paran la tarea.
const CONFLICT_STOP = 3

function readIntegratedHistory(root: string, paths: string[], base: string, commit: string) {
  const after: Record<string, string> = {}
  const before: ContentSnapshot = {}
  const written = []
  for (const path of paths) {
    const content = readGitBaseline(root, path, commit).content
    after[path] = content ? createHash('sha1').update(content).digest('hex') : 'absent'
    if (!content) continue
    const prior = readGitBaseline(root, path, base).content
    if (prior?.equals(content)) continue
    before[path] = { existed: prior !== null, content: prior ?? '' }
    written.push(fileChangeFromBytes(path, content))
  }
  return { after, fileDiffs: computeFileDiffs(before, written, after) }
}

export function integrationChecksFor(
  task: Task,
  root: string,
  baseChecks = task.checks?.length ? task.checks : defaultChecksFor(task.output, root),
): Check[] {
  const declaredCommands = new Set(baseChecks.map((check) => check.cmd))
  return [
    ...baseChecks,
    ...roadmapChecksFor(task.output, root).filter((check) => !declaredCommands.has(check.cmd)),
    ...commandChecks(task.acceptance_criteria),
  ]
}

export async function integrateApprovedWorktree(
  worktree: Worktree,
  task: Task,
  checks: Check[],
  log: RunLogger,
  finalize: (merge: () => string | null) => string | null = (merge) => merge(),
) {
  const message = `orchestos(${task.id}): ${task.description.slice(0, 72)}`
  let results: CheckResult[] = []
  for (let attempt = 1; ; attempt++) {
    try {
      let checkedBase: string | undefined
      if (checks.length || worktree.snapshot) {
        const { base, needsChecks } = rebaseWorktreeForChecks(worktree, task.output, message)
        checkedBase = base
        if (needsChecks) {
          results = await runChecks(checks, worktree.path, log)
          const failures = results.filter(
            (result, index) =>
              result.verifierFailure ||
              result.timedOut ||
              result.exitCode !== (checks[index]?.expect_exit ?? 0),
          )
          // Como en el primer check: un fallo real del ejecutor gana sobre "no pude verificar".
          const failure =
            failures.find((result) => classifyCheckFailure(result) === 'executor') ?? failures[0]
          if (failure) {
            const classification = classifyCheckFailure(failure)
            // Igual que en el primer check (USO.93.3): si no se pudo verificar, no se cobra al ejecutor.
            if (classification !== 'executor')
              return {
                kind: 'verifier' as const,
                reason: harnessText('verifier-unavailable', {
                  error: `${failure.cmd} — ${classification.verifier}`.replace(/\s+/g, ' ').trim(),
                }),
                results,
              }
            const output = (
              failure.verifierFailure ||
              failure.stderr.trim() ||
              failure.stdout.trim() ||
              (failure.timedOut ? 'tiempo agotado' : `exit ${failure.exitCode}`)
            )
              .replace(/\s+/g, ' ')
              .slice(-300)
            return {
              kind: 'check' as const,
              reason: `la base cambió y ${failure.cmd} falla sobre ella: ${output}`,
              results,
            }
          }
        }
      }
      const commitSha = finalize(() =>
        mergeWorktreeBack(worktree, 'commit', message, task.output, {
          protectUserChanges: true,
          checkedBase,
        }),
      )
      return { kind: 'merged' as const, commitSha, results }
    } catch (error) {
      if (error instanceof IntegrationBaseChanged) {
        if (error.retryable && attempt < MAX_BASE_CHANGES) continue
        // No es culpa del ejecutor: pausa sin cobrar y queda Apply.
        return {
          kind: 'base_moved' as const,
          reason: harnessText('integration-base-moved'),
          results,
        }
      }
      if (error instanceof IntegrationBlockedError)
        return { kind: 'integration_blocked' as const, reason: error.message, results }
      throw error
    }
  }
}

interface HeldWorktree {
  /** Intento sin cambios: su worktree se descarta solo si la tarea no queda parada. */
  unchanged?: { worktree: Worktree; resume: NonNullable<Task['resume']> }
}

/** Único punto por el que pasan los bucles de CLI y de grafo: aquí se para un método que se repite. */
export async function runTask(opts: HarnessOpts): Promise<TaskResult> {
  const held: HeldWorktree = {}
  const accepting = !opts.dryRun && opts.task.accept_work !== undefined
  const { toBrain, ...attempt } = await runAttempt(opts, held)
  const result = opts.dryRun
    ? attempt
    : accepting && attempt.verificationFailed
      ? stopAccepted(opts, attempt)
      : stopIfRepeated(opts, attempt, held.unchanged?.resume, toBrain)
  if (held.unchanged && result.pauseCause !== 'repeated' && !opts.keepWorktree) {
    try {
      mergeWorktreeBack(held.unchanged.worktree, 'discard')
    } catch {}
  }
  return result
}

/** Accepting never turns into another attempt: a red check stops the task with its work. */
function stopAccepted(opts: HarnessOpts, result: TaskResult): TaskResult {
  const { projectRoot, task } = opts
  const repetition = {
    ...task.repetition,
    reverified: [...(task.repetition?.reverified ?? []), result.runId],
    stopped: {},
  }
  task.repetition = repetition
  if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, task.id, { repetition })
  const reason = `Stopped: the accepted work failed verification · ${result.retryReason}`
  opts.logger.info(reason)
  return { ...result, status: 'paused', verificationFailed: undefined, retryReason: reason }
}

function stopIfRepeated(
  opts: HarnessOpts,
  result: TaskResult,
  unchanged?: Task['resume'],
  toBrain?: AttemptResult['toBrain'],
): TaskResult {
  const { projectRoot, task, projectId } = opts
  // Un primer intento no tiene con qué compararse; los runs del mismo id serían de otra tarea.
  if (!result.runId || (!toBrain && task.retry_count === 0 && !task.repetition)) return result
  let repetition: Task['repetition']
  let reason: string | undefined
  if (toBrain) {
    const runs = taskRuns(projectRoot, task.id, projectId)
    const repeated = toBrain.cannotFix ? null : repetitionStop(runs, result.runId, task.repetition)
    const stop =
      repeated ??
      judgeStop(
        runs.find(({ id }) => id === result.runId),
        task.repetition,
        toBrain.cannotFix,
      )
    repetition = { ...stop.state, stopped: { ...stop.state.stopped, judge: true } }
    reason = stop.reason
  } else if (result.verificationFailed) {
    // Verificar lo preservado no es un intento del ejecutor: no le gasta su corrección.
    repetition = {
      ...task.repetition,
      reverified: [...(task.repetition?.reverified ?? []), result.runId],
    }
  } else if (result.status !== 'done') {
    const stop = repetitionStop(
      taskRuns(projectRoot, task.id, projectId),
      result.runId,
      task.repetition,
    )
    if (stop) {
      repetition = stop.state
      reason = stop.reason
    } else if (result.pauseCause === 'exhausted' && task.repetition?.diagnosis?.automatic)
      repetition = { ...task.repetition, stopped: { user_only: true } }
    else return result
  } else if (!task.repetition) return result
  task.repetition = repetition
  const resume = reason ? unchanged : undefined
  if (resume) task.resume = resume
  if (tasksExist(projectRoot))
    updateTaskStatus(projectRoot, task.id, { repetition, ...(resume ? { resume } : {}) })
  if (!reason) return result
  opts.logger.info(reason)
  return {
    ...result,
    ...(resume ? { resume } : {}),
    status: 'paused',
    pauseCause: 'repeated',
    verificationFailed: undefined,
    retryReason: reason,
  }
}

async function runAttempt(opts: HarnessOpts, held: HeldWorktree): Promise<AttemptResult> {
  const {
    projectRoot,
    task: t,
    projectId: _projectId,
    logger: log,
    dryRun,
    modelOverride,
    orcheConfig,
    sandboxMode,
    sandboxBranch,
    keepWorktree,
    monitorCallCount,
  } = opts
  const approvalRunId = randomUUID()
  let approvalRunStarted = false
  const t0 = performance.now()
  const runProjectId = _projectId ?? getProject(projectRoot)?.id ?? null

  let worktree: Worktree | null = null
  let retained = false
  let verifyFirst = false
  let continuesAttempt = false
  let rejectedAttempt = false
  let attemptFiles: string[] = []
  let keepVerifyFirst = () => {}
  const failureStatus = (
    status: TaskResult['status'],
    pauseCause?: TaskResult['pauseCause'],
    verificationUnavailable = false,
  ): Pick<TaskResult, 'status' | 'pauseCause' | 'verificationFailed'> =>
    verifyFirst && !verificationUnavailable
      ? { status: 'pending', verificationFailed: true }
      : { status, pauseCause }
  let effectiveRoot = projectRoot
  let failureCtx: RunContext | null = null
  let integrityJson: string | null = null
  let outputWarning = ''
  const withOutputWarning = (result: string) =>
    outputWarning ? `${result} · ${outputWarning}` : result
  let rolesJson: () => string | null = () => null
  let runInserted = false
  let outcome: ExecutorOutcome | null = null
  let acceptingWork = false
  // A clash at integration keeps what the judge approved, so only what changes is judged again.
  let judged:
    | Pick<
        Parameters<typeof insertRun>[0],
        'qa_verdict' | 'qa_reason' | 'qa_model' | 'qa_criteria_json' | 'snapshot_after'
      >
    | undefined

  let recoveryWarning = ''
  let attemptBefore: ContentSnapshot | undefined
  const persistRecovery = () => {
    if (tasksExist(projectRoot))
      updateTaskStatus(projectRoot, t.id, { resume: t.resume, saved_attempt: t.saved_attempt })
  }
  const preserveAttempt = (reason: string, pause = false, keepSession = false) => {
    reason = `${reason}${recoveryWarning ? `; ${recoveryWarning}` : ''}`
    if (pause) reason = reason.replace(/\s+/g, ' ').trim()
    if (!worktree) {
      if (attemptBefore) {
        const saved = saveRejected(
          projectRoot,
          `.orchestos/attempts/${approvalRunId}`,
          t.id,
          attemptBefore,
        )
        if (saved) {
          t.saved_attempt = saved
          persistRecovery()
          restoreContents(projectRoot, attemptBefore)
        }
      }
      return {
        saved_attempt: t.saved_attempt,
        retryReason:
          reason +
          (t.saved_attempt && !reason.includes(t.saved_attempt)
            ? harnessText('saved-note', { path: t.saved_attempt })
            : ''),
      }
    }
    retained = true
    if (verifyFirst) {
      if (!keepSession && t.resume?.session_id) {
        t.resume = { ...t.resume, session_id: undefined }
        persistRecovery()
      }
      return { resume: t.resume, retryReason: reason }
    }
    const resume = {
      worktree: worktree.path,
      branch: worktree.branch,
      base: worktree.baseBranch,
      // A rejected attempt restarts in a clean thread: resuming re-reads the whole failed one on every call.
      session_id:
        keepSession || outcome?.pauseReason || (pause && !outcome)
          ? (outcome?.cliSessionId ?? t.resume?.session_id)
          : undefined,
      ...(outcome && !outcome.pauseReason ? { finished: true } : {}),
    }
    if (!pause && !keepSession) {
      try {
        const fork = worktreeForkPoint(worktree.path)
        if (fork && listWorktreeChanges(worktree.path, fork).length === 0) {
          held.unchanged = { worktree, resume }
          t.resume = undefined
          persistRecovery()
          return { retryReason: reason }
        }
      } catch (error) {
        log.info(`sandbox: cannot inspect attempt; preserving worktree: ${error}`)
      }
    }
    t.resume = resume
    persistRecovery()
    return { resume, retryReason: reason }
  }

  try {
    const verifyRequested = !dryRun && t.verify_first === true
    if (!dryRun && t.verify_first !== undefined) {
      if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, t.id, { verify_first: undefined })
      t.verify_first = undefined
    }
    const accepted = dryRun ? undefined : t.accept_work
    acceptingWork = accepted !== undefined
    if (accepted !== undefined) {
      if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, t.id, { accept_work: undefined })
      t.accept_work = undefined
    }
    // A pause the verifier caused must re-verify the preserved work, not re-run the executor.
    keepVerifyFirst = () => {
      if (!verifyRequested) return
      const patch = {
        verify_first: true,
        ...(accepted !== undefined ? { accept_work: accepted } : {}),
      }
      if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, t.id, patch)
      Object.assign(t, patch)
    }
    if (orcheConfig?.requireSpec) {
      const spec = loadSpec(projectRoot, t.id)
      if (spec?.frontmatter.status !== 'approved') {
        throw new Error(
          `Task '${t.id}' requires an approved spec. Run: orchestos spec approve ${t.id}`,
        )
      }
    }

    const {
      policy,
      worktree: createdWorktree,
      resumed,
      projectSync,
    } = withGitLock(projectRoot, () => {
      const p = dryRun
        ? { mode: 'cwd' as const, branch: null, warnings: [] as string[] }
        : sandboxMode
          ? { mode: sandboxMode, branch: sandboxBranch ?? null, warnings: [] as string[] }
          : resolveSandboxMode(projectRoot)
      const project = getProject(projectRoot)
      const resumed =
        !dryRun && p.mode === 'worktree' && t.resume
          ? openWorktree(
              projectRoot,
              t.resume.worktree,
              t.resume.branch,
              t.resume.base ?? p.branch ?? undefined,
              () => {
                throw new MissingForkPointError()
              },
            )
          : null
      if (t.resume && !resumed && !dryRun) t.resume = undefined
      let projectSync: ReturnType<typeof syncWorktreeWithProject> = null
      if (resumed) {
        try {
          projectSync = syncWorktreeWithProject(resumed, t.output, accepted === undefined)
        } catch (error) {
          log.info(`sandbox: the preserved copy keeps its old base: ${error}`)
        }
      }
      const wt =
        resumed ??
        (p.mode === 'worktree' && p.branch && t.id
          ? createWorktree(t.id, p.branch, projectRoot, project?.setup_script)
          : null)
      return { policy: p, worktree: wt, resumed, projectSync }
    })
    for (const w of policy.warnings) log.info(w)
    const excludedFiles =
      createdWorktree && !createdWorktree.snapshot ? listDirtyFiles(projectRoot) : []

    if (createdWorktree) {
      worktree = createdWorktree
      effectiveRoot = worktree.path
      retained = true
      const fork = resumed ? worktreeForkPoint(worktree.path) : null
      const changes = fork ? listWorktreeChanges(worktree.path, fork) : []
      // Lo que dejó el script de preparación no es trabajo del agente.
      const prepared = new Set(changes.length ? worktreeSetupArtifacts(worktree.path) : [])
      attemptFiles = changes.map(({ path }) => path).filter((path) => !prepared.has(path))
      const clashes = !!projectSync?.conflicts.length
      continuesAttempt = !!resumed && (!fork || attemptFiles.length > 0 || clashes)
      rejectedAttempt = continuesAttempt && !!t.resume?.finished && !!t.retry_reason
      // Checks cannot judge a file with two versions: the agent resolves it first.
      verifyFirst = !!verifyRequested && changes.length > 0 && !clashes
      if (!verifyFirst) {
        t.resume = {
          worktree: worktree.path,
          branch: worktree.branch,
          base: worktree.baseBranch,
          session_id: t.resume?.session_id,
        }
      }
      persistRecovery()
      log.info(`sandbox: worktree created at ${worktree.path} (branch: ${worktree.branch})`)
    } else if (policy.mode === 'worktree') {
      log.info('sandbox: worktree mode selected but no branch/task id — falling back to cwd')
    }

    if (accepted !== undefined && !verifyFirst)
      return {
        status: 'paused',
        retryReason: 'accept_work: there is no preserved work to verify without the agent',
        resume: t.resume,
        saved_attempt: t.saved_attempt,
        runId: '',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: [],
      }

    // -- enrichment chain ------------------------------------------------------
    const ctx = createRunContext(opts)
    failureCtx = ctx
    ctx.effectiveRoot = effectiveRoot
    ctx.worktree = worktree

    // classify-route (inline — not yet a middleware)
    ctx.taskClass = t.task_class ?? classifyTask(t.description)
    const effectiveConfig = orcheConfig ?? loadOrcheConfig(projectRoot)
    let route = autoRoute(t, effectiveConfig)
    // Sin rol Executor, el chat escribe su propio agente en la tarea al crearla (chatAgentTaskFields): también es
    // el respaldo, aunque llegue como modelo de la tarea. Una regla de proyecto que eligió otro modelo no lo es.
    let chatAgentFallback =
      !effectiveConfig.roles.executor &&
      route?.source === 'task' &&
      route.agent === t.chat_origin?.agent &&
      route.model === t.chat_origin.model
    // Sin rol Executor ni motor propio, la tarea corre con el CLI por defecto (su modelo, vacío).
    if (!route && !modelOverride && !t.engine && !effectiveConfig.roles.executor) {
      await primeCliHealth()
      const fallback = defaultCliAssignment()
      if (fallback && taskEngineForCli(fallback.agent)) {
        route = {
          agent: fallback.agent,
          provider: fallback.agent,
          model: '',
          source: 'executor',
          level: t.executor_level ?? 'mechanical',
        }
        chatAgentFallback = true
      }
    }
    const routeAgent = route?.agent ?? cliForTaskEngine(t.engine) ?? 'api'
    const needs = t.needs
    if (needs?.length && !needs.every((cap) => engineHasCapability(t.engine ?? routeAgent, cap))) {
      throw new Error(missingTaskCapabilitiesMessage(needs))
    }
    if (!route && !modelOverride) {
      const engineCli = cliForTaskEngine(t.engine)
      if (engineCli && effectiveConfig.roles.executor)
        throw new Error(
          `task ${t.id} runs on ${engineCli} but has no executor_model, and the Executor is ${effectiveConfig.roles.executor.agent}`,
        )
      throw new RoleUnassignedError('executor')
    }
    // El Revisor se resuelve solo si la revisión corre: sin rol asignado, hace de revisor el agente que pidió la
    // tarea en el chat o, si no, el que la ejecuta.
    let reviewerClientCache: ReturnType<typeof roleClient> | undefined
    const reviewerFallback: RoleAssignment | undefined =
      t.chat_origin ??
      (route
        ? {
            agent: route.agent,
            model: route.model,
            effort: route.effort,
            ...(route.agent === 'api' ? { provider: route.provider } : {}),
          }
        : undefined)
    const effectiveReviewer =
      effectiveConfig.roles.reviewer ?? reviewerFallback ?? defaultCliAssignment()
    const configuredExecutor =
      route?.level === 'judgment'
        ? (effectiveConfig.roles.executor_judgment ?? effectiveConfig.roles.executor)
        : effectiveConfig.roles.executor
    rolesJson = () =>
      JSON.stringify({
        executor: {
          agent: routeAgent,
          model: ctx.model,
          level: route?.level ?? t.executor_level ?? 'mechanical',
          ...(route?.levelFallback ? { levelFallback: true } : {}),
          source:
            modelOverride !== undefined && modelOverride !== route?.model
              ? 'override'
              : chatAgentFallback
                ? 'chat-agent'
                : route?.source === 'task'
                  ? 'task'
                  : 'config',
        },
        configured: configuredExecutor
          ? {
              agent: configuredExecutor.agent,
              model: configuredExecutor.model,
            }
          : undefined,
        reviewer: effectiveReviewer
          ? { agent: effectiveReviewer.agent, model: effectiveReviewer.model }
          : undefined,
        ...(excludedFiles.length ? { excluded: excludedFiles } : {}),
      })
    const reviewerClient = () =>
      (reviewerClientCache ??= roleClient(
        effectiveConfig,
        'reviewer',
        { cwd: effectiveRoot, projectRoot, timeoutMs: effectiveConfig.external?.timeoutMs },
        reviewerFallback,
      ))
    ctx.model = modelOverride ?? route!.model
    ctx.providerName = route?.provider ?? t.executor
    ctx.provider =
      routeAgent === 'api'
        ? getProvider(ctx.providerName)
        : {
            ...clientFromAssignment(
              'executor',
              { agent: routeAgent, model: ctx.model, effort: route?.effort },
              { cwd: effectiveRoot, projectRoot },
            ).provider,
            name: routeAgent,
          }
    ctx.cliEffort = ctx.task.cli_effort ?? route?.effort

    // Fila de fases de la tarjeta (USO.80): un paso `phase` al entrar a cada fase del harness.
    const emitPhase = (
      phase: 'executor' | 'checks' | 'reviewer',
      agent: string,
      model: string,
      skipped?: boolean,
      level?: 'judgment',
    ) => {
      try {
        insertRunStep(
          ctx.task.id,
          {
            type: 'phase',
            label: phase,
            detail: JSON.stringify({
              phase,
              agent,
              model,
              ...(skipped ? { skipped: true } : {}),
              ...(level ? { level } : {}),
            }),
          },
          runProjectId,
        )
      } catch (error) {
        console.error('Failed to persist run phase', { task_id: ctx.task.id, phase, error })
      }
    }

    const chain = createChain<RunContext>()
    chain
      .use(skillRoute)
      .use(roadmapContext)
      .use(contextInject)
      .use(progressContext)
      .use(instinctApply)

    await chain.run(ctx)

    attemptBefore = verifyFirst ? {} : snapshotContents(effectiveRoot, t.output)
    const dirtyBefore: ContentSnapshot = {}
    if (!worktree) {
      const status = Bun.spawnSync(
        ['git', 'status', '--porcelain=v1', '-z', '--untracked-files=all'],
        { cwd: effectiveRoot, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      )
      if (status.exitCode === 0) {
        const entries = status.stdout.toString().split('\0').filter(Boolean)
        const paths: string[] = []
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]
          if (!entry) continue
          paths.push(entry.slice(3))
          if (/[RC]/.test(entry.slice(0, 2))) {
            const source = entries[++i]
            if (source) paths.push(source)
          }
        }
        for (const path of paths) {
          if (!isSafeRelPath(path) || isProtectedPath(path)) continue
          try {
            const target = resolveProjectPath(effectiveRoot, path, 'write')
            if (existsSync(target) && !lstatSync(target).isFile()) continue
            Object.assign(dirtyBefore, snapshotContents(effectiveRoot, [path]))
          } catch {}
        }
      }
    }
    if (!worktree && t.saved_attempt && !dryRun) {
      const conflicts = restoreAttempt(projectRoot, t.saved_attempt, t.id, attemptBefore)
      if (conflicts.length) {
        recoveryWarning = harnessText('no-overwrite', {
          conflicts: conflicts.join(', '),
          path: t.saved_attempt,
        })
        t.retry_reason = recoveryWarning
        if (tasksExist(projectRoot))
          updateTaskStatus(projectRoot, t.id, { retry_reason: t.retry_reason })
      }
    }

    // build prompt
    const repetition = ctx.task.repetition
    const runs =
      repetition?.diagnosis || rejectedAttempt ? taskRuns(projectRoot, t.id, opts.projectId) : []
    const newMethod =
      repetition?.diagnosis && !runsSince(runs, repetition.after_run).some(isVerdict)
        ? newMethodText(
            repetition.diagnosis,
            acceptedSoFar(runs),
            runs
              .filter(isVerdict)
              .slice(0, 1)
              .flatMap(rejectionPoints)
              .map(
                ({ label, reason, done_when }) =>
                  `${label}: ${reason}${done_when ? ` (done when: ${done_when})` : ''}`,
              ),
          )
        : undefined
    const correcting = rejectedAttempt && !newMethod
    const previousFailure =
      newMethod || correcting
        ? undefined
        : ctx.task.resume || ctx.task.saved_attempt
          ? ctx.task.retry_reason
          : previousFailureForTask(ctx.task)
    const { system, userContent } = buildPrompt(
      ctx.task,
      ctx.effectiveContext,
      projectRoot,
      ctx.skillInstructions,
      ctx.instinctBlock,
      previousFailure,
      ctx.roadmapInstructions,
      ctx.progressBlock,
    )
    const withMethod = newMethod ? `${userContent}\n${newMethod}` : userContent
    ctx.prompt = {
      system,
      // `t.resume` se llena también con un worktree nuevo, para recuperarlo: no dice que haya un intento.
      userContent: continuesAttempt
        ? `${withMethod}${resumeNote(attemptFiles, correcting ? acceptedSoFar(runs) : [], projectSync)}${correcting ? `\n\n${correctionPrompt(ctx.task)}` : ''}`
        : t.saved_attempt
          ? `${withMethod}${savedAttemptNote(t.saved_attempt, newMethod ? '' : (t.retry_reason ?? ''))}`
          : withMethod,
    }

    // The agent gets the same commands that will judge its work.
    ctx.verificationCommands = integrationChecksFor(ctx.task, ctx.effectiveRoot).map((check) =>
      check.expect_exit ? `${check.cmd} (expected exit code ${check.expect_exit})` : check.cmd,
    )

    // -- dry run ---------------------------------------------------------------
    if (dryRun) {
      const routeInfo = route ? ` [${route.agent}/${route.model} (${route.source})]` : ''
      console.log(
        `[harness] dry-run - provider: ${ctx.providerName}, model: ${ctx.model}${routeInfo}, reviewer: ${effectiveConfig.roles.reviewer ? `${effectiveConfig.roles.reviewer.agent}/${effectiveConfig.roles.reviewer.model}` : 'same agent'}, system: ${system.length} chars`,
      )
      return {
        status: 'done',
        resume: t.resume,
        runId: '',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: [],
      }
    }

    // -- snapshot before -------------------------------------------------------
    const before = verifyFirst ? {} : snapshotHashes(ctx.effectiveRoot, ctx.task.output)
    const beforeContent = attemptBefore

    await ensureCatalogLoaded()
    const promptTokens = estimateTokens(system) + estimateTokens(userContent)
    const contextWindow = contextWindowFor(ctx.model)
    const MIN_OUTPUT_BUDGET = 2048
    const SAFETY_MARGIN = 8192
    const availableForOutput = contextWindow - promptTokens - SAFETY_MARGIN
    if (!verifyFirst && availableForOutput < MIN_OUTPUT_BUDGET) {
      const reason = `context insuficiente: prompt ~${promptTokens} tokens deja sólo ~${Math.max(availableForOutput, 0)} tokens de margen en una ventana de ${contextWindow} (modelo ${ctx.model}) — se necesitan al menos ${MIN_OUTPUT_BUDGET}`
      log.info(`context budget: ${reason} — dejando paused sin llamar al LLM`)
      return {
        status: 'paused',
        ...preserveAttempt(reason, true),
        runId: '',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: ctx.contextWarnings,
      }
    }
    // Derivar max_tokens de la ventana; aplicar el tope del proveedor solo si está publicado.
    const providerRealCap = knownMaxOutputTokensFor(ctx.model)
    const maxTokens =
      providerRealCap > 0 ? Math.min(availableForOutput, providerRealCap) : availableForOutput

    const routeEngine =
      requireTaskEngineForAgent(route?.agent)?.engineId ?? effectiveConfig.apiMode ?? 'single-shot'
    const requestedEngine = ctx.task.engine ?? routeEngine
    let engine: ExecutorEngine = singleShotEngine
    if (requestedEngine === 'agentic') engine = agenticEngine
    else engine = taskEngineById(requestedEngine)?.engine ?? singleShotEngine
    if (requestedEngine === 'agentic' && !supportsToolCalling(ctx.providerName, ctx.model)) {
      log.info(
        `agentic engine requested but ${ctx.providerName}/${ctx.model} does not support tool-calling — falling back to single-shot`,
      )
      engine = singleShotEngine
    }
    const maxIterations = effectiveConfig.agentic?.maxIterations ?? 15

    let llmResponse: {
      inputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
    }
    let cost: number
    let parsed: LLMFileResponse
    let elapsed: number
    let taskScenarios: TaskScenarios | undefined
    try {
      const reviewer = effectiveConfig.roles.reviewer
      if (
        writesScenarios(ctx.task, effectiveRoot, reviewer, { agent: routeAgent, model: ctx.model })
      )
        taskScenarios = requestScenarios({
          projectId: runProjectId ?? 'local',
          task: ctx.task,
          storedOnly: verifyFirst,
          client: (cwd, timeoutMs) => roleClient(effectiveConfig, 'reviewer', { cwd, timeoutMs }),
        })
      clearRunSteps(ctx.task.id, runProjectId)
      let runOutcome: ExecutorOutcome
      if (verifyFirst) {
        emitPhase('checks', routeAgent, ctx.model)
        runOutcome = {
          files: readWorktreeDiff(ctx.effectiveRoot, ctx.task.output),
          inputTokens: 0,
          outputTokens: 0,
          usd: 0,
          iterations: 0,
          costByIteration: [],
          log: ['verify-first: se verifica el trabajo preservado sin llamar al ejecutor'],
        }
        for (const message of runOutcome.log) log.info(message)
      } else {
        emitPhase(
          'executor',
          routeAgent,
          ctx.model,
          false,
          route?.level === 'judgment' && !route.levelFallback ? 'judgment' : undefined,
        )
        const policy = actionApprovalPolicy(requestedEngine, t.approvalMode)
        ctx.task = { ...ctx.task, approvalMode: policy.approvalMode }
        const approvals =
          policy.approvalMode !== 'full'
            ? createApprovalRun(approvalRunId, t.id, runProjectId, policy.approvalMode)
            : undefined
        approvalRunStarted = !!approvals
        const stopApprovalNotices = approvals
          ? watchPendingApprovals(approvalRunId, (message) => {
              log.info(message)
              console.error(`[${t.id}] ${redactSensitive(message)}`)
            })
          : undefined
        try {
          const engineRun = () =>
            engine.run(ctx, {
              approvals,
              maxTokens,
              maxIterations,
              onStep: (event) => {
                try {
                  insertRunStep(ctx.task.id, event, runProjectId)
                } catch (error) {
                  console.error('Failed to persist run step', {
                    task_id: ctx.task.id,
                    type: event.type,
                    error,
                  })
                }
              },
            })
          runOutcome = await retryIfCliMissing(engineRun)
        } finally {
          stopApprovalNotices?.()
          releaseTaskWriterLock(ctx.effectiveRoot)
        }
      }
      outcome = runOutcome
      if (!verifyFirst && worktree && t.resume && !runOutcome.pauseReason) {
        t.resume = {
          ...t.resume,
          session_id: runOutcome.cliSessionId ?? t.resume.session_id,
          finished: true,
        }
        persistRecovery()
      }
      if (runOutcome.usdUnknown) for (const message of runOutcome.log) log.info(message)
      llmResponse = {
        inputTokens: runOutcome.inputTokens,
        outputTokens: runOutcome.outputTokens,
        cacheReadTokens: runOutcome.cacheReadTokens ?? 0,
        cacheWriteTokens: runOutcome.cacheWriteTokens ?? 0,
      }
      cost = runOutcome.usd
      parsed = { files: runOutcome.files }
      elapsed = Math.round(performance.now() - t0)
    } catch (e: any) {
      if (verifyFirst) throw e
      if (e instanceof ExecutorParseError) {
        elapsed = Math.round(performance.now() - t0)
        log.error(`parse error: ${e.message}`)
        const runId = insertRun({
          roles_json: rolesJson(),
          failure_kind: 'parse',
          ...(approvalRunStarted ? { id: approvalRunId } : {}),
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
          instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
          task_id: ctx.task.id,
          allowed_outputs: JSON.stringify(ctx.task.output),
          files_attempted: null,
          files_authorized: null,
          files_blocked: null,
          snapshot_before: JSON.stringify(before),
          snapshot_after: null,
          qa_verdict: null,
          qa_reason: null,
          context_source: ctx.contextSource,
          context_tokens: ctx.contextTokens,
          context_warnings_json: ctx.contextWarnings.length
            ? JSON.stringify(ctx.contextWarnings)
            : null,
          status: 'failed',
          input_tokens: e.inputTokens,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: e.outputTokens,
          usd_cost: e.usd,
          elapsed_ms: elapsed,
          result: e.message,
        })
        runInserted = true
        return {
          status: ctx.task.retry_count + 1 >= MAX_RETRIES ? 'paused' : 'failed',
          pauseCause: ctx.task.retry_count + 1 >= MAX_RETRIES ? 'exhausted' : undefined,
          runId,
          ...preserveAttempt(`parse error: ${e.message}`, ctx.task.retry_count + 1 >= MAX_RETRIES),
          filesWritten: [],
          filesBlocked: [],
          cost: { inputTokens: e.inputTokens, outputTokens: e.outputTokens, usd: e.usd },
          elapsedMs: elapsed,
          contextWarnings: ctx.contextWarnings,
        }
      }
      const elapsedLLM = Math.round(performance.now() - t0)
      const unavailableCli = missingBinary(e)
      const failureKind = unavailableCli ? 'process-exit' : providerFailureKind(e)
      // Only an exit the harness can attribute to the CLI itself is free; "exited with code 1" may be the project.
      const cliInfra =
        unavailableCli !== null ||
        /^codex produced no turn\.completed event|^the agent stopped before finishing$|^failed to spawn claude code:/i.test(
          e.message,
        )
      const paused =
        ['timeout', 'quota', 'rate-limit'].includes(failureKind) ||
        (failureKind === 'process-exit' && cliInfra)
      const reason = unavailableCli ? `CLI no disponible: ${e.message}` : e.message
      if (failureKind === 'process-exit' && cliInfra) keepVerifyFirst()
      log.error(`LLM call failed: ${e.message}`)
      const usage = recoveryUsageFor(e)
      const usdUnknown = requestedEngine === 'codex' && usage?.usd === null ? true : undefined
      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: failureKind,
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(ctx.task.output),
        files_attempted: null,
        files_authorized: null,
        files_blocked: null,
        snapshot_before: JSON.stringify(before),
        snapshot_after: null,
        qa_verdict: null,
        qa_reason: null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        status: 'failed',
        input_tokens: usage?.inputTokens ?? 0,
        output_tokens: usage?.outputTokens ?? 0,
        cache_read_tokens: usage?.cacheReadTokens ?? 0,
        cache_write_tokens: usage?.cacheWriteTokens ?? 0,
        usd_cost: usage?.usd ?? 0,
        usd_unknown: usdUnknown,
        cost_breakdown_json: usage
          ? costBreakdownToJson([recoveryCostEntry('recovery', ctx.model, usage)])
          : null,
        elapsed_ms: elapsedLLM,
        result: reason,
      })
      runInserted = true
      return {
        status: paused ? 'paused' : 'failed',
        failureKind,
        runId,
        ...preserveAttempt(reason, paused),
        filesWritten: [],
        filesBlocked: [],
        cost: {
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          usd: usage?.usd ?? 0,
          usdUnknown,
        },
        elapsedMs: elapsedLLM,
        contextWarnings: ctx.contextWarnings,
      }
    }
    let breakdownJson = outcome ? costBreakdownToJson(outcome.costByIteration) : null

    const declaredOutputs = ctx.task.output
    const forkPoint = worktree ? worktreeForkPoint(worktree.path) : null
    const setupArtifacts = new Set(worktree ? worktreeSetupArtifacts(worktree.path) : [])
    const deletedPaths =
      worktree && forkPoint
        ? listWorktreeChanges(worktree.path, forkPoint)
            .filter(
              ({ path, deleted }) =>
                deleted &&
                (!setupArtifacts.has(path) || declaredOutputs.includes(path)) &&
                !isHostToolingArtifact(path, declaredOutputs) &&
                !isBuildArtifact(path, declaredOutputs),
            )
            .map(({ path }) => path)
        : []
    const effective = resolveEffectiveOutputs(declaredOutputs, [
      ...parsed.files.map((file) => file.path),
      ...deletedPaths,
    ])
    parsed.files = parsed.files.filter((file) => !isBuildArtifact(file.path, declaredOutputs))
    ctx.task = { ...ctx.task, output: effective.outputs }

    // -- contract enforcement --------------------------------------------------
    let worktreeBlocked: string[] = []
    let qaChangedPaths: string[] | undefined
    let worktreeViolation = false
    let missingForkPoint = false
    let contractResult: ReturnType<typeof enforceContract>
    try {
      if (effective.protectedHits.length) {
        worktreeBlocked = effective.protectedHits
        worktreeViolation = true
        throw new Error(
          `CONTRACT VIOLATION — protected paths: ${effective.protectedHits.join(', ')}`,
        )
      }
      for (const path of effective.outputs) {
        if (Object.hasOwn(beforeContent, path)) continue
        const dirty = !worktree && Object.hasOwn(dirtyBefore, path) ? dirtyBefore[path] : undefined
        if (dirty) {
          const previous = dirty
          beforeContent[path] = previous
          before[path] = previous.existed
            ? createHash('sha1').update(previous.content).digest('hex')
            : 'absent'
          continue
        }
        resolveProjectPath(ctx.effectiveRoot, path, 'write')
        if (worktree && !forkPoint) {
          missingForkPoint = true
          throw new Error('fork-point: missing')
        }
        const previous = readGitBaseline(ctx.effectiveRoot, path, forkPoint ?? 'HEAD')
        const existed = previous.content !== null
        beforeContent[path] = {
          existed,
          content: previous.content ?? '',
          // Without git there is no original for extra paths: mark absent, leave untouched on rollback.
          ...(previous.git ? {} : { restore: false }),
        }
        before[path] = previous.content
          ? createHash('sha1').update(previous.content).digest('hex')
          : 'absent'
      }
      contractResult = enforceContract(ctx.effectiveRoot, parsed, ctx.task.output)
      if (worktree) {
        const forkPoint = worktreeForkPoint(worktree.path)
        worktreeViolation = true
        if (!forkPoint) {
          missingForkPoint = true
          worktreeBlocked = ['fork-point: missing']
          throw new Error('fork-point: missing')
        }
        const allowed = ctx.task.output.map(normalizeRelPath)
        const committed = new Set(listCommittedWorktreePaths(worktree.path, forkPoint))
        const changes = new Map(
          listWorktreeChanges(worktree.path, forkPoint).map((change) => [change.path, change]),
        )
        // A working-file revert must not hide an undeclared committed path.
        for (const path of committed) {
          if (!changes.has(path)) changes.set(path, { path, deleted: false })
        }
        const violations = [...changes.values()].filter(({ path }) => isProtectedPath(path))
        worktreeBlocked = violations.map(({ path }) => normalizeRelPath(path))
        if (violations.length) {
          throw new Error(`CONTRACT VIOLATION — protected paths: ${worktreeBlocked.join(', ')}`)
        }
        worktreeViolation = false
        qaChangedPaths = [...changes.keys()]
          .map(normalizeRelPath)
          .filter((path) => allowed.includes(path))
          .sort()
      }
    } catch (e: any) {
      const attempted = parsed.files.map((f) => f.path)
      const blocked = [
        ...new Set([...attempted.filter((p) => !ctx.task.output.includes(p)), ...worktreeBlocked]),
      ]
      if (missingForkPoint) {
        keepVerifyFirst()
        log.error(e.message)
      } else log.contractViolation(blocked)
      const exhausted = ctx.task.retry_count + 1 >= MAX_RETRIES
      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: missingForkPoint ? 'unexpected' : 'contract',
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(attempted),
        files_authorized: JSON.stringify(attempted.filter((p) => ctx.task.output.includes(p))),
        files_blocked: JSON.stringify(blocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: null,
        qa_verdict: null,
        qa_reason: null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: breakdownJson,
        status: 'blocked',
        input_tokens: llmResponse.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: llmResponse.outputTokens,
        usd_cost: cost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: elapsed,
        result: e.message,
      })
      runInserted = true
      return {
        ...failureStatus(
          missingForkPoint || exhausted ? 'paused' : 'failed',
          !missingForkPoint && exhausted ? 'exhausted' : undefined,
          missingForkPoint,
        ),
        runId,
        ...preserveAttempt(
          missingForkPoint
            ? `Fallo del arnés: ${e.message}`
            : `contract violation: ${worktreeViolation ? e.message : blocked.join(', ')}`,
          missingForkPoint || exhausted,
        ),
        filesWritten: [],
        filesBlocked: blocked,
        cost: {
          inputTokens: llmResponse.inputTokens,
          outputTokens: llmResponse.outputTokens,
          usd: cost,
          usdUnknown: outcome?.usdUnknown,
        },
        elapsedMs: elapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    const after = snapshotHashes(ctx.effectiveRoot, ctx.task.output)
    if (outcome?.pauseReason) {
      const runId = insertRun({
        roles_json: rolesJson(),
        id: approvalRunId,
        failure_kind: 'unknown',
        project_id: runProjectId,
        cli_session_id: outcome.cliSessionId ?? null,
        executor_reply: outcome.finalText ?? null,
        task_id: ctx.task.id,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: null,
        qa_reason: null,
        cost_breakdown_json: breakdownJson,
        file_diffs: JSON.stringify(computeFileDiffs(beforeContent, contractResult.written, after)),
        status: 'failed',
        input_tokens: llmResponse.inputTokens,
        output_tokens: llmResponse.outputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        usd_cost: cost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: elapsed,
        result: outcome.pauseReason,
      })
      runInserted = true
      return {
        status: 'paused',
        runId,
        ...preserveAttempt(outcome.pauseReason, true),
        filesWritten: [],
        filesBlocked: [],
        cost: { ...llmResponse, usd: cost, usdUnknown: outcome?.usdUnknown },
        elapsedMs: elapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    // -- no effective writes (BEFORE QA — no tokens spent) ---------------------
    const preservedOutputs = new Set<string>()
    const integrityAttemptOutputs = new Set<string>()
    let integrityRetried = false
    for (const run of listRunsByTaskId(ctx.task.id, runProjectId)) {
      const integrityAttempt = run.failure_kind === 'integrity'
      // El paso de verify-first no tuvo agente: aporta su línea base, pero no gasta el turno de corrección.
      integrityRetried ||= integrityAttempt && !run.result?.startsWith(VERIFY_FIRST_RESULT)
      if (!integrityAttempt && run.failure_kind !== 'output_missing') continue
      // Un snapshot inválido no prueba que un intento anterior escribiera el output.
      const previousBefore = parseJson(SnapshotSchema, run.snapshot_before ?? '')
      const previousAfter = parseJson(SnapshotSchema, run.snapshot_after ?? '')
      if (!previousBefore.ok || !previousAfter.ok) continue
      for (const [path, hash] of Object.entries(previousAfter.data)) {
        if (hash === null || hash === previousBefore.data[path]) continue
        const normalized = normalizeRelPath(path)
        if (!isSafeRelPath(normalized) || isProtectedPath(normalized)) continue
        if (hash !== 'absent') preservedOutputs.add(normalized)
        if (integrityAttempt) integrityAttemptOutputs.add(normalized)
      }
    }
    const hasPreservedOutputs = [...preservedOutputs].some((path) =>
      existsSync(join(ctx.effectiveRoot, path)),
    )
    if (contractResult.written.length === 0 && deletedPaths.length === 0 && !hasPreservedOutputs) {
      const keptPaths = contractResult.written.map((f) => f.path)
      const commitSha = null
      const commitBaseSha = null
      const reason = 'no changes'
      const elapsedMissing = Math.round(performance.now() - t0)
      // Solo la primera vez vuelve a la misma sesión; la segunda seguida, sesión nueva.
      const firstMissing =
        taskRuns(projectRoot, t.id, opts.projectId)[0]?.failure_kind !== 'output_missing'
      const absent = ctx.task.output.filter(
        (path) =>
          !hasMagic(path, { magicalBraces: true }) && !existsSync(join(ctx.effectiveRoot, path)),
      )
      const detail = absent.length
        ? harnessText('absent-outputs', { paths: absent.join(', ') })
        : harnessText('unchanged-outputs')
      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: 'output_missing',
        commit_sha: commitSha,
        commit_base_sha: commitBaseSha,
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: 'fail',
        qa_reason: reason,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: breakdownJson,
        status: 'failed',
        input_tokens: llmResponse.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: llmResponse.outputTokens,
        usd_cost: cost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: elapsedMissing,
        result: `${reason} — kept ${contractResult.written.length} file(s)`,
      })
      runInserted = true
      if (!verifyFirst) log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
      const missingExhausted = ctx.task.retry_count + 1 >= MAX_RETRIES
      return {
        ...failureStatus(
          missingExhausted ? 'paused' : 'retry',
          missingExhausted ? 'exhausted' : undefined,
        ),
        runId,
        qaVerdict: 'fail',
        qaReason: reason,
        ...preserveAttempt(
          firstMissing ? `${reason}: ${detail}` : reason,
          missingExhausted,
          firstMissing,
        ),
        filesWritten: keptPaths,
        filesBlocked: [],
        cost: {
          inputTokens: llmResponse.inputTokens,
          outputTokens: llmResponse.outputTokens,
          usd: cost,
          usdUnknown: outcome?.usdUnknown,
        },
        elapsedMs: elapsedMissing,
        contextWarnings: ctx.contextWarnings,
      }
    }

    const normalizedDeletedPaths = new Set(deletedPaths.map(normalizeRelPath))
    const missing = declaredOutputs
      .filter(
        (path) =>
          !hasMagic(path, { magicalBraces: true }) &&
          !/[\\/]$/.test(path) &&
          !normalizedDeletedPaths.has(normalizeRelPath(path)) &&
          !existsSync(join(ctx.effectiveRoot, normalizeRelPath(path))),
      )
      .map(normalizeRelPath)
    if (missing.length) {
      outputWarning = harnessText('outputs-not-created', { paths: missing.join(', ') })
      log.info(outputWarning)
    }

    const integrityPaths = new Set([
      ...contractResult.written.map(({ path }) => path),
      ...normalizedDeletedPaths,
      ...integrityAttemptOutputs,
    ])
    const integrityFiles = [...integrityPaths].map((path) => {
      const previous = Object.hasOwn(beforeContent, path) ? beforeContent[path] : undefined
      // The resumed worktree already contains the edits from the integrity attempt.
      const original =
        forkPoint && integrityAttemptOutputs.has(path)
          ? readGitBaseline(ctx.effectiveRoot, path, forkPoint).content
          : previous?.existed
            ? previous.content
            : null
      const full = resolveProjectPath(ctx.effectiveRoot, path, 'read')
      return {
        path,
        before: original?.toString() ?? null,
        after: existsSync(full) && lstatSync(full).isFile() ? readFileSync(full, 'utf8') : null,
      }
    })
    const signals = detectIntegrity({
      declaredOutputs,
      files: integrityFiles,
      projectHasLongLines: projectLongLineCheck(
        ctx.effectiveRoot,
        new Map(integrityFiles.map(({ path, before }) => [path, before])),
      ),
    })
    integrityJson = signals.length ? JSON.stringify(signals) : null
    const invariants = signals.filter((signal) => !signal.warning)
    if (
      invariants.length &&
      (verifyFirst || (!integrityRetried && ctx.task.retry_count + 1 < MAX_RETRIES))
    ) {
      const reason = formatIntegrityReason(invariants)
      const elapsedIntegrity = Math.round(performance.now() - t0)
      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: 'integrity',
        integrity_json: integrityJson,
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: 'fail',
        qa_reason: reason,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: breakdownJson,
        status: 'failed',
        input_tokens: llmResponse.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: llmResponse.outputTokens,
        usd_cost: cost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: elapsedIntegrity,
        result: withOutputWarning(
          `${verifyFirst ? VERIFY_FIRST_RESULT : ''}${reason} — kept ${contractResult.written.length} file(s)`,
        ),
      })
      runInserted = true
      if (!verifyFirst) log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
      return {
        ...failureStatus('retry'),
        runId,
        qaVerdict: 'fail',
        qaReason: reason,
        ...preserveAttempt(reason),
        filesWritten: contractResult.written.map((file) => file.path),
        filesBlocked: [],
        cost: {
          inputTokens: llmResponse.inputTokens,
          outputTokens: llmResponse.outputTokens,
          usd: cost,
          usdUnknown: outcome?.usdUnknown,
        },
        elapsedMs: elapsedIntegrity,
        contextWarnings: ctx.contextWarnings,
      }
    }

    // -- context-monitor -------------------------------------------------------
    if (shouldCheck(monitorCallCount ?? 0)) {
      await ensureCatalogLoaded()
      const monitorState: RunState = {
        ...lastCallContext(
          { ...outcome, inputTokens: llmResponse.inputTokens },
          contextWindowFor(ctx.model),
          routeAgent !== 'api' || !!cliForTaskEngine(requestedEngine),
        ),
        cumulativeCostUsd: cost,
        recentToolCalls: [],
        filesModified: contractResult.written.length,
      }
      for (const w of checkContextHealth(monitorState)) {
        ctx.contextWarnings.push(w)
        log.info(`[context-monitor] ${w.severity.toUpperCase()} ${w.code}: ${w.message}`)
      }
    }

    if (worktree) {
      const conflictRoot = worktree.path
      const conflicts = listWorktreeChanges(conflictRoot, forkPoint ?? 'HEAD')
        .filter(
          ({ path, deleted }) =>
            !deleted &&
            /^<<<<<<< |^>>>>>>> /m.test(
              readFileSync(resolveProjectPath(conflictRoot, path, 'read'), 'utf8'),
            ),
        )
        .map(({ path }) => path)
      if (conflicts.length)
        throw new MergeConflictError(
          conflicts,
          worktree.baseBranch,
          `Quedan marcadores de conflicto en: ${conflicts.join(', ')}. En este intento solo resuelve el choque, sin usar git.`,
        )
    }

    const declaredChecks = ctx.task.checks && ctx.task.checks.length > 0 ? ctx.task.checks : []
    const baseChecks =
      declaredChecks.length > 0
        ? declaredChecks
        : defaultChecksFor(ctx.task.output, ctx.effectiveRoot)
    const attemptDir = join(
      runProjectId ?? 'local',
      verifyTaskDir(ctx.task.id),
      String(ctx.task.retry_count + 1),
      approvalRunId,
    )
    const outDir = join(orchestosDir(), 'verify', attemptDir)
    const web = detectWeb(ctx.effectiveRoot)
    const pages =
      web.kind === 'static'
        ? servedTaskWebPages(ctx.task.output, web.dir, ctx.effectiveRoot)
        : undefined
    const webChecks = webVerifyChecksFor(
      ctx.effectiveRoot,
      outDir,
      baseChecks.some((check) => /\brun build$/.test(check.cmd)),
      webCriteria(ctx.task.acceptance_criteria, pages),
      pages,
      // The build check may create or replace the served directory before verification starts.
      web.kind === 'build' ? ctx.task.output : undefined,
    )
    // Orden: file → checks (con los `command`) → verify-web (con `http`/`dom`) → juez.
    const fileResolved = resolveFileCriteria(ctx.task.acceptance_criteria, ctx.effectiveRoot)
    const fileFailure = fileFailureResult(fileResolved)
    const effectiveChecks = [
      ...integrationChecksFor(ctx.task, ctx.effectiveRoot, baseChecks),
      ...webChecks,
    ]
    // A file criterion the verifier could not read must not hide a real failure in the other checks.
    const fileBlocks = fileFailure && !fileFailure.verifierFailure
    const runsWeb = webChecks.length > 0 && !fileBlocks
    const written = runsWeb ? await taskScenarios?.take() : undefined
    if (written?.error) log.info(`Scenarios not written by the reviewer: ${written.error}`)
    if (written?.usage && outcome) {
      const { usage } = written
      const known = usage.usd ?? knownCost(usage.model, usage.inputTokens, usage.outputTokens)
      outcome = {
        ...outcome,
        costByIteration: [
          ...outcome.costByIteration,
          {
            label: 'scenarios',
            model: usage.model,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            costUsd: known ?? 0,
            ...(known === null ? { source: 'unknown' as const } : {}),
          },
        ],
      }
      breakdownJson = costBreakdownToJson(outcome.costByIteration)
      cost += known ?? 0
      llmResponse = {
        ...llmResponse,
        inputTokens: llmResponse.inputTokens + usage.inputTokens,
        outputTokens: llmResponse.outputTokens + usage.outputTokens,
      }
    }
    const scenarios = runsWeb
      ? writeScenarioInput(runProjectId, written?.scenarios ?? [], outDir, log)
      : []
    let screenshots: string[] = []
    let checksResults: CheckResult[] = []
    let resolvedCriteria = fileResolved
    if (fileFailure || effectiveChecks.length > 0) {
      if (!verifyFirst) emitPhase('checks', routeAgent, ctx.model)
      checksResults = fileBlocks
        ? [fileFailure]
        : [
            ...(fileFailure ? [fileFailure] : []),
            ...(effectiveChecks.length
              ? await runChecks(effectiveChecks, ctx.effectiveRoot, log)
              : []),
          ]
      if (runsWeb) {
        const result = checksResults.at(-1)
        const dir = resolveVerifyPath(attemptDir)
        if (result && dir) {
          const names = readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isFile() && validPreviewShotName(entry.name))
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
          result.verifyShots = names.map((name) => join(attemptDir, name))
          // Las capturas de escenarios y de botones no llegan al juez.
          screenshots = names
            .filter((name) => !isScenarioShot(name) && !isClickShot(name))
            .map((name) => join(dir, name))
          const outcomes = readScenarioOutcomes(dir, scenarios, log)
          if (outcomes) result.scenarios = outcomes
          const deadClicks = readDeadClicks(dir, log)
          if (deadClicks.length) result.deadClicks = deadClicks
        }
      }
      resolvedCriteria = resolveCriteria(ctx.task.acceptance_criteria, fileResolved, checksResults)
      const failedChecks = checksResults.filter(
        (r) =>
          r.verifierFailure ||
          r.exitCode !== (effectiveChecks.find((c) => c.cmd === r.cmd)?.expect_exit ?? 0) ||
          r.timedOut,
      )
      const browserUnavailable = (r: CheckResult) =>
        r.exitCode === BROWSER_UNAVAILABLE_EXIT && /verify-web\.ts/.test(r.cmd)
      const firstFail =
        failedChecks.find(
          (r) => !browserUnavailable(r) && classifyCheckFailure(r) === 'executor',
        ) ?? failedChecks[0]
      if (firstFail && browserUnavailable(firstFail)) {
        // El navegador es del sistema: no cuenta como intento, no vuelve al agente y no pasa por el juez.
        keepVerifyFirst()
        const reason =
          firstFail.stdout.trim() || firstFail.stderr.trim() || 'Navegador no disponible'
        const recovery = preserveAttempt(reason, true)
        const elapsedBrowser = Math.round(performance.now() - t0)
        const runId = insertRun({
          roles_json: rolesJson(),
          failure_kind: 'browser',
          integrity_json: integrityJson,
          id: approvalRunId,
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
          instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
          task_id: ctx.task.id,
          allowed_outputs: JSON.stringify(declaredOutputs),
          files_attempted: JSON.stringify(contractResult.filesAttempted),
          files_authorized: JSON.stringify(contractResult.filesAuthorized),
          files_blocked: JSON.stringify(contractResult.filesBlocked),
          snapshot_before: JSON.stringify(before),
          snapshot_after: JSON.stringify(after),
          qa_verdict: null,
          qa_reason: null,
          checks_json: JSON.stringify(checksResults),
          context_source: ctx.contextSource,
          context_tokens: ctx.contextTokens,
          context_warnings_json: ctx.contextWarnings.length
            ? JSON.stringify(ctx.contextWarnings)
            : null,
          cost_breakdown_json: breakdownJson,
          status: 'failed',
          input_tokens: llmResponse.inputTokens,
          cache_read_tokens: llmResponse.cacheReadTokens,
          cache_write_tokens: llmResponse.cacheWriteTokens,
          output_tokens: llmResponse.outputTokens,
          usd_cost: cost,
          usd_unknown: outcome?.usdUnknown,
          elapsed_ms: elapsedBrowser,
          result: withOutputWarning(recovery.retryReason),
        })
        runInserted = true
        return {
          ...failureStatus('paused', undefined, true),
          failureKind: 'browser',
          runId,
          ...recovery,
          filesWritten: [],
          filesBlocked: [],
          cost: {
            inputTokens: llmResponse.inputTokens,
            outputTokens: llmResponse.outputTokens,
            usd: cost,
            usdUnknown: outcome?.usdUnknown,
          },
          elapsedMs: elapsedBrowser,
          contextWarnings: ctx.contextWarnings,
        }
      }
      if (firstFail) {
        const classification = classifyCheckFailure(firstFail)
        const verifier = classification !== 'executor'
        const verifierReason = verifier
          ? harnessText('verifier-unavailable', {
              error: `${firstFail.cmd} — ${classification.verifier}`.replace(/\s+/g, ' ').trim(),
            })
          : undefined
        const failureText = (expectedExit: number) => {
          const own =
            firstFail.cmd === FILE_CRITERIA_CMD
              ? firstFail.stdout
              : formatCheckFailure(firstFail, expectedExit)
          const commandLines = resolvedCriteria
            .filter((r) => r.kind === 'command' && !r.pass)
            .map(describeFailure)
          return commandLines.length ? `${commandLines.join('\n')}\n${own}` : own
        }
        const expectedExit =
          effectiveChecks.find((check) => check.cmd === firstFail.cmd)?.expect_exit ?? 0
        const checksExhausted = !verifier && ctx.task.retry_count + 1 >= MAX_RETRIES
        const recovery = preserveAttempt(
          verifierReason ?? failureText(expectedExit),
          verifier || checksExhausted,
        )
        const saved =
          !worktree && t.saved_attempt ? harnessText('saved-note', { path: t.saved_attempt }) : ''
        const reason =
          verifierReason ??
          (saved ? `${saved.slice(2)}\n${failureText(expectedExit)}` : failureText(expectedExit))
        const failureKind = verifier ? 'verifier' : 'check'
        const elapsedCheck = Math.round(performance.now() - t0)
        const runId = insertRun({
          roles_json: rolesJson(),
          failure_kind: failureKind,
          integrity_json: integrityJson,
          id: approvalRunId,
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
          instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
          task_id: ctx.task.id,
          allowed_outputs: JSON.stringify(declaredOutputs),
          files_attempted: JSON.stringify(contractResult.filesAttempted),
          files_authorized: JSON.stringify(contractResult.filesAuthorized),
          files_blocked: JSON.stringify(contractResult.filesBlocked),
          snapshot_before: JSON.stringify(before),
          snapshot_after: JSON.stringify(after),
          qa_verdict: verifier ? null : 'fail',
          qa_reason: reason,
          qa_criteria_json: resolvedCriteria.length
            ? JSON.stringify(persistedCriteria(resolvedCriteria))
            : null,
          checks_json: JSON.stringify(checksResults),
          context_source: ctx.contextSource,
          context_tokens: ctx.contextTokens,
          context_warnings_json: ctx.contextWarnings.length
            ? JSON.stringify(ctx.contextWarnings)
            : null,
          cost_breakdown_json: breakdownJson,
          status: 'failed',
          input_tokens: llmResponse.inputTokens,
          cache_read_tokens: llmResponse.cacheReadTokens,
          cache_write_tokens: llmResponse.cacheWriteTokens,
          output_tokens: llmResponse.outputTokens,
          usd_cost: cost,
          usd_unknown: outcome?.usdUnknown,
          elapsed_ms: elapsedCheck,
          result: withOutputWarning(
            verifierReason ??
              `check fail — ${worktree ? 'preserved' : 'reverted'} ${contractResult.written.length} file(s)${saved}`,
          ),
        })
        runInserted = true
        if (verifier) {
          keepVerifyFirst()
          log.info(reason)
        } else if (!verifyFirst) log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
        return {
          ...failureStatus(
            verifier || checksExhausted ? 'paused' : 'retry',
            checksExhausted ? 'exhausted' : undefined,
            verifier,
          ),
          ...(verifier ? { failureKind } : { qaVerdict: 'fail' as const }),
          runId,
          qaReason: reason,
          ...recovery,
          retryReason: verifier || checksExhausted ? recovery.retryReason : reason,
          filesWritten: [],
          filesBlocked: [],
          cost: {
            inputTokens: llmResponse.inputTokens,
            outputTokens: llmResponse.outputTokens,
            usd: cost,
            usdUnknown: outcome?.usdUnknown,
          },
          elapsedMs: elapsedCheck,
          contextWarnings: ctx.contextWarnings,
        }
      }
    }

    const gateEvaluations = resolveGates(ctx.task.description, 'review', projectRoot)
    const userDoesNotCode = (opts.readProfile ?? readUserProfile)().codes === false
    const securitySkill = userDoesNotCode
      ? loadInstalledSkill('security-audit', projectRoot)
      : undefined
    const gateRecords = gateEvaluations
      .filter((g) => !userDoesNotCode || g.skill.id !== 'security-audit')
      .map((g) => ({
        id: g.skill.id,
        candidate: g.candidate,
        applied: g.applied,
        reason: g.reason,
      }))
    if (userDoesNotCode)
      gateRecords.push({
        id: 'security-audit',
        candidate: !!securitySkill,
        applied: !!securitySkill,
        reason: securitySkill ? 'perfil: el usuario no programa' : 'apagada o no instalada',
      })
    const gatesJson = gateRecords.length ? JSON.stringify(gateRecords) : null
    const appliedGateSkills = gateEvaluations
      .filter((g) => g.applied && (!userDoesNotCode || g.skill.id !== 'security-audit'))
      .map((g) => g.skill)
    if (securitySkill) appliedGateSkills.push(securitySkill)

    const forJudge = judgedCriteria(ctx.task.acceptance_criteria)
    // Set only while correcting what the reviewer sent back.
    const earlier = taskRuns(projectRoot, t.id, opts.projectId)
    const prior =
      t.review_round || accepted !== undefined || earlier[0]?.failure_kind === 'merge_conflict'
        ? lastJudged(earlier)
        : undefined
    const dismissed = verifyFirst ? accepted : undefined
    const said = outcome?.finalText?.trim() ?? ''
    const cannotFix =
      t.review_round && !verifyFirst && said.startsWith('CANNOT_FIX:')
        ? redactSensitive(said.slice('CANNOT_FIX:'.length).trim()).slice(0, 600) ||
          'no reason given'
        : undefined
    const carried =
      prior && dismissed === undefined && cannotFix === undefined
        ? carriedCriteria(forJudge, prior, after)
        : []
    const toJudge = forJudge.filter(
      (c) => !carried.some(({ text }) => text === (typeof c === 'string' ? c : c.text)),
    )
    // Sin capturas, un visual no lo puede ver nadie: queda `unverified` sin pagar al juez por él.
    const uncheckedVisuals = screenshots.length
      ? []
      : toJudge.flatMap((c) => (typeof c !== 'string' && c.kind === 'visual' ? [c.text] : []))
    const reviewGates = appliedGateSkills.filter((s) => s.id !== 'qa-structured').length > 0
    const onlyCarried = carried.length > 0 && toJudge.length === uncheckedVisuals.length
    const runsReviewer =
      dismissed === undefined &&
      cannotFix === undefined &&
      (onlyCarried
        ? !!prior?.globalFail ||
          ((reviewGates || !!ctx.task.user_request) && !sameHashes(prior?.after ?? {}, after))
        : userDoesNotCode || toJudge.length > uncheckedVisuals.length || reviewGates)
    const qaJudge = runsReviewer ? reviewerClient() : null
    let qa: Omit<Awaited<ReturnType<typeof runQA>>, 'model' | 'verdict'> & {
      model: string | null
      verdict: 'pass' | 'fail' | 'skipped'
    }
    const unreviewed = { inputTokens: 0, outputTokens: 0, model: null }
    if (dismissed !== undefined) {
      qa = {
        ...unreviewed,
        verdict: 'fail',
        returns: false,
        reason: `Objection dismissed by the orchestrator: ${redactSensitive(dismissed)}${prior ? ` (reviewer: ${prior.reason})` : ''}`,
        criteria: prior?.criteria,
      }
    } else if (cannotFix !== undefined) {
      qa = {
        ...unreviewed,
        verdict: 'fail',
        returns: true,
        reason: `The agent cannot fix it: ${cannotFix}`,
        criteria: prior?.criteria.map((criterion) =>
          criterion.pass || criterion.design
            ? criterion
            : {
                ...criterion,
                reason: `${criterion.reason ?? criterion.text} · Agent: ${cannotFix}`,
              },
        ),
      }
    } else if (!runsReviewer) {
      emitPhase(
        'reviewer',
        effectiveReviewer?.agent ?? routeAgent,
        effectiveReviewer?.model ?? ctx.model,
        true,
      )
      qa = {
        verdict: onlyCarried ? ('pass' as const) : ('skipped' as const),
        returns: false,
        reason: onlyCarried
          ? `Sin revisión LLM: ${carried.length} criterio(s) ya aprobados y sin cambios`
          : (checksResults.length
              ? `Sin revisión LLM (${resolvedCriteria.length ? `${resolvedCriteria.length} criterio(s) comprobados por código` : 'la tarea no declara criterios'}). Checks: ${checksResults.length} en verde: ${checksResults.map((check) => check.cmd).join(', ')}`
              : 'Sin revisión LLM y sin checks: nada verificó esta tarea') +
            (uncheckedVisuals.length ? ` (${uncheckedVisuals.length} unverified)` : ''),
        ...(uncheckedVisuals.length ? { criteria: uncheckedVisuals.map(uncheckedVisual) } : {}),
        inputTokens: 0,
        outputTokens: 0,
        model: null,
      }
    } else if (!qaJudge) {
      throw new Error('qa judge missing while review runs')
    } else {
      if (route?.agent === qaJudge.agent && ctx.model === qaJudge.model)
        log.info('qa judge equals executor model — correlated errors risk')
      emitPhase('reviewer', qaJudge.agent, qaJudge.model)
      let unreadable = false
      try {
        const qaWritten = [
          ...contractResult.written,
          ...[...preservedOutputs]
            .filter((path) => !contractResult.written.some((file) => file.path === path))
            .flatMap((path) => {
              try {
                const full = resolveProjectPath(ctx.effectiveRoot, path, 'read')
                if (!existsSync(full)) return []
                const bytes = readFileSync(full)
                // A NUL byte marks a binary (image); other bytes stay text so literal evidence still matches.
                return [
                  bytes.includes(0)
                    ? { path, content: '', binary: true }
                    : { path, content: bytes.toString('utf-8') },
                ]
              } catch {
                return []
              }
            }),
        ]
        const judge = (formatError?: string) =>
          runQA({
            ...(formatError ? { formatError } : {}),
            user_request: ctx.task.user_request,
            description: [
              ctx.task.description,
              ...(ctx.roadmapMissingChecks?.length
                ? [harnessText('roadmap-missing', { checks: ctx.roadmapMissingChecks.join(', ') })]
                : []),
            ].join('\n\n'),
            output: ctx.task.output,
            untouchedDeclared: effective.untouchedDeclared,
            deletedPaths,
            written: qaWritten,
            imagePreviews: writeImagePreviews(qaWritten, ctx.effectiveRoot, outDir),
            model: qaJudge.model,
            acceptance_criteria: toJudge,
            screenshots,
            judgeAgent: qaJudge.agent,
            checksResults,
            executorReport: outcome?.finalText ?? undefined,
            provider: qaJudge.provider,
            gateSkills: appliedGateSkills,
            ...(qaChangedPaths ? { changedPaths: qaChangedPaths } : {}),
          })
        qa = await retryIfCliMissing(async () => {
          const first = await judge()
          if (first.invalidResponse === undefined) return first
          // Se repite solo el juez: el agente y sus intentos no se tocan.
          const second = await judge(first.invalidResponse)
          unreadable = second.invalidResponse !== undefined
          const price = (call: typeof first) =>
            call.usd !== undefined
              ? call.usd
              : knownCost(call.model ?? qaJudge.model, call.inputTokens, call.outputTokens)
          const paid = [price(first), price(second)] as const
          return {
            ...second,
            inputTokens: first.inputTokens + second.inputTokens,
            outputTokens: first.outputTokens + second.outputTokens,
            usd: paid[0] === null || paid[1] === null ? null : paid[0] + paid[1],
          }
        })
      } catch (e: unknown) {
        const error = e instanceof Error ? e.message : String(e)
        qa = {
          verdict: 'fail',
          returns: true,
          reason: error,
          invalidResponse: error,
          model: qaJudge.model,
          inputTokens: 0,
          outputTokens: 0,
          usd: 0,
        }
      }
      // Los checks internos (sintaxis, asserts, web) no prueban lo que pidió la tarea.
      const greenCheck = effectiveChecks.some(
        (check) =>
          !check.trusted &&
          // Que compile no prueba lo pedido, salvo que la tarea lo declare como su check.
          (declaredChecks.includes(check) || !/\btsc\b.*--noEmit/.test(check.cmd)) &&
          checksResults.some(
            (result) =>
              result.cmd === check.cmd &&
              result.exitCode === (check.expect_exit ?? 0) &&
              !result.timedOut &&
              !result.verifierFailure,
          ),
      )
      if (unreadable && qa.invalidResponse !== undefined && greenCheck)
        qa = {
          ...qa,
          verdict: 'skipped',
          returns: false,
          reason: harnessText('qa-unreadable'),
          invalidResponse: undefined,
          criteria: undefined,
        }
    }

    if (carried.length && qa.invalidResponse === undefined)
      qa.criteria = mergeCarried(forJudge, carried, qa.criteria ?? [])
    const failedBefore = new Map(
      (prior?.criteria ?? []).flatMap((c) => (c.pass ? [] : [[c.text, c] as const])),
    )
    // Still failing what was serious stays serious even if this review forgot to say so.
    qa.criteria = qa.criteria?.map((criterion) => {
      if (criterion.pass || criterion.serious || !failedBefore.get(criterion.text)?.serious)
        return criterion
      const { design: _design, ...rest } = criterion
      qa.returns = true
      return { ...rest, serious: true }
    })

    const qaModel = qa.model ?? qaJudge?.model ?? ''
    const qaKnownCost =
      qa.usd !== undefined ? qa.usd : knownCost(qaModel, qa.inputTokens, qa.outputTokens)
    const qaCost = qaKnownCost ?? 0
    const finalBreakdownJson = runsReviewer
      ? costBreakdownToJson([
          ...(outcome?.costByIteration ?? []),
          {
            label: 'reviewer',
            model: qaModel,
            inputTokens: qa.inputTokens,
            outputTokens: qa.outputTokens,
            costUsd: qaCost,
            ...(qaKnownCost === null ? { source: 'unknown' as const } : {}),
          },
        ])
      : breakdownJson
    const totalCost = cost + qaCost
    const totalElapsed = Math.round(performance.now() - t0)
    const totalTokens = {
      inputTokens: llmResponse.inputTokens + qa.inputTokens,
      outputTokens: llmResponse.outputTokens + qa.outputTokens,
    }

    if (qa.invalidResponse !== undefined) {
      keepVerifyFirst()
      const reason = harnessText('qa-unavailable', { error: qa.invalidResponse })
      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: 'unexpected',
        integrity_json: integrityJson,
        id: approvalRunId,
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        task_id: ctx.task.id,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: null,
        qa_reason: reason,
        qa_model: qaJudge?.model ?? null,
        checks_json: JSON.stringify(checksResults),
        file_diffs: JSON.stringify(computeFileDiffs(beforeContent, contractResult.written, after)),
        cost_breakdown_json: finalBreakdownJson,
        status: 'failed',
        input_tokens: totalTokens.inputTokens,
        output_tokens: totalTokens.outputTokens,
        usd_cost: totalCost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: Math.round(performance.now() - t0),
        result: withOutputWarning(reason),
      })
      runInserted = true
      log.info(reason)
      return {
        ...failureStatus('paused', undefined, true),
        runId,
        ...preserveAttempt(reason, true),
        filesWritten: contractResult.written.map(({ path }) => path),
        filesBlocked: [],
        cost: { ...totalTokens, usd: totalCost, usdUnknown: outcome?.usdUnknown },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: ctx.contextWarnings,
      }
    }

    const allCriteriaJson = () => {
      const all = [...persistedCriteria(resolvedCriteria), ...(qa.criteria ?? [])]
      return all.length ? JSON.stringify(all) : null
    }

    // An objective objection goes to the executor once, then it is a note. A serious one never ends as a note.
    const objects = qa.verdict === 'fail' && qa.returns
    const serious = (qa.criteria ?? []).filter((criterion) => !criterion.pass && criterion.serious)
    const seriousIsNew = serious.length > 0 && serious.every(({ text }) => !failedBefore.has(text))
    const toExecutor =
      objects &&
      cannotFix === undefined &&
      (!t.review_round || seriousIsNew) &&
      ctx.task.retry_count + 1 < MAX_RETRIES
    const toBrain = objects && !toExecutor && serious.length > 0
    if (toExecutor || toBrain) {
      const notPassed = (qa.criteria ?? []).filter((criterion) => !criterion.pass)
      const failed = notPassed
        .filter((criterion) => !criterion.design)
        .map(
          (criterion: QACriterionResult) =>
            `\n- ${criterion.text}${criterion.reason ? `: ${criterion.reason}` : ''}${criterion.done_when ? ` (done when: ${criterion.done_when})` : ''}`,
        )
      // The overall sentence may talk about design, which is not the agent's to fix.
      const summary = notPassed.some((criterion) => criterion.design)
        ? 'only the points below'
        : qa.reason
      const round = toExecutor ? 1 : 2
      t.review_round = round
      if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, t.id, { review_round: round })
      const recovery = preserveAttempt(
        `${harnessText('qa-opinion', { model: String(qa.model ?? 'agent'), reason: summary })}${failed.join('')}`,
        toBrain,
      )
      const saved =
        !worktree && t.saved_attempt ? harnessText('saved-note', { path: t.saved_attempt }) : ''
      const retryCount = ctx.task.retry_count + 1
      const rejectedDiffs = computeFileDiffs(beforeContent, contractResult.written, after)

      const runId = insertRun({
        roles_json: rolesJson(),
        failure_kind: 'qa',
        integrity_json: integrityJson,
        id: approvalRunId,
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: 'fail',
        qa_reason: qa.reason,
        qa_model: qa.model,
        qa_criteria_json: allCriteriaJson(),
        skill_gates_json: gatesJson,
        checks_json: checksResults.length ? JSON.stringify(checksResults) : null,
        file_diffs: rejectedDiffs.length ? JSON.stringify(rejectedDiffs) : null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: finalBreakdownJson,
        status: 'failed',
        input_tokens: verifyFirst ? 0 : totalTokens.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: verifyFirst ? 0 : totalTokens.outputTokens,
        usd_cost: totalCost,
        usd_unknown: outcome?.usdUnknown,
        elapsed_ms: totalElapsed,
        result: withOutputWarning(
          `QA fail - ${worktree ? 'preserved' : 'reverted'} ${contractResult.written.length} file(s)${saved}`,
        ),
      })
      if (ctx.instinctIds?.length) recordInstinctOutcome(ctx.instinctIds, 'fail')
      runInserted = true

      if (!verifyFirst) log.qaFail(qa.reason, retryCount, MAX_RETRIES)
      return {
        ...(toBrain
          ? { status: 'paused' as const, toBrain: { cannotFix } }
          : failureStatus('retry')),
        runId,
        qaVerdict: 'fail',
        qaReason: qa.reason,
        ...recovery,
        filesWritten: [],
        filesBlocked: [],
        cost: {
          inputTokens: totalTokens.inputTokens,
          outputTokens: totalTokens.outputTokens,
          usd: totalCost,
          usdUnknown: outcome?.usdUnknown,
        },
        elapsedMs: totalElapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    // -- success: merge worktree back (if applicable) --------------------------
    let commitSha: string | null = null
    let commitBaseSha: string | null = null
    let integratedHistory: ReturnType<typeof readIntegratedHistory> | undefined
    let integrationFailure:
      | { kind: 'check' | 'verifier' | 'integration_blocked' | 'base_moved'; reason: string }
      | undefined
    if (worktree) {
      const mergedBranch = worktree.branch
      judged = {
        qa_verdict: qa.verdict,
        qa_reason: qa.reason,
        qa_model: qa.model,
        qa_criteria_json: allCriteriaJson(),
        snapshot_after: JSON.stringify(after),
      }
      const integration = await integrateApprovedWorktree(
        worktree,
        ctx.task,
        effectiveChecks.filter((check) => !webChecks.includes(check)),
        log,
      )
      checksResults.push(...integration.results)
      if (integration.kind === 'merged') {
        commitSha = integration.commitSha
        commitBaseSha = commitSha ? (worktree.mergedBaseSha ?? null) : null
        worktree = null
        if (commitSha && commitBaseSha && integration.results.length) {
          integratedHistory = readIntegratedHistory(
            projectRoot,
            ctx.task.output,
            commitBaseSha,
            commitSha,
          )
        }
        log.info(`sandbox: merged ${mergedBranch} into ${sandboxBranch ?? ''}`)
      } else {
        integrationFailure = integration
      }
    }

    const integrationBlocked =
      integrationFailure !== undefined && integrationFailure.kind !== 'check'
    const checksExhausted =
      integrationFailure?.kind === 'check' && ctx.task.retry_count + 1 >= MAX_RETRIES
    const recovery = integrationFailure
      ? preserveAttempt(
          integrationFailure.reason,
          integrationBlocked || checksExhausted,
          integrationBlocked,
        )
      : undefined
    const verdict = integrationFailure?.kind === 'check' ? 'fail' : qa.verdict
    const integrationElapsed = integrationFailure
      ? Math.round(performance.now() - t0)
      : totalElapsed
    const fileDiffs = integrationFailure
      ? []
      : (integratedHistory?.fileDiffs ??
        computeFileDiffs(beforeContent, contractResult.written, after))

    const runId = insertRun({
      failure_kind: integrationFailure?.kind,
      roles_json: rolesJson(),
      id: approvalRunId,
      project_id: runProjectId,
      cli_session_id: outcome?.cliSessionId ?? null,
      executor_reply: outcome?.finalText ?? null,
      prompt: ctx.task.description,
      task_class: ctx.taskClass,
      model: ctx.model,
      provider: ctx.provider.name,
      skill_id: ctx.task.skill ?? null,
      phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
      instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
      task_id: ctx.task.id,
      allowed_outputs: JSON.stringify(declaredOutputs),
      files_attempted: JSON.stringify(contractResult.filesAttempted),
      files_authorized: JSON.stringify(contractResult.filesAuthorized),
      files_blocked: JSON.stringify(contractResult.filesBlocked),
      snapshot_before: JSON.stringify(before),
      snapshot_after: JSON.stringify(integratedHistory?.after ?? after),
      qa_verdict: verdict,
      qa_reason: integrationFailure?.reason ?? qa.reason,
      qa_model: qa.model,
      qa_criteria_json: allCriteriaJson(),
      skill_gates_json: gatesJson,
      checks_json: checksResults.length ? JSON.stringify(checksResults) : null,
      context_source: ctx.contextSource,
      context_tokens: ctx.contextTokens,
      context_warnings_json: ctx.contextWarnings.length
        ? JSON.stringify(ctx.contextWarnings)
        : null,
      cost_breakdown_json: finalBreakdownJson,
      file_diffs: fileDiffs.length ? JSON.stringify(fileDiffs) : null,
      commit_sha: commitSha,
      commit_base_sha: commitBaseSha,
      status: integrationBlocked ? 'blocked' : integrationFailure ? 'failed' : 'done',
      integrity_json: integrityJson,
      input_tokens: verifyFirst ? 0 : totalTokens.inputTokens,
      cache_read_tokens: llmResponse.cacheReadTokens,
      cache_write_tokens: llmResponse.cacheWriteTokens,
      output_tokens: verifyFirst ? 0 : totalTokens.outputTokens,
      usd_cost: totalCost,
      usd_unknown: outcome?.usdUnknown,
      elapsed_ms: integrationElapsed,
      result: withOutputWarning(
        integrationFailure?.reason ?? `${contractResult.written.length} file(s) written`,
      ),
    })
    if (!integrationFailure && qa.verdict === 'pass' && ctx.instinctIds?.length) {
      recordInstinctOutcome(ctx.instinctIds, 'pass')
    }
    runInserted = true

    if (integrationFailure) {
      const { kind, reason } = integrationFailure
      if (integrationBlocked) log.info(reason)
      else if (!verifyFirst) log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
      return {
        ...failureStatus(
          integrationBlocked || checksExhausted ? 'paused' : 'retry',
          checksExhausted ? 'exhausted' : undefined,
          integrationBlocked,
        ),
        ...recovery,
        runId,
        failureKind: kind,
        qaVerdict: verdict,
        qaReason: reason,
        retryReason: reason,
        filesWritten: [],
        filesBlocked: [],
        cost: {
          inputTokens: totalTokens.inputTokens,
          outputTokens: totalTokens.outputTokens,
          usd: totalCost,
          usdUnknown: outcome?.usdUnknown,
        },
        elapsedMs: integrationElapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    if (qa.verdict === 'pass') log.qaPass(qa.reason)
    else log.info(`${qa.verdict === 'fail' ? 'QA:notes' : 'QA:skipped'}  ${qa.reason}`)
    log.done()
    if (t.review_round) {
      t.review_round = undefined
      if (tasksExist(projectRoot)) updateTaskStatus(projectRoot, t.id, { review_round: undefined })
    }

    return {
      status: 'done',
      runId,
      qaVerdict: qa.verdict,
      qaReason: qa.reason,
      filesWritten: contractResult.written.map((f) => f.path),
      filesBlocked: contractResult.filesBlocked,
      cost: {
        inputTokens: totalTokens.inputTokens,
        outputTokens: totalTokens.outputTokens,
        usd: totalCost,
        usdUnknown: outcome?.usdUnknown,
      },
      elapsedMs: totalElapsed,
      contextWarnings: ctx.contextWarnings,
    }
  } catch (e: any) {
    const elapsed = Math.round(performance.now() - t0)
    const unknownCost = outcome?.usdUnknown
    const inputTokens = unknownCost ? (outcome?.inputTokens ?? 0) : 0
    const outputTokens = unknownCost ? (outcome?.outputTokens ?? 0) : 0
    const mergeConflict = e instanceof MergeConflictError
    const missingForkPoint = e instanceof MissingForkPointError
    const reason = missingForkPoint
      ? `Fallo del arnés: ${e.message}`
      : mergeConflict
        ? e.message
        : harnessText('unexpected', { message: e.message })
    let preserved: { resume?: Task['resume']; saved_attempt?: string; retryReason: string }
    try {
      if (missingForkPoint) {
        keepVerifyFirst()
        preserved = { resume: t.resume, saved_attempt: t.saved_attempt, retryReason: reason }
      } else preserved = preserveAttempt(reason, false, mergeConflict)
    } catch (saveError) {
      preserved = {
        resume: t.resume,
        saved_attempt: t.saved_attempt,
        retryReason: harnessText('not-saved', { reason, error: String(saveError) }).replace(
          /\s+/g,
          ' ',
        ),
      }
    }
    log.error(mergeConflict ? reason : `unexpected error: ${e.message}`)
    let runId = ''
    // Ya existe una fila de esta corrida; evitar duplicarla si algo posterior falló.
    if (!runInserted) {
      try {
        runId = insertRun({
          roles_json: rolesJson(),
          failure_kind: mergeConflict ? 'merge_conflict' : 'unexpected',
          integrity_json: integrityJson,
          cli_session_id: outcome?.cliSessionId ?? null,
          instinct_ids_json: JSON.stringify(failureCtx?.instinctIds ?? []),
          ...(approvalRunStarted ? { id: approvalRunId } : {}),
          project_id: runProjectId,
          prompt: t.description,
          task_class: failureCtx?.taskClass || t.task_class || classifyTask(t.description),
          model: failureCtx?.model || modelOverride || 'unknown',
          provider: failureCtx?.provider?.name || 'unknown',
          skill_id: t.skill ?? null,
          task_id: t.id,
          allowed_outputs: JSON.stringify(t.output ?? []),
          files_attempted: null,
          files_authorized: null,
          files_blocked: null,
          snapshot_before: null,
          snapshot_after: null,
          qa_verdict: null,
          qa_reason: null,
          ...(mergeConflict ? judged : {}),
          context_source: failureCtx?.contextSource ?? null,
          context_tokens: failureCtx?.contextTokens ?? null,
          context_warnings_json: null,
          status: 'failed',
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          usd_cost: 0,
          usd_unknown: unknownCost,
          elapsed_ms: elapsed,
          result: withOutputWarning(reason),
        })
        runInserted = true
      } catch (insertError) {
        const message = insertError instanceof Error ? insertError.message : String(insertError)
        log.error(`failed to persist unexpected run: ${message}`)
      }
    }
    // Accepting never turns into another attempt, not even to resolve a clash.
    const returnsClash = mergeConflict && !acceptingWork
    let clashStops = false
    if (returnsClash) {
      const runs = runId
        ? runsSince(taskRuns(projectRoot, t.id, opts.projectId), t.repetition?.after_run)
        : []
      const other = runs.findIndex((run) => run.failure_kind !== 'merge_conflict')
      const inARow = other < 0 ? runs.length : other
      // Without a stored run there is no count, and an uncounted retry could loop.
      clashStops = inARow % CONFLICT_STOP === 0
      if (clashStops)
        preserved.retryReason = `Paused: ${CONFLICT_STOP} branch clashes in a row · ${preserved.retryReason.replace(/\s+/g, ' ')}`
    }
    return {
      ...(!returnsClash
        ? failureStatus(missingForkPoint ? 'paused' : 'failed', undefined, missingForkPoint)
        : clashStops
          ? { status: 'paused' as const }
          : { status: 'retry' as const, uncharged: true as const }),
      runId,
      ...preserved,
      filesWritten: [],
      filesBlocked: [],
      cost: { inputTokens, outputTokens, usd: 0, usdUnknown: unknownCost },
      elapsedMs: elapsed,
      contextWarnings: [],
    }
  } finally {
    if (approvalRunStarted) finishApprovalRun(approvalRunId)
    // cleanup worktree if still alive (not merged, not discarded)
    if (worktree && !keepWorktree && !retained) {
      try {
        mergeWorktreeBack(worktree, 'discard')
      } catch {}
    }
  }
}

/** Sin `escapeId` lo escribió el Revisor. */
type ScenarioOrigin = { escapeId?: string }

/** Escribe los escenarios de la tarea y del proyecto para `verify-web`; devuelve su origen en el mismo orden. */
function writeScenarioInput(
  projectId: string | null,
  written: Scenario[],
  outDir: string,
  log: RunLogger,
): ScenarioOrigin[] {
  try {
    const all: Array<ScenarioOrigin & { scenario: Scenario }> = [
      ...(projectId ? escapeScenarios(projectId) : []),
      ...written.map((scenario) => ({ scenario })),
    ]
    if (!all.length) return []
    mkdirSync(outDir, { recursive: true })
    writeFileSync(
      join(outDir, 'scenarios.input.json'),
      JSON.stringify(all.map(({ scenario }) => scenario)),
    )
    return all.map(({ escapeId }) => ({ escapeId }))
  } catch (error) {
    log.info(`Scenarios not written: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}

function readDeadClicks(dir: string, log: RunLogger): DeadClick[] {
  const file = join(dir, 'clicks.json')
  if (!existsSync(file)) return []
  try {
    const parsed = parseJson(
      z.object({ dead: z.array(deadClickSchema) }),
      readFileSync(file, 'utf8'),
    )
    return parsed.ok ? parsed.data.dead : []
  } catch (error) {
    log.info(`Clicks not read: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}

function readScenarioOutcomes(
  dir: string,
  origins: ScenarioOrigin[],
  log: RunLogger,
): ScenarioOutcome[] | undefined {
  if (!origins.length) return undefined
  try {
    const parsed = parseJson(
      z.array(scenarioOutcomeSchema.omit({ escapeId: true })),
      readFileSync(join(dir, 'scenarios.json'), 'utf8'),
    )
    if (!parsed.ok || !parsed.data.length) return undefined
    return parsed.data.flatMap(({ shot, ...result }, index) => {
      const origin = origins[index]
      return origin ? [{ ...result, ...origin, ...(shot ? { shot: basename(shot) } : {}) }] : []
    })
  } catch (error) {
    log.info(`Scenarios not read: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
