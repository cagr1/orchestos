import { Check, Copy, RotateCw, Undo2, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { stopProjectTask } from '@/api/chat'
import {
  type ApprovalDecision,
  getRun,
  type PendingApproval,
  resolveRunApproval,
  revertRun,
} from '@/api/runs'
import { getConfig, saveConfig } from '@/api/settings'
import { listTaskSteps } from '@/api/tasks'
import { Button } from '@/components/ui/button'
import {
  ThinkingStep,
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader,
} from '@/components/ui/thinking-steps'
import { Tooltip } from '@/components/ui/tooltip'
import { failureKindLabels } from '@/lib/failureKind'
import { cn } from '@/lib/utils'
import type { FileDiffEntry, RunItem } from '@/types/orchestos'
import { StatusBadge } from '../common/StatusBadge'
import { type AgentActivity, agentActivityLabel, latestAgentActivity } from './agentActivity'
import { createApprovalAnswers } from './approvalAnswers'
import { PhaseRow } from './PhaseRow'
import { agentDisplayName, type PhaseEvent, phaseEvents, phaseRowItems } from './phaseItems'
import { ThreadMarkdown } from './ThreadMarkdown'
import {
  approvalBlocks,
  approvalModeNotice,
  type TaskCardData,
  type TaskCardReport,
  type TaskCardState,
  taskDetail,
  taskName,
  taskWorktreeRelativePath,
} from './taskCards'

const LABEL: Record<TaskCardState, string> = {
  paused: 'Paused',
  held: 'Ready to run',
  running: 'Running',
  failed: 'Failed',
  pending: 'Pending',
  done: 'Done',
}

const DOT: Record<TaskCardState, string> = {
  paused: 'bg-app-warning',
  held: 'bg-app-warning',
  running: 'bg-app-muted',
  failed: 'bg-app-error',
  pending: 'bg-app-muted',
  done: 'bg-app-success',
}

const TEXT: Record<TaskCardState, string> = {
  paused: 'text-app-warning',
  held: 'text-app-warning',
  running: 'text-app',
  failed: 'text-app-error',
  pending: 'text-app-muted',
  done: 'text-app-success',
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

/** Reportes viejos sin `summary`: la cita del reporte, sin el titular que repite el id. */
function reportText(report: TaskCardReport, taskId: string): string {
  const quote = report.content
    .split('\n')
    .filter((line) => line.startsWith('>'))
    .map((line) => line.replace(/^>\s?/, ''))
    .join('\n')
  return (
    quote || report.content.replace(new RegExp(`^[✓✗]\\s*Task\\s*\`?${taskId}\`?\\s*`), '').trim()
  )
}

function TaskDiff({ diff }: { diff: FileDiffEntry }) {
  return (
    <div className="rounded-card border border-app bg-app-surface overflow-hidden text-xs">
      <div className="px-3 py-2 bg-app-elevated border-b border-app flex items-center justify-between font-mono">
        <span className="text-app font-medium">{diff.filePath || diff.path}</span>
        {diff.additions !== undefined || diff.deletions !== undefined ? (
          <span className="text-emerald-400">
            <span className="[[data-diff-palette=colorblind]_&]:text-sky-400">
              +{diff.additions ?? 0}
            </span>{' '}
            <span className="[[data-diff-palette=colorblind]_&]:text-orange-400">
              -{diff.deletions ?? 0}
            </span>
          </span>
        ) : null}
      </div>
      <pre className="p-3 bg-app-bg font-mono text-xs text-app overflow-x-auto leading-relaxed">
        {diff.patch || diff.diff}
      </pre>
    </div>
  )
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
  const [activity, setActivity] = useState<AgentActivity | null>(null)
  const [now, setNow] = useState(0)
  const [phases, setPhases] = useState<PhaseEvent[]>([])
  const [roleColors, setRoleColors] = useState<Record<string, { color?: string } | null>>({})
  useEffect(() => {
    setActivity(null)
    setPhases([])
    if (card.state !== 'running' || !projectId) return
    const controller = new AbortController()
    getConfig(projectId, controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) setRoleColors(config.roleAssignments ?? {})
      })
      .catch(() => {})
    let cursor = 0
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const steps = await listTaskSteps(card.taskId, projectId, cursor, controller.signal)
        if (controller.signal.aborted) return
        for (const step of steps) cursor = Math.max(cursor, step.id)
        if (steps.some((step) => step.type === 'agent_activity'))
          setActivity(latestAgentActivity(steps))
        const added = phaseEvents(steps)
        if (added.length) setPhases((current) => [...current, ...added])
      } catch {
        // A later poll can recover from a failed request.
      }
      if (controller.signal.aborted) return
      setNow(Date.now())
      timer = setTimeout(poll, 1000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [card.state, card.taskId, projectId])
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
  const [, refreshApprovalAnswers] = useState(0)
  const approvalAnswers = useMemo(
    () =>
      createApprovalAnswers(
        async (id, decision) => {
          if (!activeRunId || !projectId) throw new Error('Missing approval run or project')
          await resolveRunApproval(activeRunId, projectId, id, decision)
        },
        () => refreshApprovalAnswers((version) => version + 1),
      ),
    [activeRunId, projectId],
  )
  const approvalIds = JSON.stringify(
    card.state === 'running' ? approvals.map((request) => request.approvalId).sort() : [],
  )
  useEffect(() => {
    approvalAnswers.sync(JSON.parse(approvalIds) as string[])
  }, [approvalAnswers, approvalIds])
  const [copied, setCopied] = useState(false)
  const reduced = useReducedMotion()
  const last = card.reports.at(-1)
  const interrupted = card.state === 'failed' && last?.interrupted === true
  const diagnosis = card.state === 'failed' && !interrupted ? last?.diagnosis : undefined
  const evidenceRunId =
    diagnosis?.runId ?? (card.state === 'paused' ? last?.diagnosis?.runId : undefined)
  const normalizedCause = diagnosis?.cause?.replace(/\s+/g, ' ').trim()
  const redundantError =
    (normalizedCause && error?.replace(/\s+/g, ' ').includes(normalizedCause)) ||
    (card.state === 'paused' &&
      error
        ?.replace(/\s+/g, ' ')
        .includes((card.retryReason ?? last?.summary ?? '').replace(/\s+/g, ' ').trim()))
  const pauseReason =
    card.state === 'paused'
      ? (card.retryReason ?? last?.summary)?.replace(/\s+/g, ' ').trim()
      : undefined
  const earlier = card.reports.slice(0, -1)
  const name = taskName(card.description)
  const detail = taskDetail(card.description)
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

  const answerApproval = async (approvalId: string, decision: ApprovalDecision) => {
    if (!activeRunId || !projectId) return
    await approvalAnswers.submit(approvalId, decision)
  }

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

  const copyId = async () => {
    await navigator.clipboard.writeText(card.taskId)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div
      data-task-id={card.taskId}
      data-task-state={card.state}
      className="mt-3 flex flex-col gap-2 whitespace-normal rounded-card border border-app bg-app-surface p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <span data-task-name className="text-sm font-semibold text-app">
          {name}
        </span>
        {card.taskId ? (
          <Tooltip content={card.taskId}>
            <Button
              variant="ghost"
              size="compact"
              aria-label="Copy task id"
              leadingIcon={copied ? Check : Copy}
              onClick={() => void copyId()}
            >
              {null}
            </Button>
          </Tooltip>
        ) : (
          <Button
            variant="ghost"
            size="compact"
            aria-label="Copy task id"
            leadingIcon={copied ? Check : Copy}
            onClick={() => void copyId()}
          >
            {null}
          </Button>
        )}
      </div>
      {approvalModeNotice(last) && (
        <p className="text-xs text-app-muted">{approvalModeNotice(last)}</p>
      )}
      {detail && <p className="line-clamp-3 text-xs text-app-muted">{detail}</p>}
      <div className="flex items-center gap-2 text-xs">
        <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', DOT[card.state])} />
        <span
          data-task-state-label
          className={cn(
            'font-medium',
            activityLabel ? 'text-app-muted tabular-nums' : TEXT[card.state],
            !activityLabel &&
              card.state === 'running' &&
              'shimmer-text motion-reduce:animate-none!',
          )}
        >
          {activityLabel ?? (interrupted ? 'Interrupted' : LABEL[card.state])}
        </span>
        {attempt && <span className="text-app-muted">{attempt}</span>}
      </div>
      {phaseItems && <PhaseRow items={phaseItems} />}
      <motion.div
        key={card.state}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduced ? 0 : 0.15 }}
        className="flex flex-col gap-2"
      >
        {interrupted && (
          <p className="text-xs text-app-muted">The task runner stopped before it finished</p>
        )}
        {diagnosis && (
          <div data-task-diagnosis className="space-y-2 text-xs text-app-muted">
            {diagnosis.kind && (
              <span data-failure-kind={diagnosis.kind}>
                <StatusBadge status="failed" label={failureKindLabels[diagnosis.kind]} />
              </span>
            )}
            {diagnosis.cause && (
              <p className="whitespace-pre-wrap break-words text-app-error">
                {diagnosis.failedCheck ? diagnosis.cause.split('\n')[0] : diagnosis.cause}
              </p>
            )}
            {diagnosis.failedCheck && (
              <div className="space-y-1">
                {!diagnosis.cause && (
                  <div className="font-mono break-words text-app">
                    {diagnosis.failedCheck.command}
                  </div>
                )}
                {diagnosis.failedCheck.output &&
                  (diagnosis.failedCheck.output.split('\n').length > 12 ? (
                    <details>
                      <summary className="cursor-pointer">Check output</summary>
                      <pre className="p-3 bg-app-bg font-mono text-xs overflow-x-auto whitespace-pre-wrap break-words">
                        {diagnosis.failedCheck.output}
                      </pre>
                    </details>
                  ) : (
                    <pre className="p-3 bg-app-bg font-mono text-xs overflow-x-auto whitespace-pre-wrap break-words">
                      {diagnosis.failedCheck.output}
                    </pre>
                  ))}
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
            {evidenceRunId && onViewEvidence && (
              <Button variant="ghost" disabled={busy} onClick={() => onViewEvidence(evidenceRunId)}>
                View evidence
              </Button>
            )}
          </div>
        )}
        {pauseReason && <p className="truncate text-xs text-app-muted">{pauseReason}</p>}
        {last &&
          card.state !== 'paused' &&
          !interrupted &&
          !diagnosis &&
          (last.summary ? (
            <p className="text-xs text-app-muted">{last.summary}</p>
          ) : (
            <div className="text-xs text-app-muted">
              <ThreadMarkdown text={reportText(last, card.taskId)} streaming={false} />
            </div>
          ))}
        {last?.executor && (
          <p className="text-xs text-app-muted">
            {last.executor.reason === 'no-executor-role'
              ? `No Executor role${last.model ? '' : ` · ${last.executor.ran}`}`
              : last.executor.reason === 'no-judgment-level'
                ? `No Judgment level${last.model ? '' : ` · ${last.executor.ran}`}`
                : `Configured ${last.executor.configured}`}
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
        {card.state === 'running' &&
          activeRunId &&
          approvalBlocks(approvals).map((request) => (
            <div key={request.approvalId} data-task-approval className="flex flex-col gap-2">
              <span className="text-xs font-medium text-app">{request.label}</span>
              {request.kind === 'command' ? (
                <>
                  <pre className="p-3 bg-app-bg font-mono text-xs text-app overflow-x-auto leading-relaxed">
                    {request.detail.command}
                  </pre>
                  {request.detail.cwd && (
                    <div className="font-mono text-xs text-app-muted">{request.detail.cwd}</div>
                  )}
                </>
              ) : (
                <>
                  {request.files.length > 0 &&
                    (!request.detail.diff || request.files.length > 1) && (
                      <div className="font-mono text-xs text-app-muted">
                        {request.files.map((file) => (
                          <div key={file}>{taskWorktreeRelativePath(file)}</div>
                        ))}
                      </div>
                    )}
                  {request.detail.diff && (
                    <TaskDiff
                      diff={{
                        status: 'modified',
                        filePath:
                          request.files.length > 1
                            ? `${request.files.length} files`
                            : taskWorktreeRelativePath(request.files[0] ?? ''),
                        patch: request.detail.diff,
                      }}
                    />
                  )}
                </>
              )}
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="primary"
                  leadingIcon={Check}
                  disabled={approvalAnswers.disabled(request.approvalId)}
                  onClick={() => void answerApproval(request.approvalId, 'approve')}
                >
                  Approve
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={X}
                  disabled={approvalAnswers.disabled(request.approvalId)}
                  onClick={() => void answerApproval(request.approvalId, 'reject')}
                >
                  Reject
                </Button>
                <Button
                  variant="secondary"
                  disabled={approvalAnswers.disabled(request.approvalId)}
                  onClick={() => void answerApproval(request.approvalId, 'approve-always')}
                >
                  Always approve in this task
                </Button>
              </div>
            </div>
          ))}
        {approvalAnswers.error && (
          <div role="alert" className="text-xs text-app-error">
            {approvalAnswers.error}
          </div>
        )}
        {card.state === 'running' && (
          <div className="flex items-center gap-2 pt-1">
            <Button variant="secondary" disabled={busy} onClick={() => void stop()}>
              Stop
            </Button>
          </div>
        )}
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
        {(interrupted || card.state === 'failed' || card.state === 'paused') && (
          <div className="flex items-center gap-2 pt-1">
            <Button variant="primary" leadingIcon={RotateCw} disabled={busy} onClick={onRetry}>
              {interrupted || card.state === 'paused' || card.resume ? 'Resume' : 'Retry'}
            </Button>
            {(card.state === 'failed' || card.state === 'paused') && card.resume && (
              <Button variant="secondary" leadingIcon={Check} disabled={busy} onClick={onApply}>
                Apply
              </Button>
            )}
            {card.state === 'paused' && evidenceRunId && onViewEvidence && (
              <Button variant="ghost" disabled={busy} onClick={() => onViewEvidence(evidenceRunId)}>
                View evidence
              </Button>
            )}
          </div>
        )}
      </motion.div>
      {earlier.length > 0 && (
        <ThinkingSteps defaultOpen={false} className="-mx-3" data-task-earlier>
          <ThinkingStepsHeader>
            {earlier.length} earlier {earlier.length === 1 ? 'attempt' : 'attempts'}
          </ThinkingStepsHeader>
          <ThinkingStepsContent className="[&_span]:whitespace-pre-wrap [&_span]:break-words [&_span]:font-normal [&_span]:text-muted-foreground">
            {earlier.map((report, idx) => (
              <ThinkingStep
                key={report.messageId}
                label={earlierLine(report)}
                status="complete"
                showIcon={false}
                isLast={idx === earlier.length - 1}
              />
            ))}
          </ThinkingStepsContent>
        </ThinkingSteps>
      )}
    </div>
  )
}
