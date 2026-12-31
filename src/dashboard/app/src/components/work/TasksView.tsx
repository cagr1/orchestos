import { Kanban, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { isTaskRunnable } from '../../api/tasks'
import { t, tn } from '../../i18n'
import { relativeTime } from '../../lib/relativeTime'
import { taskReason } from '../../lib/taskReason'
import type { RunItem, TaskItem } from '../../types/orchestos'
import { EmptyState } from '../common/ViewStateFeedback'
import { ListRow } from '../layout/page'
import { TASK_STATUS_DOT, TaskDetailPanel, taskTitle } from '../tasks/TaskDetailPanel'
import { DONE_PREVIEW, groupTasks, searchTasks, taskStatusLabel } from '../tasks/task-list'

const TASK_MAX_ATTEMPTS = 3

export interface TasksViewProps {
  projectId: string
  tasks: TaskItem[]
  runs: RunItem[]
  tasksLoading: boolean
  taskError?: string | null
  onOpenTaskRouting?: () => void
  onRunTask: (taskId: string) => void
  onExplainTask: (taskId: string) => Promise<Record<string, unknown>>
  onRunNextTask: () => void
  canRunNextTask: boolean
  taskRunBusy: boolean
  onViewRun: (run: RunItem) => void
}

export function TasksView({
  projectId,
  tasks,
  runs,
  tasksLoading,
  taskError,
  onOpenTaskRouting,
  onRunTask,
  onExplainTask,
  onRunNextTask,
  canRunNextTask,
  taskRunBusy,
  onViewRun,
}: TasksViewProps) {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [showAllDone, setShowAllDone] = useState(false)
  const [query, setQuery] = useState('')
  const matches = searchTasks(tasks, query)
  const selectedTask = tasks.find((task) => task.id === selectedTaskId)

  return (
    <div data-tasks-tab className="px-6 py-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-[7px] h-3.5 w-3.5 text-app-muted" />
            <input
              type="search"
              aria-label={t('Search tasks')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search tasks...')}
              className="h-7 w-56 rounded-control bg-app-elevated pl-8 pr-2.5 text-xs text-app placeholder:text-app-muted focus:outline-hidden"
            />
          </div>
          {(tasks.length > 0 || !tasksLoading) && (
            <span className="text-xs text-app-muted">
              {tn(tasks.length, '{count} task', '{count} tasks')}
            </span>
          )}
        </div>
        {onRunNextTask &&
          (canRunNextTask ? (
            <Button variant="primary" size="compact" onClick={onRunNextTask}>
              {t('Run next task')}
            </Button>
          ) : (
            <Tooltip
              content={
                taskRunBusy || tasks.some((task) => task.status === 'running')
                  ? t('A task is already running')
                  : t('No pending task is ready')
              }
            >
              <span>
                <Button variant="secondary" size="compact" disabled aria-disabled>
                  {t('Run next task')}
                </Button>
              </span>
            </Tooltip>
          ))}
      </div>

      {taskError && tasks.length > 0 && !tasks.some((task) => task.retryReason === taskError) && (
        <p className="text-xs text-app-error" role="alert">
          {taskError}
        </p>
      )}
      {onOpenTaskRouting && taskError && (
        <button
          type="button"
          className="px-2 py-1.5 rounded-control border border-app text-app"
          onClick={onOpenTaskRouting}
        >
          {t('Model routing')}
        </button>
      )}
      {tasks.length === 0 && tasksLoading && !taskError ? (
        <p role="status" className="text-xs text-app-muted">
          {t('Loading…')}
        </p>
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={Kanban}
          title={taskError ? t('Tasks unavailable') : t('No Tasks Defined')}
          description={
            taskError || t('Tasks appear here when the orchestrator creates them from Chat.')
          }
        />
      ) : matches.length === 0 ? (
        <EmptyState
          icon={Search}
          title={t('No matching tasks')}
          description={t('Change the search.')}
        />
      ) : (
        groupTasks(matches).map((group) => {
          const visible =
            group.id === 'done' && !showAllDone && !query.trim()
              ? group.tasks.slice(0, DONE_PREVIEW)
              : group.tasks
          return (
            <section key={group.id} data-task-group={group.id}>
              <h3 className="px-3 pb-1 text-xs font-medium text-app-muted">
                {t(group.title)} · {group.tasks.length}
              </h3>
              {visible.map((task) => {
                const meta = [
                  task.assignedAgent || 'unassigned',
                  task.lastRunAt ? relativeTime(task.lastRunAt) : '',
                ]
                return (
                  <ListRow
                    key={task.id}
                    data-task-row=""
                    data-task-id={task.id}
                    selected={selectedTaskId === task.id}
                    onOpen={() => setSelectedTaskId(task.id)}
                    leading={
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${TASK_STATUS_DOT[task.status] ?? 'bg-app-muted'}`}
                      />
                    }
                    title={taskTitle(task)}
                    subtitle={group.id === 'attention' ? taskReason(task) : undefined}
                    meta={meta.filter(Boolean).join(' · ')}
                    trailing={
                      <>
                        {group.id !== 'done' && (
                          <span className="text-xs text-app-muted">
                            {taskStatusLabel(task.status)}
                          </span>
                        )}
                        {onRunTask && isTaskRunnable(task, tasks) && (
                          <Button
                            variant="ghost"
                            size="compact"
                            onClick={() => onRunTask(task.id)}
                            disabled={taskRunBusy}
                            aria-disabled={taskRunBusy}
                            aria-label={t('Run {id}', { id: task.id })}
                          >
                            {task.status === 'paused' || task.status === 'failed_permanent'
                              ? t('Resume')
                              : t('Run')}
                          </Button>
                        )}
                      </>
                    }
                  />
                )
              })}
              {visible.length < group.tasks.length && (
                <Button variant="ghost" size="compact" onClick={() => setShowAllDone(true)}>
                  {t('Show all ({count})', { count: group.tasks.length })}
                </Button>
              )}
            </section>
          )
        })
      )}
      {selectedTask && (
        <TaskDetailPanel
          task={selectedTask}
          projectId={projectId}
          run={runs.find((run) => run.id === selectedTask.runId)}
          maxAttempts={TASK_MAX_ATTEMPTS}
          busy={taskRunBusy}
          onRun={isTaskRunnable(selectedTask, tasks) ? () => onRunTask(selectedTask.id) : undefined}
          onExplain={() => onExplainTask(selectedTask.id)}
          onClose={() => setSelectedTaskId(null)}
          onViewRun={(run) => {
            setSelectedTaskId(null)
            onViewRun(run)
          }}
        />
      )}
    </div>
  )
}
