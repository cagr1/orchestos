import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { type PendingApproval, resolveRunApproval } from '@/api/runs'
import { Button } from '@/components/ui/button'
import type { FileDiffEntry } from '@/types/orchestos'
import { t } from '../../i18n'
import { createApprovalAnswers } from './approvalAnswers'
import { approvalBlocks, taskWorktreeRelativePath } from './taskCards'

export function TaskDiff({ diff }: { diff: FileDiffEntry }) {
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

/** The pending requests of one run, the same in a task card and in a Dev turn. */
export function ApprovalRequests({
  approvals,
  runId,
  projectId,
  allowAlways = false,
}: {
  approvals: PendingApproval[]
  runId?: string | null
  projectId?: string | null
  allowAlways?: boolean
}) {
  const [, refresh] = useState(0)
  const approvalAnswers = useMemo(
    () =>
      createApprovalAnswers(
        async (id, decision) => {
          if (!runId || !projectId) throw new Error(t('Missing approval run or project'))
          await resolveRunApproval(runId, projectId, id, decision)
        },
        () => refresh((version) => version + 1),
      ),
    [runId, projectId],
  )
  const approvalIds = JSON.stringify(approvals.map((request) => request.approvalId).sort())
  useEffect(() => {
    approvalAnswers.sync(JSON.parse(approvalIds) as string[])
  }, [approvalAnswers, approvalIds])
  return (
    <>
      {approvalBlocks(approvals).map((request) => (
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
              {request.files.length > 0 && (!request.detail.diff || request.files.length > 1) && (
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
              onClick={() => void approvalAnswers.submit(request.approvalId, 'approve')}
            >
              {t('Approve')}
            </Button>
            <Button
              variant="secondary"
              leadingIcon={X}
              disabled={approvalAnswers.disabled(request.approvalId)}
              onClick={() => void approvalAnswers.submit(request.approvalId, 'reject')}
            >
              {t('Reject')}
            </Button>
            {allowAlways && (
              <Button
                variant="secondary"
                disabled={approvalAnswers.disabled(request.approvalId)}
                onClick={() => void approvalAnswers.submit(request.approvalId, 'approve-always')}
              >
                {t('Always approve in this task')}
              </Button>
            )}
          </div>
        </div>
      ))}
      {approvalAnswers.error && (
        <div role="alert" className="text-xs text-app-error">
          {approvalAnswers.error}
        </div>
      )}
    </>
  )
}
