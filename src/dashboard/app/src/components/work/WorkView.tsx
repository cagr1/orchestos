import { Activity, Kanban, ListChecks } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getRun } from '../../api/runs'
import type { RunItem } from '../../types/orchestos'
import type { WorkTabView } from '../dev/session-tabs'
import { RunsEvidenceView } from '../runs/RunsEvidenceView'
import { PlanDocView } from './PlanDocView'
import { TasksView, type TasksViewProps } from './TasksView'

const VIEWS = [
  { id: 'tasks', label: 'Tasks', icon: Kanban },
  { id: 'runs', label: 'Runs', icon: Activity },
  { id: 'plan', label: 'PLAN.md', icon: ListChecks },
] as const

export function WorkView({
  view,
  onSelectView,
  runId,
  runsLoading,
  runsError,
  onViewRun,
  ...tasksProps
}: Omit<TasksViewProps, 'onViewRun'> & {
  view: WorkTabView
  onSelectView: (view: WorkTabView) => void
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
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-6 pt-3">
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            data-work-tab={id}
            aria-pressed={view === id}
            onClick={() => onSelectView(id)}
            className={`inline-flex h-7 shrink-0 items-center gap-2 rounded-control px-2 text-[12.5px] font-medium transition-colors ${
              view === id
                ? 'bg-app-elevated text-app'
                : 'text-app-muted hover:bg-app-elevated hover:text-app'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {view === 'tasks' ? (
          <TasksView {...tasksProps} onViewRun={(run) => onViewRun(run.id)} />
        ) : view === 'runs' && runsLoading && !runsError && !runId ? (
          <p role="status" className="px-6 py-4 text-xs text-app-muted">
            Loading…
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
