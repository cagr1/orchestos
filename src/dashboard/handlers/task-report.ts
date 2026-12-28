import { parseJson, z } from '../../boundary/index.ts'
import { loadOrcheConfig } from '../../config/load.ts'
import { insertChatFollowup } from '../../db/chat-followups.ts'
import { appendTaskReport, getChatSession, type TaskReportData } from '../../db/chat-sessions.ts'
import { listRunsByTaskId, runUnreviewed } from '../../db/runs.ts'
import { db } from '../../db/sqlite.ts'
import { settleTaskLaunch, type TaskLaunchSettled } from '../../db/task-launches.ts'
import { deleteTaskRunWatch, type TaskRunWatchRow } from '../../db/task-run-watch.ts'
import { cliChatAdapterFor } from '../../run/executors/chat-adapters.ts'
import { lastKnownCliHealth } from '../../run/executors/cli-health.ts'
import { actionApprovalPolicy, detectInstalledClis } from '../../run/executors/cli-registry.ts'
import { taskEngineForCli } from '../../run/executors/task-engines.ts'
import { MAX_RETRIES } from '../../run/qa.ts'
import { DIRTY_TREE_REASON_PREFIX, listDirtyFiles } from '../../run/sandbox-policy.ts'
import { loadTasks } from '../../tasks/loader.ts'
import { scheduleChatFollowups } from '../chat-followups.ts'
import { recheckCutAfterTask } from '../cut-recheck.ts'
import { runRecordToRow } from './runs.ts'
import { INTERRUPTED_REASON } from './task-run-reconcile.ts'

export function reportTaskOutcome(
  root: string,
  sessionId: string,
  taskId: string,
  projectId?: string | null,
): void {
  try {
    const report = buildTaskReportData(root, taskId, projectId)
    appendTaskReport(sessionId, taskId, report.content, report.data)
    recheckCutAfterTask(sessionId, root)
  } catch (error) {
    console.error('Could not report task outcome', error)
  }
}

/** Bound UTF-8 bytes without cutting a code point; check output keeps its tail. */
function bounded(text: string, maxBytes: number, tail = false): string {
  const chars = Array.from(text)
  if (tail) chars.reverse()
  const kept: string[] = []
  let bytes = 0
  for (const char of chars) {
    bytes += Buffer.byteLength(char)
    if (bytes > maxBytes) break
    kept.push(char)
  }
  return (tail ? kept.reverse() : kept).join('')
}

/** Apply taskWorktreeRelativePath's worktree-root removal to paths embedded in prose. */
function relativeWorktreePaths(text: string): string {
  return text.replace(/\/[^\s"'`<>]*\/\.orchestos\/worktrees\/[^/\s]+\//g, '')
}

const RoleChoiceSchema = z.object({ agent: z.string(), model: z.string() })
const RunRolesSchema = z.object({
  executor: RoleChoiceSchema.extend({
    source: z.enum(['config', 'task', 'chat-agent', 'override']).optional(),
    level: z.enum(['mechanical', 'judgment']).optional(),
    levelFallback: z.boolean().optional(),
  }).optional(),
  configured: RoleChoiceSchema.optional(),
  reviewer: RoleChoiceSchema.optional(),
  excluded: z.array(z.string()).optional(),
})
type RunRoles = z.infer<typeof RunRolesSchema>

function runRoles(run: { roles_json?: string | null } | null): RunRoles | null {
  if (!run?.roles_json) return null
  const parsed = parseJson(RunRolesSchema, run.roles_json)
  return parsed.ok ? parsed.data : null
}

function executorNote(run: { roles_json?: string | null } | null): TaskReportData['executor'] {
  const { executor, configured } = runRoles(run) ?? {}
  if (!executor?.source) return undefined
  const label = ({ agent, model }: z.infer<typeof RoleChoiceSchema>) =>
    model
      ? `${agent}/${model}`
      : (detectInstalledClis().find((cli) => cli.id === agent)?.label ?? agent)
  const ran = label(executor)
  if (executor.source === 'chat-agent') return { ran, reason: 'no-executor-role' }
  if (executor.levelFallback) return { ran, reason: 'no-judgment-level' }
  if (executor.source === 'task') return undefined
  if (configured && (configured.agent !== executor.agent || configured.model !== executor.model))
    return { ran, configured: label(configured), reason: 'mismatch' }
  return undefined
}

/**
 * Quién revisó, según lo que el run guardó: "mismo modelo" solo si Ejecutor y Revisor efectivos coinciden. Si el
 * Revisor no está asignado y coincide, se ofrece otro CLI instalado, sin imponerlo. Sin revisión o sin dato, nada.
 */
function reviewNote(
  root: string,
  run: { provider: string; qa_verdict: string | null; roles_json?: string | null } | null,
): TaskReportData['review'] {
  if (!run?.qa_verdict || run.qa_verdict === 'skipped') return undefined
  const { executor, reviewer } = runRoles(run) ?? {}
  if (!executor || !reviewer) return undefined
  const sameModel = executor.agent === reviewer.agent && executor.model === reviewer.model
  if (!sameModel)
    return {
      sameModel,
      // QA debe ser de otro proveedor que quien escribió; con CLIs, el agente es el proveedor.
      ...(executor.agent === reviewer.agent && executor.agent !== 'api'
        ? { sameProvider: true }
        : {}),
      reviewer:
        detectInstalledClis().find((cli) => cli.id === reviewer.agent)?.label ?? reviewer.agent,
    }
  if (loadOrcheConfig(root).roles.reviewer) return { sameModel }
  const executorCli = taskEngineForCli(run.provider)?.cliId ?? run.provider
  const health = lastKnownCliHealth()
  const alternative = detectInstalledClis().find(
    (cli) =>
      cli.installed &&
      cli.id !== executorCli &&
      !!cliChatAdapterFor(cli.id) &&
      health.get(cli.id)?.functional !== false,
  )
  return {
    sameModel,
    ...(alternative ? { alternative: { id: alternative.id, label: alternative.label } } : {}),
  }
}

/** Archivos que el run dejó fuera de su copia y siguen sucios ahora. */
function stillExcluded(root: string, run: { roles_json?: string | null } | null): number {
  const excluded = runRoles(run)?.excluded
  if (!excluded?.length) return 0
  const dirty = new Set(listDirtyFiles(root))
  return excluded.filter((file) => dirty.has(file)).length
}

function buildTaskReportData(
  root: string,
  taskId: string,
  projectId?: string | null,
): { content: string; data: TaskReportData; status: string; evidence?: string } {
  const task = loadTasks(root).tasks.find((item) => item.id === taskId)
  const status = task?.status ?? 'missing'
  if (status === 'pending' && task?.retry_reason?.startsWith(DIRTY_TREE_REASON_PREFIX)) {
    return {
      status,
      content: `✗ Task \`${taskId}\` not started · uncommitted changes in the project`,
      data: { outcome: status, dirtyFiles: listDirtyFiles(root) },
    }
  }
  const runs = listRunsByTaskId(taskId, projectId ?? null)
  // Sin identidad de proyecto, ningún run puede respaldar este reporte.
  const run = projectId ? (runs.find((item) => item.project_id === projectId) ?? null) : null
  const interrupted = status === 'failed' && task?.retry_reason === INTERRUPTED_REASON
  const evidence = run ? runRecordToRow(run) : null
  const rawCause = task?.retry_reason || evidence?.result
  const cause = rawCause ? relativeWorktreePaths(rawCause) : undefined
  const failedCheck = evidence?.checks.find((check) => check.exitCode !== 0 || check.timedOut)
  const checkOutput = failedCheck
    ? relativeWorktreePaths([failedCheck.stderr, failedCheck.stdout].filter(Boolean).join('\n'))
    : ''
  const qaReason = evidence?.qaReason ? relativeWorktreePaths(evidence.qaReason) : undefined
  const normalizedCause = cause?.replace(/\s+/g, ' ').trim()
  const normalizedQaReason = qaReason?.replace(/\s+/g, ' ').trim()
  const diagnosis =
    !interrupted &&
    (status === 'paused' ||
      status === 'failed' ||
      status === 'failed_permanent' ||
      (status === 'pending' && task?.retry_count))
      ? {
          ...(run?.failure_kind ? { kind: run.failure_kind } : {}),
          ...(cause ? { cause: bounded(cause, 2048) } : {}),
          ...(failedCheck
            ? {
                failedCheck: {
                  command: bounded(relativeWorktreePaths(failedCheck.cmd), 2048),
                  ...(checkOutput ? { output: bounded(checkOutput, 2048, true) } : {}),
                },
              }
            : {}),
          ...(qaReason && normalizedQaReason && !normalizedCause?.includes(normalizedQaReason)
            ? { qaReasons: [bounded(qaReason, 2048)] }
            : {}),
          ...(evidence?.executorReply
            ? { executorReport: bounded(relativeWorktreePaths(evidence.executorReply), 1024) }
            : {}),
          ...(run ? { runId: run.id } : {}),
        }
      : undefined
  const verifiedDone = status === 'done' && run?.status === 'done'
  const outcome = status === 'done' && !verifiedDone ? (run?.status ?? 'pending') : status
  const review = reviewNote(root, run)
  const unreviewed = verifiedDone && runUnreviewed(run)
  const executor = executorNote(run)
  const excludedFiles = stillExcluded(root, run)
  // A run that failed before routing records provider/model as 'unknown': nothing ran, so the
  // card neither names an executor nor infers an approval policy from it.
  const executed = run && run.provider !== 'unknown' ? run : null
  const providerModel = executed ? ` · ${executed.provider}/${executed.model}` : ''
  const unverifiedCount =
    evidence?.qaCriteria.filter((criterion) => criterion.unverified).length ?? 0
  const rejected = evidence?.qaCriteria.filter((criterion) => criterion.pass === false) ?? []
  const objections = rejected.map((criterion) => ({
    text: bounded(criterion.reason || criterion.text, 300),
    design: criterion.design === true,
  }))
  // A gate can object without failing any criterion.
  const typedNotes =
    verifiedDone && run?.qa_verdict === 'fail'
      ? objections.length
        ? objections
        : [{ text: bounded(run.qa_reason || 'No reason recorded', 300), design: false }]
      : []
  const notes = typedNotes.map((note) => note.text)
  const designOnly = typedNotes.length > 0 && typedNotes.every((note) => note.design)
  const headline = verifiedDone
    ? `✓ Task \`${taskId}\` done${providerModel}${unverifiedCount > 0 ? ` · ${unverifiedCount} unverified` : ''}${notes.length > 0 ? ` · ${notes.length} note${notes.length > 1 ? 's' : ''}` : ''}`
    : status === 'done'
      ? `Task \`${taskId}\` marked done in tasks.yaml · ${run ? `latest run ${run.status}${providerModel}` : 'no matching run recorded'}`
      : status === 'pending' || status === 'failed_permanent'
        ? task?.retry_count
          ? `✗ Task \`${taskId}\` failed · attempt ${task.retry_count}/${MAX_RETRIES}${providerModel}`
          : `✗ Task \`${taskId}\` pending${providerModel}`
        : `✗ Task \`${taskId}\` ${status}${providerModel}`
  const rawSummary = (status === 'done' ? run?.result : (task?.retry_reason ?? run?.result))
    ?.replace(/\s+/g, ' ')
    .trim()
  const summary =
    rawSummary && rawSummary.length > 300 ? `${rawSummary.slice(0, 299)}…` : rawSummary
  const attempt =
    (status === 'paused' || status === 'pending' || status === 'failed_permanent') &&
    task?.retry_count
      ? { attempt: task.retry_count, maxAttempts: MAX_RETRIES }
      : {}
  return {
    status,
    // The notes go first so the 6000-byte cap of the event never drops their type.
    evidence: [
      ...typedNotes.map(
        (note) => `${note.design ? 'design note' : 'note'}: ${note.text.replace(/\s+/g, ' ')}`,
      ),
      ...(evidence?.qaCriteria.flatMap((criterion) => {
        if (typeof criterion?.text !== 'string') return []
        const verdict = criterion.unverified ? 'unverified' : criterion.pass ? 'pass' : 'fail'
        const why =
          verdict === 'pass' || !criterion.reason ? '' : ` — ${bounded(criterion.reason, 300)}`
        return `${verdict}: ${bounded(criterion.text, 256)}${why}`
      }) ?? []),
    ].join('\n'),
    content: `${headline}\n\n> ${summary || 'No run was recorded.'}`,
    data: {
      outcome,
      ...(status === 'pending' ? { dirtyFiles: listDirtyFiles(root) } : {}),
      ...(interrupted ? { interrupted: true } : {}),
      ...(diagnosis && Object.keys(diagnosis).length ? { diagnosis } : {}),
      ...(executed && task?.approvalMode
        ? actionApprovalPolicy(
            task.engine ?? taskEngineForCli(executed.provider)?.engineId ?? 'single-shot',
            task.approvalMode,
          )
        : {}),
      ...attempt,
      ...(executed ? { provider: executed.provider, model: executed.model } : {}),
      ...(run ? { runId: run.id } : {}),
      ...(review ? { review } : {}),
      ...(unreviewed ? { unreviewed } : {}),
      ...(notes.length ? { notes } : {}),
      ...(designOnly ? { designOnly: true as const } : {}),
      ...(executor ? { executor } : {}),
      ...(excludedFiles ? { excludedFiles } : {}),
      summary: summary || 'No run was recorded.',
    },
  }
}

/** Launches the user is stopping: whoever settles them, the chat gets the report, not a turn that could relaunch. */
export const stoppingLaunches = new Set<string>()

/** Reclama y cierra únicamente el lanzamiento representado por esta fila. */
export function settleTaskRun(
  row: TaskRunWatchRow,
  result: NonNullable<TaskLaunchSettled>,
  appendReport: typeof appendTaskReport | null = appendTaskReport,
): void {
  try {
    db.transaction(() => {
      if (!deleteTaskRunWatch(row)) return
      if (row.launch_id) settleTaskLaunch(row.launch_id, result.outcome, result.reason)
      if (!row.session_id) return
      const report = appendReport
        ? buildTaskReportData(row.root, row.task_id, row.project_id)
        : null
      if (row.launch_id && !stoppingLaunches.has(row.launch_id) && getChatSession(row.session_id)) {
        insertChatFollowup({
          session_id: row.session_id,
          project_id: row.project_id,
          root: row.root,
          task_id: row.task_id,
          launch_id: row.launch_id,
          outcome: result.outcome,
          reason: result.reason ?? report?.data.diagnosis?.cause ?? null,
          task_status: report?.status ?? 'missing',
          evidence: bounded(
            [report?.data.summary, report?.evidence && `Acceptance criteria:\n${report.evidence}`]
              .filter(Boolean)
              .join('\n'),
            6000,
          ),
        })
      }
      if (report && appendReport) {
        appendReport(row.session_id, row.task_id, report.content, report.data)
        recheckCutAfterTask(row.session_id, row.root)
      }
    }).immediate()
    if (row.session_id) scheduleChatFollowups()
  } catch (error) {
    console.error('Could not settle task run', error)
  }
}
