import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { diagnoseTask } from '../../agents/diagnose.ts'
import { badRequest, parseJson, readBody, z } from '../../boundary/index.ts'
import {
  loadOrcheConfig,
  primeCliHealth,
  RoleUnassignedError,
  resolveRole,
} from '../../config/load.ts'
import type { AgentChoice } from '../../config/schema.ts'
import { getChatSession } from '../../db/chat-sessions.ts'
import { getProject } from '../../db/projects.ts'
import { getRunSteps } from '../../db/run-steps.ts'
import { getRun, latestTaskRun, markRunApplied, taskSpend } from '../../db/runs.ts'
import { db } from '../../db/sqlite.ts'
import {
  getTaskLaunch,
  insertTaskLaunch,
  latestTaskLaunch,
  settleTaskLaunch,
  taskLaunchSettled,
} from '../../db/task-launches.ts'
import { getTaskRunWatch, upsertTaskRunWatch } from '../../db/task-run-watch.ts'
import { autoRoute, describeTaskExecutor, formatRoute } from '../../router/auto-route.ts'
import { resolveProjectAgentRule, taskFieldsFromRule } from '../../router/engine-cascade.ts'
import { activeApprovalRun, pendingApprovals } from '../../run/approvals.ts'
import { deleteTaskAttempts } from '../../run/attempts.ts'
import { commitPaths } from '../../run/commit-tasks-yaml.ts'
import { resolveEffectiveOutputs } from '../../run/effective-outputs.ts'
import { cliChatAdapterFor } from '../../run/executors/chat-adapters.ts'
import { detectInstalledClis } from '../../run/executors/cli-registry.ts'
import {
  capableEngine,
  cliForTaskEngine,
  missingTaskCapabilitiesMessage,
  TASK_CAPABILITIES,
  type TaskCapability,
  taskEngineForCli,
  validTaskEngineIds,
} from '../../run/executors/task-engines.ts'
import {
  isHostToolingArtifact,
  listWorktreeChanges,
  worktreeForkPoint,
} from '../../run/executors/worktree-diff.ts'
import { integrateApprovedWorktree, integrationChecksFor } from '../../run/harness.ts'
import { RunLogger } from '../../run/logger.ts'
import { resolveProjectPath } from '../../run/path-policy.ts'
import { killTree, treeSpawnOptions } from '../../run/process-tree.ts'
import { unprovableCriterion } from '../../run/proof-kinds.ts'
import { MAX_RETRIES } from '../../run/qa.ts'
import { isVerdict, rejectionPoints } from '../../run/repetition.ts'
import { taskRuns } from '../../run/repetition-state.ts'
import { git, IntegrationBlockedError, mergeWorktreeBack, openWorktree } from '../../run/sandbox.ts'
import { DIRTY_TREE_REASON_PREFIX, listDirtyFiles } from '../../run/sandbox-policy.ts'
import { redactSensitive } from '../../security/secrets.ts'
import { isKnownSkillId } from '../../skills/catalog.ts'
import { ensureTasksYaml, scaffoldTasksYaml } from '../../tasks/init.ts'
import { loadTasks, mutateTasks, tasksPath } from '../../tasks/loader.ts'
import {
  type Criterion,
  criterionText,
  isTaskClass,
  parseCriterion,
  type Task,
} from '../../tasks/schema.ts'
import { removeTaskRequestImages, storeTaskRequestImages } from '../../tasks/user-request-images.ts'
import { firstCliModelSync } from '../chat-cli-models.ts'
import { errorResponse, jsonResponse, validateTaskId } from '../http.ts'
import { ollamaUrl } from '../llm/ollama-url.ts'
import { readEnv } from '../settings-store.ts'
import type { DiagnoseRow, TaskRow } from '../types.ts'
import { reportTaskOutcome, stoppingLaunches } from './task-report.ts'
import { psRunnerProbe, settleExitedTaskRun } from './task-run-reconcile.ts'

async function handleApiTasksStop(url: URL, root: string): Promise<Response> {
  const id = validateTaskId(decodeURIComponent(url.pathname.split('/')[3] ?? ''))
  if (!id) return errorResponse('Missing or invalid task id', 400)
  const watch = getTaskRunWatch(root, id)
  const launch = watch?.launch_id ? getTaskLaunch(watch.launch_id) : null
  if (!watch || launch?.settled_at || (watch.launch_id && stoppingLaunches.has(watch.launch_id)))
    return errorResponse('No active task launch', 409)
  if (!psRunnerProbe(watch.pid, id)) return errorResponse('Task runner already stopped', 409)

  // Agent CLIs create their own groups; capture descendants before the runner can orphan them.
  const pids = new Set([watch.pid])
  if (process.platform !== 'win32') {
    const snapshot = Bun.spawnSync(['ps', '-axo', 'pid=,ppid='], { timeout: 5000 })
    if (snapshot.exitCode !== 0) return errorResponse('Could not inspect task processes', 409)
    const rows = snapshot.stdout
      .toString()
      .trim()
      .split('\n')
      .map((line) => line.trim().split(/\s+/).map(Number))
    let count = 0
    while (count !== pids.size) {
      count = pids.size
      for (const [pid, parent] of rows) if (pid && parent && pids.has(parent)) pids.add(pid)
    }
  }
  const signalTree = (signal: NodeJS.Signals) => {
    for (const pid of pids) {
      try {
        killTree({ pid, kill: (sig) => process.kill(pid, sig) }, signal)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
  }
  if (watch.launch_id) stoppingLaunches.add(watch.launch_id)
  try {
    signalTree('SIGTERM')
    await Bun.sleep(2000)
    signalTree('SIGKILL')
    while (psRunnerProbe(watch.pid, id)) await Bun.sleep(25)
    const status = mutateTasks(root, (file) => {
      const task = file.tasks.find((item) => item.id === id)
      if (!task) throw new Error(`Task "${id}" not found in tasks.yaml`)
      if (task.status !== 'done') {
        Object.assign(task, { status: 'paused', retry_reason: 'stopped by you' })
      }
      return task.status
    })
    settleExitedTaskRun(watch)
    return jsonResponse({ ok: true, id, status })
  } finally {
    if (watch.launch_id) stoppingLaunches.delete(watch.launch_id)
  }
}

function sessionModeForCli(id: string): 'chat' | 'terminal' | null {
  const adapter = cliChatAdapterFor(id)
  if (!adapter) return null
  return adapter.terminal ? 'terminal' : 'chat'
}

async function handleApiSystemExecutorModes(root = process.cwd()): Promise<Response> {
  let localDetected = false
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 800)
    const res = await fetch(`${ollamaUrl()}/api/tags`, { signal: controller.signal })
    clearTimeout(timer)
    localDetected = res.ok
  } catch {}

  // CC.D1 (2026-08-17) — `executor_mode`/valores `cli-*` renombrados a `agent`.
  // TCLI.2 — un modo por CLI de KNOWN_CLIS; `taskEngine` dice si tiene ejecutor de tareas.
  const modes: {
    id: AgentChoice
    label: string
    detected: boolean
    path: string | null
    supportsWebTools?: boolean
    taskEngine: boolean
    generic?: boolean
    /** Modo de sesión de chat: `null` = el CLI no tiene adaptador de chat ni terminal. */
    session: 'chat' | 'terminal' | null
  }[] = [
    {
      id: 'local',
      label: 'Local (Ollama)',
      detected: localDetected,
      path: null,
      taskEngine: true,
      session: 'chat',
    },
    ...detectInstalledClis().map((cli) => ({
      id: cli.id,
      label: cli.label,
      generic: cli.generic,
      detected: cli.installed,
      path: cli.path,
      supportsWebTools: cli.supportsWebTools,
      taskEngine: taskEngineForCli(cli.id) !== undefined,
      session: sessionModeForCli(cli.id),
    })),
    {
      id: 'api',
      label: 'OpenRouter API',
      detected: !!(readEnv().OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY),
      path: null,
      taskEngine: true,
      session: 'chat',
    },
  ]

  return jsonResponse({ modes, selected: loadOrcheConfig(root).agent ?? null })
}

/** Agente y modelo resueltos desde la config (no del campo `executor` guardado); `null` sin ruta. */
function assignedExecutor(
  t: Parameters<typeof describeTaskExecutor>[0],
  cfg: Parameters<typeof describeTaskExecutor>[1],
): { assignedAgent: string | null; assignedModel: string | null } {
  const resolved = describeTaskExecutor(t, cfg)
  return { assignedAgent: resolved?.agent ?? null, assignedModel: resolved?.model ?? null }
}

const FailedCriteria = z.array(
  z.object({ pass: z.boolean().optional(), design: z.boolean().optional() }),
)

/** Every objection of the run is a design matter. */
function designNotesOnly(runId: string | null | undefined): boolean {
  const stored = parseJson(FailedCriteria, (runId && getRun(runId)?.qa_criteria_json) || '[]')
  const failed = stored.ok ? stored.data.filter(({ pass }) => pass === false) : []
  return failed.length > 0 && failed.every(({ design }) => design)
}

/** `created_at` del run enlazado a la tarea; `null` sin `run_id` o sin fila en `runs`. */
function lastRunAt(runId: string | null | undefined): string | null {
  if (!runId) return null
  const row = db
    .query<{ created_at: string }, [string]>('SELECT created_at FROM runs WHERE id = ?')
    .get(runId)
  return row?.created_at ?? null
}

function phaseSkillsForRun(runId: string | null | undefined): string[] {
  if (!runId) return []
  const row = db
    .query<{ phase_skills_json: string | null }, [string]>(
      'SELECT phase_skills_json FROM runs WHERE id = ?',
    )
    .get(runId)
  try {
    const evaluations: unknown = JSON.parse(row?.phase_skills_json ?? '[]')
    if (!Array.isArray(evaluations)) return []
    return evaluations
      .filter((entry) => entry?.applied === true && typeof entry.id === 'string')
      .map((entry) => entry.id)
  } catch {
    return []
  }
}

/** Fila de /api/tasks; la comparten `loadTaskRows` y `handleApiTasks`. */
function buildTaskRow(
  t: ReturnType<typeof loadTasks>['tasks'][number],
  cfg: Parameters<typeof describeTaskExecutor>[1],
  projectId: string | null,
  root: string,
): TaskRow {
  const launch = latestTaskLaunch(root, t.id)
  const approvalRunId = t.status === 'running' ? activeApprovalRun(t.id, projectId) : null
  return {
    id: t.id,
    launch: launch
      ? { id: launch.id, startedAt: launch.started_at, settled: taskLaunchSettled(launch) }
      : null,
    title: t.title ?? null,
    description: t.description,
    status: t.status,
    retryReason: t.retry_reason ?? null,
    spend: taskSpend(t.id, projectId),
    resume: t.resume,
    skill: t.skill ?? null,
    ...assignedExecutor(t, cfg),
    retryCount: t.retry_count,
    qaVerdict: t.qa_verdict ?? null,
    designNotesOnly: t.qa_verdict === 'fail' && designNotesOnly(t.run_id),
    failureKind: (t.run_id ? getRun(t.run_id)?.failure_kind : null) ?? null,
    runId: approvalRunId ?? t.run_id ?? null,
    pendingApprovals: approvalRunId ? pendingApprovals(approvalRunId).length : 0,
    sessionId: t.status === 'running' ? (getTaskRunWatch(root, t.id)?.session_id ?? null) : null,
    lastRunAt: lastRunAt(t.run_id),
    phaseSkills: phaseSkillsForRun(t.run_id),
    engine: t.engine ?? null,
    output: t.output,
    dependsOn: t.depends_on,
    acceptanceCriteria: (t.acceptance_criteria ?? []).map(criterionText),
    executorModel: t.executor_model ?? null,
  }
}

/** Shared by /api/tasks and /api/run/graph/status — both need the live tasks.yaml view. */
function loadTaskRows(root: string): TaskRow[] {
  if (!existsSync(tasksPath(root))) return []
  try {
    const file = loadTasks(root)
    const cfg = loadOrcheConfig(root)
    return file.tasks.map((t) => buildTaskRow(t, cfg, getProject(root)?.id ?? null, root))
  } catch {
    return []
  }
}

/**
 * v0.12 / Bloque D.1.a — GET /api/tasks ahora devuelve un wrapper
 * `{ exists, tasks, error? }` en vez de un array pelado, para que el frontend
 * pueda distinguir 3 estados que antes colapsaban a "lista vacía":
 *   - `exists:false` → el archivo no existe (D.1.a — antes era indistinguible)
 *   - `exists:true, tasks:[]` → archivo existe pero está vacío
 *   - `exists:true, tasks:[...], error?` → archivo existe pero está malformado
 *     (el `error` viene del loader; las `tasks` se devuelven como [] en ese caso)
 * Es un breaking change para los 2 consumidores internos (app.js:343 y
 * tasks.html:52) — ambos se actualizan en este mismo bloque.
 *
 * NOTA: usamos `loadTasks()` directamente en vez de `loadTaskRows()` (que
 * traga el error internamente) — necesitamos exponer el error de parseo al
 * frontend para que pueda mostrar el mensaje real en vez de un "no hay
 * tareas" engañoso. `loadTaskRows()` se sigue usando en otros sitios (graph
 * runner) que sí quieren tragarse el error.
 */
function handleApiTasks(root: string): Response {
  const tasksYamlPath = tasksPath(root)
  if (!existsSync(tasksYamlPath)) {
    return jsonResponse({ exists: false, tasks: [] })
  }
  try {
    const file = loadTasks(root)
    const cfg = loadOrcheConfig(root)
    const rows: TaskRow[] = file.tasks.map((t) =>
      buildTaskRow(t, cfg, getProject(root)?.id ?? null, root),
    )
    return jsonResponse({ exists: true, tasks: rows })
  } catch (e: any) {
    return jsonResponse({ exists: true, tasks: [], error: e.message })
  }
}

/**
 * v0.12 / Bloque D.1.a — POST /api/tasks/init
 * Crea el primer `tasks.yaml` con 2 tareas starter basadas en el stack
 * detectado. Devuelve 409 si el archivo ya existe (no se sobreescribe), 500
 * en cualquier otro fallo. La lógica de scaffold vive en `src/tasks/init.ts`
 * para que el CLI `orchestos task init` y este endpoint compartan el mismo
 * código.
 */
async function handleApiTasksInit(root: string): Promise<Response> {
  try {
    const result = await scaffoldTasksYaml(root)
    return jsonResponse({
      ok: true,
      path: result.path,
      project: result.project,
      framework: result.framework,
      runtime: result.runtime,
      taskIds: result.taskIds,
    })
  } catch (e: any) {
    if (/already exists/i.test(e.message)) {
      return errorResponse(e.message, 409)
    }
    return errorResponse(e.message, 500)
  }
}

function descToTaskId(desc: string): string {
  return (
    desc
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 5)
      .join('-') || 'task'
  )
}

function inferExecutorFromModel(modelId: string | undefined): string {
  if (!modelId) return 'openrouter'
  if (/^ollama\//.test(modelId)) return 'ollama'
  if (/^claude-/.test(modelId)) return 'anthropic'
  if (/^(gpt-|o1-|o3-|text-)/.test(modelId)) return 'openai'
  return 'openrouter'
}

// O.2 — la implementación vive en skills/catalog.ts (la necesita también el
// camino de sub-tareas del planner). Acá se re-exporta, misma API.

interface CreateTaskParams {
  id?: string
  title?: string
  description: string
  output?: string[]
  depends_on?: string[]
  acceptance_criteria?: unknown[]
  executor?: string
  executor_model?: string
  executor_level?: 'mechanical' | 'judgment'
  engine?: string
  chat_origin?: { agent: string; model: string }
  cli_effort?: string
  approvalMode?: string
  task_class?: string
  needs?: TaskCapability[]
  skill?: string
}

// D.7 (Mes 22) — extraído de handleApiTasksCreate para que el auto-flow del
// chat (creates tasks sin pasar por una Request HTTP) reuse exactamente la
// misma lógica de creación y deduplicación en vez de duplicarla.
function createTaskRecord(
  root: string,
  params: CreateTaskParams,
  options: { reservedId?: boolean; userRequest?: { text: string; images: string[] } } = {},
): { id: string } | { error: string; status: number } {
  if (!params.description?.trim()) return { error: 'description is required', status: 400 }
  if (
    params.approvalMode !== undefined &&
    !['full', 'auto-edit', 'supervised'].includes(params.approvalMode)
  )
    return { error: 'unknown approvalMode', status: 400 }
  const description = params.description.trim()
  const id = params.id?.trim() || descToTaskId(description)
  const output = Array.isArray(params.output)
    ? params.output.map((f) => f.trim()).filter(Boolean)
    : []
  if (output.length === 0) {
    return {
      error: '"output" must be a non-empty array — this is the contract',
      status: 400,
    }
  }
  const criteria: Criterion[] = []
  for (const [i, item] of (params.acceptance_criteria ?? []).entries()) {
    if (typeof item === 'string' && !item.trim()) continue
    const parsedCriterion = parseCriterion(item)
    if (!parsedCriterion.ok)
      return { error: `"acceptance_criteria[${i}]" ${parsedCriterion.error}`, status: 400 }
    criteria.push(parsedCriterion.criterion)
  }
  for (const [i, criterion] of criteria.entries()) {
    const unprovable = unprovableCriterion(root, [criterion])
    if (unprovable) return { error: `"acceptance_criteria[${i}]" ${unprovable}`, status: 400 }
  }
  const engineRaw = params.engine?.trim()
  let engine: string | undefined
  if (engineRaw && validTaskEngineIds().includes(engineRaw)) engine = engineRaw
  else if (engineRaw && engineRaw.length > 0)
    return {
      error: `unknown engine '${engineRaw}' — allowed: ${validTaskEngineIds().join(', ')}`,
      status: 400,
    }
  let executorModelRaw = params.executor_model?.trim()
  let cliEffort = params.cli_effort?.trim() || undefined
  const needs = params.needs
  if (needs?.length) {
    const { roles } = loadOrcheConfig(root)
    const role =
      params.executor_level === 'judgment'
        ? (roles.executor_judgment ?? roles.executor)
        : roles.executor
    // Modelo propio sin motor = agente por API (autoRoute), aunque el rol Executor sea un CLI.
    const agent = engine ? cliForTaskEngine(engine) : executorModelRaw ? 'api' : role?.agent
    const entry = capableEngine(needs, agent)
    if (!entry) return { error: missingTaskCapabilitiesMessage(needs), status: 400 }
    if (entry.cliId !== agent) {
      // El modelo sale de la config (un rol de ese CLI) o del catálogo del CLI, nunca vacío: Codex no corre sin `-m`.
      const matchingRole = [role, roles.executor, ...Object.values(roles)].find(
        (assignment) => assignment?.agent === entry.cliId,
      )
      engine = entry.engineId
      executorModelRaw = matchingRole?.model || firstCliModelSync(entry.cliId) || ''
      cliEffort = matchingRole?.effort
    }
  }
  // Con motor CLI, modelo vacío = default del CLI y se conserva; sin motor, vacío = sin modelo.
  const executorModel = executorModelRaw || (engine && executorModelRaw === '' ? '' : undefined)
  const executor =
    params.executor || (executorModel ? inferExecutorFromModel(executorModel) : undefined)
  const taskClass = isTaskClass(params.task_class) ? params.task_class : undefined
  ensureTasksYaml(root)
  let storedImages: { root: string; id: string } | undefined
  try {
    const result = mutateTasks(root, (file) => {
      let finalId = id
      if (file.tasks.find((t: any) => t.id === finalId)) {
        if (options.reservedId)
          throw Object.assign(
            new Error('Reserved task id already exists; execution was not repeated'),
            {
              status: 409,
            },
          )
        finalId = `${finalId}-${Date.now().toString(36)}`
      }
      const newTask: Record<string, unknown> = {
        id: finalId,
        ...(params.title?.trim() ? { title: params.title.trim() } : {}),
        description,
        output,
        status: 'pending',
        retry_count: 0,
      }
      if (options.userRequest) {
        const { text, images: sources } = options.userRequest
        const storageRoot = dirname(dirname(tasksPath(root)))
        const images = sources.length ? storeTaskRequestImages(storageRoot, finalId, sources) : []
        if (images.length) storedImages = { root: storageRoot, id: finalId }
        newTask.user_request = { text, ...(images.length ? { images } : {}) }
      }
      if (criteria.length) newTask.acceptance_criteria = criteria
      if (params.depends_on?.length) newTask.depends_on = params.depends_on
      if (executor) newTask.executor = executor
      if (executorModel !== undefined) newTask.executor_model = executorModel
      if (params.executor_level !== undefined) newTask.executor_level = params.executor_level
      if (params.chat_origin) newTask.chat_origin = params.chat_origin
      if (engine) newTask.engine = engine
      if (cliEffort) newTask.cli_effort = cliEffort
      if (params.approvalMode) newTask.approvalMode = params.approvalMode
      if (taskClass) newTask.task_class = taskClass
      if (needs?.length) newTask.needs = needs
      const skill = params.skill?.trim()
      if (skill && isKnownSkillId(skill, root)) newTask.skill = skill
      ;(file.tasks as any[]).push(newTask)
      return { id: finalId }
    })
    const finalId = result.id
    return { id: finalId }
  } catch (e: any) {
    if (storedImages) {
      try {
        removeTaskRequestImages(storedImages.root, storedImages.id)
      } catch (error) {
        console.warn(`Could not remove request images for ${storedImages.id}: ${error}`)
      }
    }
    return { error: e.message, status: e.status === 409 ? 409 : 500 }
  }
}

// CC.5 (2026-08-18) — bug real encontrado al ejecutar el gate multi-proyecto:
// `join(root, 'src/cli.ts')` asumía que `src/cli.ts` vive DENTRO del proyecto
// seleccionado. Eso solo era cierto porque OrchestOS históricamente se corría
// dogfooding sobre sí mismo (root === instalación de OrchestOS). Con CC.3
// (selección real de proyecto), `root` pasa a ser el proyecto del usuario —
// que casi nunca tiene `src/cli.ts` — y el spawn fallaba con "Module not
// found" en CUALQUIER proyecto que no fuera este mismo repo. Verificado en
// vivo: `task run` quedaba `pending` para siempre, sin error visible en la
// API, solo en el log del proceso del dashboard.
// Fix: resolver la instalación de OrchestOS desde la ubicación real de este
// archivo (`import.meta.url`), independiente de qué proyecto se está
// orquestando, y pasar `root` como el `[path]` posicional que `task run`
// ya acepta (cli.ts) en vez de cwd implícito.
const ORCHESTOS_CLI_PATH = join(fileURLToPath(new URL('../../cli.ts', import.meta.url)))

// D.7 — mismo motivo de extracción: reusable por el auto-flow del chat.
export function resolveTaskRunProjectId(
  root: string,
  projectId?: string | null,
): string | undefined {
  return projectId ?? getProject(root)?.id ?? undefined
}

function spawnTaskRun(
  root: string,
  id: string,
  model?: string,
  projectId?: string | null,
  sessionId?: string | null,
): string {
  const args = [process.execPath, 'run', ORCHESTOS_CLI_PATH, 'task', 'run', root, '--id', id]
  if (model) args.push('--model', model)
  const selectedProjectId = resolveTaskRunProjectId(root, projectId)
  if (selectedProjectId) args.push('--project-id', selectedProjectId)
  const proc = Bun.spawn(args, {
    ...treeSpawnOptions(),
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
    env: selectedProjectId
      ? { ...process.env, ORCHESTOS_PROJECT_ID: selectedProjectId }
      : undefined,
  })
  // R.8.4 — el reporte pendiente se persiste (también sin chat): si el dashboard
  // se reinicia a mitad del run, `reconcileTaskRuns` lo cierra al arrancar.
  const launchId = randomUUID()
  const watch = db
    .transaction(() => {
      // Relanzar reemplaza la fila de watch: el lanzamiento anterior se cierra aquí o queda sin `settled`.
      const previous = getTaskRunWatch(root, id)?.launch_id
      if (previous) settleTaskLaunch(previous, 'interrupted', 'Superseded by a new launch')
      insertTaskLaunch({
        id: launchId,
        root,
        task_id: id,
        project_id: selectedProjectId ?? null,
        session_id: sessionId ?? null,
        pid: proc.pid,
        started_at: new Date().toISOString(),
      })
      return upsertTaskRunWatch({
        launch_id: launchId,
        root,
        task_id: id,
        project_id: selectedProjectId ?? null,
        session_id: sessionId ?? null,
        pid: proc.pid,
      })
    })
    .immediate()
  void proc.exited
    .then(() => {
      if (!stoppingLaunches.has(launchId)) settleExitedTaskRun(watch)
    })
    .catch(() => {})
  return launchId
}

async function handleApiTasksCreate(req: Request, root: string): Promise<Response> {
  const parsed = await readBody(
    z.object({
      id: z.string().optional(),
      description: z.string().default(''),
      output: z.array(z.string()).optional(),
      acceptance_criteria: z
        .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
        .optional(),
      executor: z.string().optional(),
      executor_model: z.string().optional(),
      engine: z.string().optional(),
      cli_effort: z.string().optional(),
      approvalMode: z.string().optional(),
      task_class: z.string().optional(),
      needs: z.array(z.enum(TASK_CAPABILITIES)).optional(),
      skill: z.string().optional(),
    }),
    req,
  )
  if (!parsed.ok) {
    if (parsed.error === 'invalid JSON body') return badRequest('Invalid JSON')
    if (parsed.error.startsWith('output:'))
      return badRequest('"output" must be a non-empty array — this is the contract')
    if (parsed.error.startsWith('approvalMode:')) return badRequest('unknown approvalMode')
    return badRequest(parsed.error)
  }
  const body = parsed.data
  // I.3 (Mes 30) — mismo principio que D.7 en el chat (chat.ts): si quien crea
  // la tarea no fijó NI engine NI executor_model, se resuelve declarativamente
  // (reglas de proyecto → agent de config → cascada E.16) en vez de caer en
  // silencio al default interno del harness ('single-shot', tasks/schema.ts).
  // Acotado a "ninguno de los dos vino explícito" a propósito: el draft de
  // Tasks (screens-core.js) SIEMPRE manda un executor_model (el que muestra el
  // selector, aunque el usuario no lo haya tocado) — pisarlo con un engine
  // resuelto distinto dejaría engine y executor_model contradiciéndose. Ese
  // caso (pre-llenar el selector del draft con la regla) queda documentado
  // como gap explícito en PLAN.md, no resuelto acá.
  let params: CreateTaskParams = body
  if (!body.engine && !body.executor_model) {
    const cfg = loadOrcheConfig(root)
    const rule = resolveProjectAgentRule(cfg.taskAgentRules, {
      output: body.output ?? [],
      skill: body.skill,
    })
    if (rule) {
      const resolved = taskFieldsFromRule(rule, cfg)
      if ('error' in resolved) return errorResponse(resolved.error, 400)
      params = {
        ...body,
        ...resolved,
        cli_effort: body.cli_effort ?? resolved.cli_effort,
      }
    }
  }
  const result = createTaskRecord(root, params)
  if ('error' in result) return errorResponse(result.error, result.status)
  return jsonResponse({ ok: true, id: result.id })
}

const applyingTasks = new Set<string>()

export async function handleApiTasksApply(url: URL, root: string): Promise<Response> {
  const id = validateTaskId(decodeURIComponent(url.pathname.split('/')[3] ?? ''))
  if (!id) return errorResponse('Missing or invalid task id', 400)
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  const key = join(root, id)
  if (applyingTasks.has(key)) return errorResponse('Task Apply already in progress', 409)
  applyingTasks.add(key)
  try {
    const task = loadTasks(root).tasks.find((item) => item.id === id)
    if (!task) return errorResponse('Task not found', 404)
    if ((task.status !== 'failed_permanent' && task.status !== 'paused') || !task.resume)
      return errorResponse('Task has no failed work to apply', 409)
    const worktree = openWorktree(root, task.resume.worktree, task.resume.branch, task.resume.base)
    if (!worktree) return errorResponse('Preserved worktree is unavailable', 409)
    const fork = worktreeForkPoint(worktree.path)!
    const changed = listWorktreeChanges(worktree.path, fork)
      .map(({ path }) => path)
      .filter(
        (path) =>
          !isHostToolingArtifact(path, task.output) &&
          (!worktree.setupArtifacts.includes(path) || task.output.includes(path)),
      )
    const effective = resolveEffectiveOutputs(task.output, changed)
    if (effective.protectedHits.length)
      return errorResponse(
        `CONTRACT VIOLATION — protected paths: ${effective.protectedHits.join(', ')}`,
        409,
      )
    for (const path of effective.outputs) resolveProjectPath(worktree.path, path, 'write')
    const project = getProject(root)
    const run =
      (project && latestTaskRun(task.id, project.id)) ?? (task.run_id ? getRun(task.run_id) : null)
    const finalize = (merge: () => string | null) =>
      mutateTasks(root, (file) => {
        const current = file.tasks.find((item) => item.id === id)
        // Checks run outside the synchronous tasks lock.
        if (!current || JSON.stringify(current) !== JSON.stringify(task))
          throw new IntegrationBlockedError('Task changed while applying preserved work')
        const commitSha = merge()
        const applied =
          run?.qa_verdict === 'fail'
            ? 'Aplicado por el usuario pese a QA'
            : 'Aplicado por el usuario'
        if (run)
          markRunApplied(
            run.id,
            commitSha,
            commitSha ? (worktree.mergedBaseSha ?? null) : null,
            applied,
          )
        current.status = 'done'
        current.saved_attempt = undefined
        current.resume = undefined
        current.retry_reason = applied
        current.review_round = undefined
        current.accept_work = undefined
        return commitSha
      })
    if (worktree.snapshot) {
      finalize(() =>
        mergeWorktreeBack(
          worktree,
          'commit',
          `orchestos(${task.id}): ${task.description.slice(0, 72)}`,
          effective.outputs,
          { protectUserChanges: true },
        ),
      )
    } else {
      const integration = await integrateApprovedWorktree(
        worktree,
        { ...task, output: effective.outputs },
        integrationChecksFor(task, worktree.path),
        new RunLogger(root, id),
        finalize,
      )
      if (run && integration.results.length) {
        const previous = parseJson(z.array(z.unknown()), run.checks_json ?? '[]')
        const checks = [...(previous.ok ? previous.data : []), ...integration.results]
        db.run('UPDATE runs SET checks_json = ? WHERE id = ?', [
          redactSensitive(JSON.stringify(checks)),
          run.id,
        ])
      }
      if (integration.kind !== 'merged')
        return errorResponse(redactSensitive(integration.reason).replace(/\s+/g, ' ').trim(), 409)
    }
    // La tarjeta del chat muestra el último reporte; sin uno nuevo seguiría el motivo de la pausa.
    const launch = latestTaskLaunch(root, id)
    if (launch?.session_id) reportTaskOutcome(root, launch.session_id, id, launch.project_id)
    return jsonResponse({ ok: true, id })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 409)
  } finally {
    applyingTasks.delete(key)
  }
}

async function handleApiTasksRun(
  req: Request,
  url: URL,
  root: string,
  projectId?: string | null,
): Promise<Response> {
  const raw = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const id = validateTaskId(raw)
  if (!id) return errorResponse('Missing or invalid task id', 400)
  const parsed = await readBody(
    z.object({
      model: z.string().optional(),
      clarification: z.string().optional(),
      sessionId: z.string().optional(),
    }),
    req,
  )
  if (!parsed.ok && parsed.error !== 'invalid JSON body') return badRequest(parsed.error)
  const body = parsed.ok ? parsed.data : {}
  return launchTask(root, id, body, projectId)
}

/** Núcleo compartido de `/run` y `/commit-run`: pone la tarea `pending` y lanza el run. */
async function launchTask(
  root: string,
  id: string,
  body: { model?: string; clarification?: string; sessionId?: string },
  projectId?: string | null,
  /** El botón Run/Retry es siempre el usuario; el orquestador solo por su cuenta en un turno automático. */
  launch: {
    by: 'user' | 'orchestrator'
    diagnosis?: { cause: string; new_method: string }
    /** Cause the orchestrator gives to dismiss the reviewer: checks only, no review. */
    accept?: string
  } = { by: 'user' },
): Promise<Response> {
  const model = body.model?.trim() || undefined
  const clarification = body.clarification?.trim() || undefined
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  const task = loadTasks(root).tasks.find((item) => item.id === id)
  if (!task) return errorResponse('Task not found', 404)
  const session = typeof body.sessionId === 'string' ? getChatSession(body.sessionId) : null
  if (body.sessionId && (!session || session.project_id !== (projectId ?? null)))
    return errorResponse('Session does not belong to project', 400)
  try {
    const cfg = loadOrcheConfig(root)
    if (!autoRoute(task, cfg) && !model && !cfg.roles.executor) {
      await primeCliHealth()
      resolveRole(cfg, 'executor')
    }
  } catch (error) {
    if (error instanceof RoleUnassignedError)
      return jsonResponse({ error: error.message, code: 'role_unassigned' }, 400)
    throw error
  }
  const runs = taskRuns(root, id, projectId ?? undefined)
  const taskResult = mutateTasks(root, (file) => {
    const task = file.tasks.find((t: any) => t.id === id)
    if (!task) return false
    // La cuenta nueva la abre el usuario o un diagnóstico; el contador de intentos, solo el usuario.
    if (launch.diagnosis) {
      const rejected = runs.find(isVerdict)
      const stoppedOn = task.repetition?.stopped?.point
      const points = stoppedOn
        ? [stoppedOn]
        : rejected
          ? rejectionPoints(rejected).map(({ key }) => key)
          : []
      task.repetition = {
        after_run: runs[0]?.id,
        diagnosis: {
          ...launch.diagnosis,
          points,
          automatic: launch.by === 'orchestrator',
        },
      }
      if (task.resume) task.resume = { ...task.resume, session_id: undefined }
    } else if (launch.accept || launch.by === 'user')
      task.repetition = runs[0] && { after_run: runs[0].id }
    task.accept_work = launch.accept
    if (
      task.status === 'failed' ||
      task.status === 'failed_permanent' ||
      task.status === 'paused'
    ) {
      // Only an exhausted budget restarts on a manual Run; otherwise the attempts already spent stay spent.
      if (
        launch.by === 'user' &&
        (task.status === 'failed_permanent' || task.retry_count >= MAX_RETRIES)
      ) {
        task.retry_count = 0
        if (!launch.diagnosis && !launch.accept) task.review_round = undefined
      }
      // Con método nuevo trabaja el ejecutor: verificar lo preservado repetiría el mismo rechazo.
      // Un ejecutor cortado a mitad sigue trabajando: su parcial podría pasar por terminado.
      task.verify_first =
        task.resume && !launch.diagnosis && (task.resume.finished || launch.accept)
          ? true
          : undefined
    }
    if (clarification) {
      task.description = `${task.description}\n\nUser clarification: ${clarification}`
      task.review_round = undefined
    }
    if (task.status !== 'pending') task.status = 'pending'
    // ERP.4.13: el motivo "árbol sucio" ya no aplica al lanzar; si quedara, un sondeo
    // daría el run recién lanzado por terminado.
    if (task.retry_reason?.startsWith(DIRTY_TREE_REASON_PREFIX)) task.retry_reason = undefined
    return true
  })
  if (!taskResult) return errorResponse('Task not found', 404)
  const launchId = spawnTaskRun(root, id, model, projectId, session?.id)
  return jsonResponse({ ok: true, id, launchId })
}

/**
 * ERP.4.13 — commitea los archivos sucios elegidos (solo los de `listDirtyFiles`) y relanza la
 * tarea: el árbol deja de bloquear el sandbox sin que el usuario pase por la terminal.
 */
async function handleApiTasksCommitRun(
  req: Request,
  url: URL,
  root: string,
  projectId?: string | null,
): Promise<Response> {
  const raw = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const id = validateTaskId(raw)
  if (!id) return errorResponse('Missing or invalid task id', 400)
  const parsed = await readBody(
    z.object({ files: z.array(z.string()).optional(), sessionId: z.string().optional() }),
    req,
  )
  if (!parsed.ok)
    return badRequest(
      parsed.error === 'invalid JSON body'
        ? 'Invalid JSON body'
        : parsed.error.startsWith('files:')
          ? 'files must be a non-empty array of paths'
          : parsed.error,
    )
  const body = parsed.data
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  if (!loadTasks(root).tasks.some((task) => task.id === id))
    return errorResponse('Task not found', 404)
  const session = body.sessionId ? getChatSession(body.sessionId) : null
  if (body.sessionId && (!session || session.project_id !== (projectId ?? null)))
    return errorResponse('Session does not belong to project', 400)
  const files = body.files ?? []
  if (!Array.isArray(files) || !files.every((f) => typeof f === 'string'))
    return errorResponse('files must be an array of paths', 400)
  for (const file of files) {
    const unsafe = !file || file.startsWith('/') || file.split(/[\\/]/).includes('..')
    if (unsafe) return errorResponse(`Not an uncommitted file: ${file}`, 400)
  }
  // Un archivo que ya no está sucio no es error: el árbol quedó limpio y la tarea corre igual.
  const dirty = new Set(listDirtyFiles(root))
  const toCommit = files.filter((file) => dirty.has(file))
  if (toCommit.length > 0) {
    const commit = commitPaths(
      root,
      toCommit,
      `chore: commit pending changes before ${id} (dashboard)`,
    )
    if (!commit.ok) return errorResponse(commit.stderr || 'git commit failed', 409)
  }
  return launchTask(root, id, { sessionId: body.sessionId }, projectId)
}

/**
 * G.3.3 — polling incremental de pasos en vivo (chat → cards de tool-call).
 * `?since=<id>` devuelve solo lo nuevo desde el último id visto por el
 * cliente; sin el param, devuelve todo lo que haya (retomar una pestaña).
 */
async function handleApiTasksSteps(
  url: URL,
  root = process.cwd(),
  projectId: string | null = null,
): Promise<Response> {
  const raw = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const id = validateTaskId(raw)
  if (!id) return errorResponse('Missing or invalid task id', 400)
  if (!existsSync(tasksPath(root))) return errorResponse('Task not found', 404)
  const file = loadTasks(root)
  if (!file?.tasks.some((task) => task.id === id)) return errorResponse('Task not found', 404)
  const since = Number(url.searchParams.get('since') ?? '0') || 0
  const steps = getRunSteps(id, since, projectId)
  return jsonResponse({ steps })
}

function cleanupTaskResume(root: string, task: Task): void {
  deleteTaskAttempts(root, task.id)
  if (!task.resume) return
  for (const args of [
    ['worktree', 'remove', '--force', '--', task.resume.worktree],
    ['branch', '-D', '--', task.resume.branch],
  ]) {
    try {
      const result = git(args, root)
      if (result.exitCode !== 0) console.warn(`[tasks] cleanup ${task.id}: ${result.stderr}`)
    } catch (error) {
      console.warn(`[tasks] cleanup ${task.id}: ${String(error)}`)
    }
  }
}

function handleApiTasksDelete(url: URL, root: string): Response {
  const id = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  if (!id) return errorResponse('Missing task id', 400)
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  try {
    const deleted = mutateTasks(root, (file) => {
      const before = file.tasks.length
      for (const task of file.tasks.filter((task) => task.id === id)) cleanupTaskResume(root, task)
      ;(file as any).tasks = file.tasks.filter((t: any) => t.id !== id)
      return before !== file.tasks.length
    })
    if (!deleted) return errorResponse('Task not found', 404)
    return jsonResponse({ ok: true })
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

// v0.12 Bloque A — borrado en lote sobre tasks.yaml. A diferencia de runs/
// instincts/memory (SQLite, un DELETE por id sin costo), tasks.yaml es un
// archivo — se filtra una sola vez y se guarda una sola vez, en vez de N
// llamadas a saveTasks() (N reescrituras completas del YAML).
async function handleApiTasksBulkDelete(req: Request, root: string): Promise<Response> {
  const parsed = await readBody(z.object({ ids: z.array(z.string()).optional() }), req)
  if (!parsed.ok)
    return badRequest(
      parsed.error === 'invalid JSON body'
        ? 'Invalid JSON'
        : parsed.error.startsWith('ids:')
          ? 'ids must be a non-empty array'
          : parsed.error,
    )
  const body = parsed.data
  if (!Array.isArray(body.ids) || body.ids.length === 0)
    return errorResponse('ids must be a non-empty array', 400)
  const ids = new Set(body.ids.filter((id): id is string => typeof id === 'string'))
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  try {
    const deleted = mutateTasks(root, (file) => {
      const before = file.tasks.length
      for (const task of file.tasks.filter((task) => ids.has(task.id)))
        cleanupTaskResume(root, task)
      ;(file as any).tasks = file.tasks.filter((t: any) => !ids.has(t.id))
      return before - file.tasks.length
    })
    return jsonResponse({ ok: true, deleted })
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

function handleApiTasksExplain(url: URL, root: string): Response {
  const raw = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const id = validateTaskId(raw)
  if (!id) return errorResponse('Missing or invalid task id', 400)
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  const file = loadTasks(root)
  const task = file.tasks.find((t: any) => t.id === id)
  if (!task) return errorResponse('Task not found', 404)

  const cfg = loadOrcheConfig(root)
  const route = autoRoute(task, cfg)
  const providerName = route?.provider ?? 'Not assigned'
  const modelDisplay = route ? formatRoute(route) : 'Not assigned'

  const inputSource = task.input.length > 0 ? 'explicit' : 'none'

  return jsonResponse({
    id: task.id,
    description: task.description,
    status: task.status,
    executor: providerName,
    model: modelDisplay,
    outputs: task.output,
    inputSource,
    inputFiles: task.input,
    checks: task.checks ?? [],
    acceptanceCriteria: (task.acceptance_criteria ?? []).map(criterionText),
  })
}

async function handleApiTasksDiagnose(url: URL, root: string): Promise<Response> {
  const raw = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const id = validateTaskId(raw)
  if (!id) return errorResponse('Missing or invalid task id', 400)
  if (!existsSync(tasksPath(root))) return errorResponse('tasks.yaml not found', 404)
  try {
    const result = await diagnoseTask(id, root)
    const row: DiagnoseRow = {
      taskId: result.taskId,
      pattern: result.pattern,
      confidence: result.confidence,
      suggestion: result.suggestion,
      details: result.details,
      lastErrorResult: result.lastErrorResult,
    }
    return jsonResponse(row)
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}

export {
  createTaskRecord,
  handleApiSystemExecutorModes,
  handleApiTasks,
  handleApiTasksBulkDelete,
  handleApiTasksCommitRun,
  handleApiTasksCreate,
  handleApiTasksDelete,
  handleApiTasksDiagnose,
  handleApiTasksExplain,
  handleApiTasksInit,
  handleApiTasksRun,
  handleApiTasksSteps,
  handleApiTasksStop,
  isKnownSkillId,
  launchTask,
  loadTaskRows,
  spawnTaskRun,
}

export function handleApiTaskLaunch(url: URL, root: string, projectId: string | null): Response {
  const id = decodeURIComponent(url.pathname.split('/')[4] ?? '')
  const launch = getTaskLaunch(id)
  if (!launch || launch.root !== root || launch.project_id !== projectId)
    return errorResponse('Task launch not found', 404)
  return jsonResponse({
    id: launch.id,
    taskId: launch.task_id,
    startedAt: launch.started_at,
    settled: taskLaunchSettled(launch),
  })
}
