import { Check, CircleAlert, Copy, RotateCw, Undo2, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { stopProjectTask } from '@/api/chat'
import { getRun, type PendingApproval, revertRun } from '@/api/runs'
import { saveConfig } from '@/api/settings'
import { Button } from '@/components/ui/button'
import {
  ThinkingStep,
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader,
} from '@/components/ui/thinking-steps'
import { Tooltip } from '@/components/ui/tooltip'
import { failureKindLabels } from '@/lib/failureKind'
import { roleColor, roleColorVar } from '@/lib/roleColors'
import { taskReason } from '@/lib/taskReason'
import { cn } from '@/lib/utils'
import type { RunItem } from '@/types/orchestos'
import { StatusBadge } from '../common/StatusBadge'
import { ActivityGlyph } from './ActivityGlyph'
import { ApprovalRequests, TaskDiff } from './ApprovalRequests'
import { agentActivityLabel } from './agentActivity'
import { liveAgentLabel } from './LiveAgentsStrip'
import { PhaseRow } from './PhaseRow'
import { agentDisplayName, phaseRowItems } from './phaseItems'
import { TaskSpend } from './TaskSpend'
import { ThreadMarkdown } from './ThreadMarkdown'
import {
  approvalModeNotice,
  reportText,
  type TaskCardData,
  type TaskCardReport,
  type TaskCardState,
  taskCopyText,
  taskFailure,
  taskHeading,
} from './taskCards'
import { formatElapsed, parseDbTime } from './thinking'
import { useTaskLiveActivity } from './useTaskLiveActivity'

const LABEL: Record<TaskCardState, string> = {
  paused: 'Paused',
  held: 'Ready to run',
  queued: 'Queued',
  running: 'Running',
  failed: 'Failed',
  pending: 'Pending',
  done: 'Done',
  unknown: 'Checking…',
}

const DOT: Record<TaskCardState, string> = {
  paused: 'bg-app-warning',
  held: 'bg-app-warning',
  queued: 'bg-app-muted',
  running: 'bg-app-muted',
  failed: 'bg-app-error',
  pending: 'bg-app-muted',
  done: 'bg-app-success',
  unknown: 'bg-app-muted',
}

const TEXT: Record<TaskCardState, string> = {
  paused: 'text-app-warning',
  held: 'text-app-warning',
  queued: 'text-app-muted',
  running: 'text-app',
  failed: 'text-app-error',
  pending: 'text-app-muted',
  done: 'text-app-success',
  unknown: 'text-app-muted',
}

function attemptLine(report?: TaskCardReport): string | null {
  if (!report) return null
  const parts = [
    report.attempt !== undefined
      ? `Attempt ${report.attempt}${report.maxAttempts ? `/${report.maxAttempts}` : ''}`
      : null,
    report.model ?? null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

function earlierLine(report: TaskCardReport): string {
  const detail = report.summary ?? report.content.split('\n').find((line) => line.startsWith('> '))
  return [LABEL[report.state], attemptLine(report), detail?.replace(/^>\s*/, '')]
    .filter(Boolean)
    .join(' · ')
}

const integrityLabels: Record<string, string> = {
  'reexport-shell': 'Re-export only',
  'minified-line': 'Minified line',
  'test-tamper': 'Tests weakened',
  'check-tamper': 'Checks changed',
}

function integrityNotice(json?: string | null): string | undefined {
  if (!json) return
  try {
    const signals: unknown = JSON.parse(json)
    if (!Array.isArray(signals) || !signals.length) return
    const [first] = signals
    if (typeof first?.kind !== 'string' || typeof first.path !== 'string') return
    const extra = signals.length > 1 ? ` +${signals.length - 1}` : ''
    return `${integrityLabels[first.kind] ?? first.kind} · ${first.path}${extra}`
  } catch {
    return
  }
}

export function TaskRunDiff({ codes, run }: { codes?: boolean | null; run: RunItem }) {
  if (codes === false || run.fileDiffs.length === 0) return null
  return (
    <details data-task-diff>
      <summary className="cursor-pointer text-xs text-app-muted">
        {run.fileDiffs.length} {run.fileDiffs.length === 1 ? 'file' : 'files'} +
        {run.fileDiffs.reduce((sum, diff) => sum + (diff.additions ?? 0), 0)} −
        {run.fileDiffs.reduce((sum, diff) => sum + (diff.deletions ?? 0), 0)} · View diff
      </summary>
      <div className="mt-2 space-y-3">
        {run.fileDiffs.map((diff) => (
          <TaskDiff key={diff.filePath || diff.path} diff={diff} />
        ))}
      </div>
    </details>
  )
}

interface TaskCardProps {
  codes?: boolean | null
  activeRunId?: string | null
  approvals?: PendingApproval[]
  card: TaskCardData
  error?: string
  busy?: boolean
  onApprove?: () => void
  onReject?: () => void
  onViewEvidence?: (runId: string) => void
  onApply?: () => void
  onRetry?: () => void
  onCommit?: (files: string[]) => void
  projectId?: string | null
  /** False while the Solo/Team card already offers the other reviewer (each choice once). */
  offerReviewer?: boolean
}

export function TaskCard({
  codes,
  card,
  activeRunId,
  approvals = [],
  error,
  busy: actionBusy,
  onApprove,
  onReject,
  onRetry,
  onApply,
  onViewEvidence,
  onCommit,
  projectId,
  offerReviewer = true,
}: TaskCardProps) {
  const { activity, phases, roleColors, now } = useTaskLiveActivity(
    card.taskId,
    projectId,
    card.state === 'running',
  )
  const activityLabel = card.state === 'running' ? agentActivityLabel(activity, now) : undefined
  const phaseItems =
    card.state === 'running' ? phaseRowItems(phases, agentDisplayName, roleColors) : null
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState('')
  const busy = actionBusy || stopping
  const stop = async () => {
    setStopping(true)
    setStopError('')
    try {
      await stopProjectTask(card.taskId, projectId)
    } catch (error) {
      setStopError(error instanceof Error ? error.message : String(error))
    } finally {
      setStopping(false)
    }
  }
  const [reviewerSet, setReviewerSet] = useState(false)
  const [reviewerError, setReviewerError] = useState('')
  const [copied, setCopied] = useState<'task' | 'id' | null>(null)
  const reduced = useReducedMotion()
  const last = card.reports.at(-1)
  const interrupted = card.state === 'failed' && last?.interrupted === true
  const diagnosis = card.state === 'failed' && !interrupted ? last?.diagnosis : undefined
  const evidenceRunId =
    diagnosis?.runId ?? (card.state === 'paused' ? last?.diagnosis?.runId : undefined)
  const failure = card.state === 'failed' || card.state === 'paused' ? taskFailure(card) : null
  const pauseKind =
    card.state === 'paused' ? (last?.diagnosis?.kind ?? card.failureKind) : undefined
  const pauseReason =
    card.state === 'paused'
      ? (card.retryReason ?? last?.summary)?.replace(/\s+/g, ' ').trim()
      : undefined
  const repeated = !!pauseReason?.startsWith('Stopped: ')
  const sentence = repeated
    ? undefined
    : card.state === 'failed' && !interrupted
      ? failure?.sentence
      : pauseKind || failure?.cause.includes('Cannot snapshot working tree')
        ? failure?.sentence
        : undefined
  // Sin una frase llana, una tarea en pausa conserva su motivo en una línea.
  const visibleReason = sentence ? undefined : pauseReason
  const motive =
    (card.state === 'failed' && !interrupted) || card.state === 'paused'
      ? taskReason({
          retryReason:
            card.retryReason || diagnosis?.cause || (repeated ? pauseReason : last?.summary),
        })
      : ''
  const redundantError = !!visibleReason && !!error?.replace(/\s+/g, ' ').includes(visibleReason)
  const rawCause = diagnosis?.cause?.replaceAll('unknown/unknown', '').trim()
  const report =
    last && !diagnosis && !interrupted && !visibleReason
      ? (last.summary ?? reportText(last, card.taskId)).replaceAll('unknown/unknown', '')
      : ''
  const executorNotice = last?.executor
    ? last.executor.reason === 'no-executor-role'
      ? `No Executor role${last.model ? '' : ` · ${last.executor.ran}`}`
      : last.executor.reason === 'no-judgment-level'
        ? `No Judgment level${last.model ? '' : ` · ${last.executor.ran}`}`
        : `Configured ${last.executor.configured}`
    : undefined
  const phase = card.state === 'running' && phases.length ? liveAgentLabel(phases) : null
  const startedMs =
    card.state === 'running' && card.startedAt ? parseDbTime(card.startedAt) : Number.NaN
  const elapsed = now && Number.isFinite(startedMs) ? formatElapsed(now - startedMs) : undefined
  const recent = card.state === 'running' && !!activity && now - activity.lastActivity < 10_000
  const liveLine =
    card.state === 'running'
      ? [phaseItems ? undefined : phase?.label, activityLabel].filter(Boolean).join(' · ') ||
        undefined
      : undefined
  const fullAccess = approvalModeNotice(last)
  const earlier = card.reports.slice(0, -1)
  const { name } = taskHeading(card)
  const unreviewed = card.state === 'done' && !!last?.unreviewed
  const notes = (card.state === 'done' && last?.notes) || []
  const attention = unreviewed || (notes.length > 0 && !last?.designOnly)
  const attempt = attemptLine(last)
  const dirtyFiles = card.state === 'pending' ? (last?.dirtyFiles ?? []) : []
  const uncommittedCount = dirtyFiles.length || (last?.excludedFiles ?? 0)
  const [run, setRun] = useState<RunItem | null>(null)
  const [undoConfirm, setUndoConfirm] = useState(false)
  const [undoBusy, setUndoBusy] = useState(false)
  const [undoError, setUndoError] = useState('')
  const [undoFiles, setUndoFiles] = useState<string[]>([])
  const runId = card.state === 'done' ? last?.runId : null
  const warning = run?.id === runId ? integrityNotice(run?.integrity_json) : undefined

  useEffect(() => {
    if (!runId || !projectId) return
    let current = true
    void getRun(runId, projectId)
      .then((result) => {
        if (current) setRun(result)
      })
      .catch((cause: unknown) => {
        if (current) setUndoError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      current = false
    }
  }, [runId, projectId])

  const undo = async () => {
    if (!runId || !projectId) return
    setUndoBusy(true)
    setUndoError('')
    setUndoFiles([])
    try {
      const result = await revertRun(runId, projectId)
      setRun((current) => (current ? { ...current, revertedSha: result.revertedSha } : current))
      setUndoConfirm(false)
    } catch (cause) {
      const error = cause as Error & {
        status?: number
        dirtyFiles?: string[]
        conflictFiles?: string[]
        residualFiles?: string[]
      }
      setUndoError(error.message)
      setUndoFiles(
        error.residualFiles?.length
          ? error.residualFiles
          : error.status === 409
            ? (error.dirtyFiles ?? error.conflictFiles ?? [])
            : [],
      )
    } finally {
      setUndoBusy(false)
    }
  }

  const assignReviewer = async (cliId: string) => {
    setReviewerError('')
    try {
      await saveConfig(
        { roleAssignments: { reviewer: { agent: cliId, model: '' } } },
        projectId ?? undefined,
      )
      setReviewerSet(true)
    } catch (cause) {
      setReviewerError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const copy = async (what: 'task' | 'id') => {
    await navigator.clipboard.writeText(what === 'id' ? card.taskId : taskCopyText(card))
    setCopied(what)
    window.setTimeout(() => setCopied(null), 1500)
  }

  const stateLabel =
    liveLine ??
    (card.waitingFor
      ? `${card.waitingFor.blocked ? 'Blocked by' : 'Waiting for'} ${card.waitingFor.name}`
      : interrupted
        ? 'Interrupted'
        : sentence
          ? sentence
          : unreviewed
            ? 'Done · not reviewed'
            : notes.length
              ? `Done · ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`
              : LABEL[card.state])
  const resumable = card.state === 'failed' || card.state === 'paused'

  return (
    <div
      data-task-card
      data-task-id={card.taskId}
      data-task-state={card.state}
      className="mt-3 flex flex-col gap-2 whitespace-normal rounded-card border border-app bg-app-card p-4"
    >
      <div className="flex items-center gap-2">
        <span
          data-task-name
          title={name}
          className="min-w-0 flex-1 truncate text-sm font-semibold text-app"
        >
          {name}
        </span>
        {fullAccess && (
          <Tooltip content={fullAccess}>
            <span className="shrink-0 text-xs text-app-muted">Full access</span>
          </Tooltip>
        )}
        <Tooltip content="Copy">
          <Button
            variant="ghost"
            size="compact"
            aria-label="Copy"
            leadingIcon={copied === 'task' ? Check : Copy}
            onClick={() => void copy('task')}
          >
            {null}
          </Button>
        </Tooltip>
        {card.state === 'running' && (
          <Button variant="secondary" disabled={busy} onClick={() => void stop()}>
            Stop
          </Button>
        )}
        {resumable && (
          <Button variant="primary" leadingIcon={RotateCw} disabled={busy} onClick={onRetry}>
            {interrupted || card.state === 'paused' || card.resume ? 'Resume' : 'Retry'}
          </Button>
        )}
        {resumable && card.resume && (
          <Button variant="secondary" leadingIcon={Check} disabled={busy} onClick={onApply}>
            Apply
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs">
        {!['running', 'done', 'failed'].includes(card.state) && (
          <span
            aria-hidden="true"
            className={cn(
              'h-2 w-2 flex-shrink-0 rounded-full',
              attention || card.waitingFor?.blocked ? 'bg-app-warning' : DOT[card.state],
            )}
          />
        )}
        {card.state === 'running' && (
          <ActivityGlyph verb="Working" animate={reduced === false && recent} />
        )}
        <AnimatePresence initial={false}>
          {(card.state === 'done' || card.state === 'failed') && (
            <motion.span
              key={card.state}
              data-task-result={card.state}
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className={cn('flex shrink-0', attention ? 'text-app-warning' : TEXT[card.state])}
            >
              {card.state === 'done' && !attention ? (
                <Check aria-hidden="true" className="size-3.5" />
              ) : (
                <CircleAlert aria-hidden="true" className="size-3.5" />
              )}
            </motion.span>
          )}
        </AnimatePresence>
        <motion.span
          animate={{ opacity: recent && reduced === false ? [1, 0.55, 1] : 1 }}
          transition={
            recent && reduced === false
              ? { duration: 1.6, ease: 'easeInOut', repeat: Infinity }
              : { duration: 0.12 }
          }
          data-pulse={recent && reduced === false ? '' : undefined}
          data-task-state-label
          style={
            phase?.role ? { color: roleColorVar(roleColor(phase.role, roleColors)) } : undefined
          }
          className={cn(
            'truncate font-medium tabular-nums',
            attention || card.waitingFor?.blocked ? 'text-app-warning' : TEXT[card.state],
          )}
        >
          {stateLabel}
        </motion.span>
        {elapsed && <span className="text-app-muted tabular-nums">{elapsed}</span>}
      </div>
      {phaseItems && <PhaseRow items={phaseItems} />}
      <motion.div
        key={card.state}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduced ? 0 : 0.15 }}
        className="flex flex-col gap-2 empty:hidden"
      >
        {interrupted && (
          <p className="text-xs text-app-muted">The task runner stopped before it finished</p>
        )}
        {motive && motive !== sentence && (
          <p data-task-reason className="break-words text-xs text-app-muted">
            {motive}
          </p>
        )}
        {evidenceRunId && onViewEvidence && (
          <Button
            variant="ghost"
            size="compact"
            className="-ml-3 self-start"
            disabled={busy}
            onClick={() => onViewEvidence(evidenceRunId)}
          >
            View evidence
          </Button>
        )}
        {notes.length > 0 && (
          <p data-task-note className="whitespace-pre-line text-xs text-app-muted">
            {notes.join('\n')}
          </p>
        )}
        {card.state === 'done' && last?.review && !reviewerSet && (
          <div className="flex items-center gap-2 text-xs text-app-muted">
            <span>
              {last.review.sameModel
                ? 'Reviewed by the same model'
                : `Reviewed by ${last.review.reviewer ?? 'another agent'}${last.review.sameProvider ? ' · same provider' : ''}`}
            </span>
            {offerReviewer && last.review.alternative && (
              <Button
                variant="ghost"
                size="compact"
                onClick={() => void assignReviewer(last.review?.alternative?.id ?? '')}
              >
                Use {last.review.alternative.label}
              </Button>
            )}
          </div>
        )}
        {reviewerSet && <p className="text-xs text-app-muted">Reviewer set</p>}
        {reviewerError && (
          <div role="alert" className="text-xs text-app-error">
            {reviewerError}
          </div>
        )}
        {uncommittedCount > 0 && (
          <p className="text-xs text-app-muted">
            {uncommittedCount} uncommitted {uncommittedCount === 1 ? 'file' : 'files'} not included
          </p>
        )}
        {error && !redundantError && (
          <div role="alert" className="text-xs text-app-error">
            {error}
          </div>
        )}
        {warning && <p className="truncate text-xs text-app-muted">{warning}</p>}
        {runId && run && <TaskRunDiff codes={codes} run={run} />}
        {card.spend && <TaskSpend attempts={card.spend} />}
        {run?.revertedSha ? (
          <span data-task-undone className="text-xs text-app-muted">
            Undone · {run.revertedSha.slice(0, 7)}
          </span>
        ) : run?.commitSha ? (
          <div data-task-undo className="flex items-center gap-2 pt-1">
            {undoConfirm ? (
              <>
                <Button
                  variant="secondary"
                  leadingIcon={Undo2}
                  disabled={undoBusy}
                  onClick={() => void undo()}
                >
                  {undoBusy ? 'Undoing…' : 'Confirm undo'}
                </Button>
                <Button variant="ghost" disabled={undoBusy} onClick={() => setUndoConfirm(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="secondary" leadingIcon={Undo2} onClick={() => setUndoConfirm(true)}>
                Undo
              </Button>
            )}
          </div>
        ) : null}
        {undoError && (
          <div role="alert" className="text-xs text-app-error">
            {undoError}
          </div>
        )}
        {undoFiles.length > 0 && (
          <div className="font-mono text-xs text-app-muted">
            {undoFiles.map((file) => (
              <div key={file}>{file}</div>
            ))}
          </div>
        )}
        <ApprovalRequests
          approvals={card.state === 'running' && activeRunId ? approvals : []}
          runId={activeRunId}
          projectId={projectId}
          allowAlways
        />
        {stopError && (
          <div role="alert" className="text-xs text-app-error">
            {stopError}
          </div>
        )}
        {card.state === 'held' && (
          <div className="flex items-center gap-2 pt-1">
            <Button variant="primary" leadingIcon={Check} onClick={onApprove}>
              Approve & Run
            </Button>
            <Button variant="secondary" leadingIcon={X} onClick={onReject}>
              Reject
            </Button>
          </div>
        )}
        {card.state === 'pending' && (
          <div className="flex items-center gap-2 pt-1">
            <Button variant="primary" leadingIcon={Check} disabled={busy} onClick={onRetry}>
              Run
            </Button>
            {dirtyFiles.length > 0 && (
              <Button variant="secondary" disabled={busy} onClick={() => onCommit?.(dirtyFiles)}>
                Commit & Run
              </Button>
            )}
          </div>
        )}
      </motion.div>
      <details data-task-details>
        <summary className="cursor-pointer text-xs text-app-muted">Details</summary>
        <div className="mt-2 space-y-2 text-xs text-app-muted">
          {card.description && (
            <p className="whitespace-pre-wrap break-words">{card.description}</p>
          )}
          {attempt && <p>{attempt}</p>}
          {report &&
            (last?.summary ? (
              <p className="whitespace-pre-wrap break-words">{report}</p>
            ) : (
              <ThreadMarkdown text={report} streaming={false} />
            ))}
          {pauseReason &&
            pauseReason !== motive &&
            !rawCause?.replace(/\s+/g, ' ').includes(pauseReason) &&
            !report && <p className="whitespace-pre-wrap break-words">{pauseReason}</p>}
          {failure?.cause &&
            card.state === 'failed' &&
            !diagnosis?.cause &&
            !report &&
            !interrupted && <p className="whitespace-pre-wrap break-words">{failure.cause}</p>}
          {diagnosis && (
            <div data-task-diagnosis className="space-y-2">
              {diagnosis.kind && (
                <span data-failure-kind={diagnosis.kind}>
                  <StatusBadge status="failed" label={failureKindLabels[diagnosis.kind]} />
                </span>
              )}
              {rawCause && <p className="whitespace-pre-wrap break-words">{rawCause}</p>}
              {diagnosis.failedCheck && (
                <div className="space-y-1">
                  <div className="font-mono break-words text-app">
                    {diagnosis.failedCheck.command}
                  </div>
                  {diagnosis.failedCheck.output && (
                    <pre className="max-h-64 overflow-auto p-3 bg-app-bg font-mono text-xs whitespace-pre-wrap break-words">
                      {diagnosis.failedCheck.output}
                    </pre>
                  )}
                </div>
              )}
              {diagnosis.qaReasons?.map((reason) => (
                <p key={reason} className="whitespace-pre-wrap break-words">
                  QA: {reason}
                </p>
              ))}
              {diagnosis.executorReport && (
                <div>
                  <p>Executor report (not verified)</p>
                  <pre className="font-mono whitespace-pre-wrap break-words">
                    {diagnosis.executorReport}
                  </pre>
                </div>
              )}
            </div>
          )}
          {executorNotice && <p>{executorNotice}</p>}
          {earlier.length > 0 && (
            <ThinkingSteps defaultOpen={false} className="-mx-3" data-task-earlier>
              <ThinkingStepsHeader>
                {earlier.length} earlier {earlier.length === 1 ? 'attempt' : 'attempts'}
              </ThinkingStepsHeader>
              <ThinkingStepsContent className="[&_span]:whitespace-pre-wrap [&_span]:break-words [&_span]:font-normal [&_span]:text-muted-foreground">
                {earlier.map((item, idx) => (
                  <ThinkingStep
                    key={item.messageId}
                    label={earlierLine(item)}
                    status="complete"
                    showIcon={false}
                    isLast={idx === earlier.length - 1}
                  />
                ))}
              </ThinkingStepsContent>
            </ThinkingSteps>
          )}
          {card.taskId && (
            <div className="flex items-center gap-2">
              <span className="font-mono break-all">{card.taskId}</span>
              <Tooltip content={card.taskId}>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label="Copy task id"
                  leadingIcon={copied === 'id' ? Check : Copy}
                  onClick={() => void copy('id')}
                >
                  {null}
                </Button>
              </Tooltip>
            </div>
          )}
        </div>
      </details>
    </div>
  )
}
