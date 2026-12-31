import { t } from '../i18n'
import { serverError } from '../i18n/server-messages'
import type { TaskItem, TaskStatus } from '../types/orchestos'

export interface TaskRowResponse {
  resume?: TaskItem['resume']
  spend?: TaskItem['spend']
  launch: TaskItem['launch']
  id: string
  title: string | null
  description: string
  status: TaskStatus
  retryReason: string | null
  phaseSkills: string[]
  skill: string | null
  assignedAgent: string | null
  assignedModel: string | null
  retryCount: number
  failureKind: TaskItem['failureKind']
  qaVerdict: 'pass' | 'fail' | 'skipped' | null
  designNotesOnly?: boolean
  runId: string | null
  pendingApprovals: number
  sessionId: string | null
  lastRunAt?: string | null
  engine: TaskItem['engine'] | null
  output: string[]
  dependsOn: string[]
  acceptanceCriteria: string[]
  executorModel: string | null
}

export interface TasksResponse {
  exists: boolean
  tasks: TaskItem[]
  error?: string
}

function mapTask(row: TaskRowResponse): TaskItem {
  return {
    id: row.id,
    launch: row.launch ?? null,
    ...(row.title ? { title: row.title } : {}),
    description: row.description,
    status: row.status,
    output: row.output,
    outputSlice: row.output,
    assignedAgent: [row.assignedAgent, row.assignedModel].filter(Boolean).join(' · '),
    depends_on: row.dependsOn,
    acceptance_criteria: row.acceptanceCriteria,
    retryCount: row.retryCount,
    retryReason: row.retryReason,
    resume: row.resume,
    spend: row.spend ?? [],
    failureKind: row.failureKind ?? null,
    qaVerdict: row.qaVerdict,
    designNotesOnly: row.designNotesOnly,
    runId: row.runId,
    pendingApprovals: row.pendingApprovals ?? 0,
    sessionId: row.sessionId ?? null,
    lastRunAt: row.lastRunAt ?? null,
    skill: row.skill,
    phaseSkills: row.phaseSkills ?? [],
    engine: row.engine || 'single-shot',
  }
}

export async function listTasks(
  projectId?: string | null,
  signal?: AbortSignal,
): Promise<TasksResponse> {
  const response = await fetch(projectId ? '/api/tasks' : '/api/tasks?project=none', {
    headers: projectId ? { 'x-orchestos-project-id': projectId } : {},
    signal,
  })
  const body = (await response.json().catch(() => null)) as {
    exists?: boolean
    tasks?: TaskRowResponse[]
    error?: string
  } | null
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
  return {
    exists: body?.exists ?? false,
    tasks: (body?.tasks ?? []).map(mapTask),
    error: body?.error,
  }
}

export async function listTaskSteps(
  taskId: string,
  projectId: string,
  since: number,
  signal: AbortSignal,
): Promise<{ id: number; seq: number; type: string; detail: string | null }[]> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/steps?since=${since}`, {
    headers: { 'x-orchestos-project-id': projectId },
    signal,
  })
  if (!response.ok) throw new Error(serverError(null, response.status))
  return (await response.json()).steps
}

/** Espejo de `DIRTY_TREE_REASON_PREFIX` (src/run/sandbox-policy.ts): el front no importa código del run. */
export const DIRTY_TREE_REASON_PREFIX = 'uncommitted changes: '

/** `running`, o `pending` cuyo intento aún no falló; un `pending` con intento fallido ya terminó. */
export function isTaskStillRunning(task: {
  status: TaskStatus | string
  retryCount?: number | null
  retryReason?: string | null
}): boolean {
  if (task.status === 'running') return true
  // ERP.4.13: bloqueada por árbol sucio — no hubo intento, pero ya terminó
  if (task.status === 'pending' && task.retryReason?.startsWith(DIRTY_TREE_REASON_PREFIX))
    return false
  return task.status === 'pending' && !((task.retryCount ?? 0) > 0 && Boolean(task.retryReason))
}

export type TaskPollAction = 'resolve' | 'running' | 'load'

/**
 * Qué hacer con un intento cuyo reporte espera el hilo abierto. `localCount` = mensajes del hilo local
 * con ese `taskId`; `seenRunning` = se la vio corriendo en esta sesión de página.
 */
export function decideTaskPollAction(input: {
  task:
    | {
        status: TaskStatus | string
        retryCount?: number | null
        retryReason?: string | null
      }
    | undefined
  localCount: number
  seenRunning: boolean
}): TaskPollAction {
  if (!input.task) return 'resolve'
  if (isTaskStillRunning(input.task)) return 'running'
  if (input.localCount > 1 && !input.seenRunning) return 'resolve'
  return 'load'
}

const TASK_REPORT_MAX_ATTEMPTS = 6

/** Tras cargar el hilo: fusionar si el servidor trae más mensajes de la tarea; si no, contar y rendirse al sexto. */
export function resolveTaskReportPoll(input: {
  localCount: number
  serverCount: number
  attempts: number
}): {
  merge: boolean
  resolved: boolean
  attempts: number
} {
  if (input.serverCount > input.localCount) return { merge: true, resolved: true, attempts: 0 }
  const attempts = input.attempts + 1
  return { merge: false, resolved: attempts >= TASK_REPORT_MAX_ATTEMPTS, attempts }
}

export function getRunnableTask(tasks: TaskItem[]): TaskItem | undefined {
  return tasks.find(
    (task) =>
      task.status === 'pending' &&
      task.depends_on.every((dependencyId) =>
        tasks.some((item) => item.id === dependencyId && item.status === 'done'),
      ),
  )
}

/** Una tarea se puede lanzar por id si está `pending` o `failed` y todas sus dependencias están `done`. */
export function isTaskRunnable(task: TaskItem, tasks: TaskItem[]): boolean {
  return (
    (task.status === 'pending' ||
      task.status === 'failed' ||
      task.status === 'paused' ||
      task.status === 'failed_permanent') &&
    task.depends_on.every((dependencyId) =>
      tasks.some((item) => item.id === dependencyId && item.status === 'done'),
    )
  )
}

export class TaskRunError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'TaskRunError'
  }
}

export async function runTask(
  taskId: string,
  projectId: string,
  onTasks: (tasks: TaskItem[]) => void,
): Promise<void> {
  const beforeRun = await listTasks(projectId)
  const taskBeforeRun = beforeRun.tasks.find((task) => task.id === taskId)
  if (!taskBeforeRun) throw new Error(t('Task {id} disappeared before starting', { id: taskId }))
  const initialRetryCount = taskBeforeRun.retryCount
  const initialRunId = taskBeforeRun.runId ?? null

  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-orchestos-project-id': projectId,
    },
    body: JSON.stringify({}),
  })
  const body = (await response.json().catch(() => null)) as {
    ok?: boolean
    id?: string
    launchId?: string
    error?: string
    code?: string
  } | null
  if (!response.ok) throw new TaskRunError(serverError(body?.error, response.status), body?.code)

  while (true) {
    const result = await listTasks(projectId)
    onTasks(result.tasks)
    const latest = result.tasks.find((task) => task.id === taskId)
    if (!latest) throw new Error(t('Task {id} disappeared after starting', { id: taskId }))
    if (latest.status === 'pending' && latest.retryReason?.startsWith(DIRTY_TREE_REASON_PREFIX)) {
      throw new Error(latest.retryReason)
    }
    const statusFinished = latest.status !== 'pending' && latest.status !== 'running'
    const retryChanged = latest.retryCount !== initialRetryCount
    const runChanged = (latest.runId ?? null) !== initialRunId
    // A run id can be allocated while the executor is still running (approvals).
    // Only a pending task with a new attempt, or a terminal status, ends this wait.
    if (statusFinished || (latest.status === 'pending' && (retryChanged || runChanged))) {
      if (latest.status === 'pending' && latest.retryReason && (retryChanged || runChanged)) {
        throw new Error(t('Retry scheduled: {reason}', { reason: latest.retryReason }))
      }
      if (
        latest.status === 'failed' ||
        latest.status === 'failed_permanent' ||
        latest.status === 'paused'
      ) {
        throw new Error(latest.retryReason || t('Task {id} failed', { id: taskId }))
      }
      return
    }
    const ended = launchOutcome(latest, body?.launchId)
    if (ended?.error) throw new Error(ended.error)
    if (ended) return
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
}

/**
 * Sin plazo en el cliente (NORTE.2.6), la espera de este POST termina cuando el servidor cierra su lanzamiento (aunque
 * la tarea siga `pending`: el runner salió antes de marcarla `running`) o cuando otro lanzamiento lo reemplaza, que
 * tiene su propia espera. `null` mientras siga abierto.
 */
export function launchOutcome(
  task: {
    launch?: { id: string; settled: null | { outcome: string; reason: string | null } } | null
    retryReason?: string | null
  },
  launchId: string | undefined,
): { error: string | null } | null {
  if (!launchId || !task.launch) return null
  if (task.launch.id !== launchId) return { error: null }
  const settled = task.launch.settled
  if (!settled) return null
  if (settled.outcome === 'completed') return { error: null }
  return {
    error:
      task.retryReason || settled.reason || t('Task run {outcome}', { outcome: settled.outcome }),
  }
}

export async function applyTask(taskId: string, projectId: string): Promise<void> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/apply`, {
    method: 'POST',
    headers: { 'x-orchestos-project-id': projectId },
  })
  const body = await response.json()
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
}
