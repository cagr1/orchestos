import { useEffect, useState } from 'react'
import { getRun } from '../../api/runs'
import { t } from '../../i18n'
import type { RunItem } from '../../types/orchestos'
import { RunsEvidenceView } from '../runs/RunsEvidenceView'
import { PlanDocView } from './PlanDocView'
import { TasksView, type TasksViewProps } from './TasksView'
import type { WorkTabView } from './work-views'

export function WorkView({
  view,
  runId,
  runsLoading,
  runsError,
  onViewRun,
  ...tasksProps
}: Omit<TasksViewProps, 'onViewRun'> & {
  view: WorkTabView
  runId?: string
  runsLoading: boolean
  runsError?: string | null
  onViewRun: (runId: string) => void
}) {
  const { projectId, runs, tasks } = tasksProps
  // Un run pedido puede no estar en la página de runs recientes.
  const [fetched, setFetched] = useState<RunItem>()
  const [fetchError, setFetchError] = useState('')
  const listed = runs.some((run) => run.id === runId)
  useEffect(() => {
    setFetchError('')
    if (!runId || listed) return
    let disposed = false
    void getRun(runId, projectId).then(
      (run) => {
        if (!disposed) setFetched(run)
      },
      (cause: unknown) => {
        if (!disposed) setFetchError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      disposed = true
    }
  }, [runId, projectId, listed])

  return (
    <div data-work-view className="flex min-h-0 flex-1 flex-col text-app">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {view === 'tasks' ? (
          <TasksView {...tasksProps} onViewRun={(run) => onViewRun(run.id)} />
        ) : view === 'runs' && runsLoading && !runsError && !runId ? (
          <p role="status" className="px-6 py-4 text-xs text-app-muted">
            {t('Loading…')}
          </p>
        ) : view === 'runs' ? (
          <>
            {fetchError && !listed && (
              <p className="px-6 pt-3 text-xs text-app-error" role="alert">
                {fetchError}
              </p>
            )}
            <RunsEvidenceView
              runs={fetched && fetched.id === runId && !listed ? [...runs, fetched] : runs}
              error={runsError}
              tasks={tasks}
              initialRunId={runId}
            />
          </>
        ) : (
          <PlanDocView projectId={projectId} />
        )}
      </div>
    </div>
  )
}
