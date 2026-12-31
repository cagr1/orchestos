import { roleColor, roleColorVar } from '@/lib/roleColors'
import { cn } from '@/lib/utils'
import type { TaskItem } from '@/types/orchestos'
import { t } from '../../i18n'
import { agentActivityLabel } from './agentActivity'
import { agentDisplayName, PHASE_LABEL, type PhaseEvent, phaseRole } from './phaseItems'
import { type TaskCards, taskName } from './taskCards'
import { formatElapsed, parseDbTime } from './thinking'
import { useTaskLiveActivity } from './useTaskLiveActivity'

export function liveAgentLabel(phases: readonly PhaseEvent[]) {
  const current = phases.at(-1)
  if (!current || current.skipped) return { role: null, label: t('Running') }
  const role = phaseRole(current.phase, current.level)
  if (!role) return { role, label: t(PHASE_LABEL[current.phase]) }
  const model = agentDisplayName(current.agent || current.model)
  return { role, label: `${model} · ${t(PHASE_LABEL[current.phase])}` }
}

type LiveTask = Pick<TaskItem, 'id' | 'status' | 'launch' | 'lastRunAt'>

function LiveAgentRow({
  task,
  projectId,
  name,
  onOpenTask,
}: {
  task: LiveTask
  projectId: string
  name: string
  onOpenTask: (taskId: string) => void
}) {
  const { activity, phases, roleColors, now } = useTaskLiveActivity(task.id, projectId, true)
  const { role, label } = liveAgentLabel(phases)
  const color = role ? roleColorVar(roleColor(role, roleColors)) : 'var(--app-text-muted)'
  const activityLabel = agentActivityLabel(activity, now)
  const startedAt = (task.launch?.settled === null ? task.launch.startedAt : null) ?? task.lastRunAt
  const startedMs = startedAt ? parseDbTime(startedAt) : NaN
  const elapsed = now && Number.isFinite(startedMs) ? formatElapsed(now - startedMs) : undefined
  const active = role && (!activity || activity.openCommands > 0)

  return (
    <li>
      <button
        type="button"
        title={name}
        onClick={() => onOpenTask(task.id)}
        className="flex w-full flex-wrap items-center gap-1.5 rounded-control px-2 py-1 text-left text-xs text-app-muted hover:bg-app-hover"
      >
        <span
          aria-hidden="true"
          className={cn('size-2 shrink-0 rounded-full', active && 'motion-safe:animate-pulse')}
          style={{ backgroundColor: color }}
        />
        <span style={{ color }}>{label}</span>
        {activityLabel && <span className="tabular-nums">· {activityLabel}</span>}
        {elapsed && <span className="tabular-nums">· {elapsed}</span>}
      </button>
    </li>
  )
}

export function LiveAgentsStrip({
  byTask,
  tasks,
  projectId,
  onOpenTask,
}: {
  byTask: TaskCards['byTask']
  tasks: readonly LiveTask[]
  projectId: string
  onOpenTask: (taskId: string) => void
}) {
  const running = tasks.filter((task) => task.status === 'running' && byTask.has(task.id))
  if (!running.length) return null
  return (
    <ul data-live-agents-strip className="mb-1.5">
      {running.map((task) => (
        <LiveAgentRow
          key={JSON.stringify([projectId, task.id, task.launch?.id])}
          task={task}
          projectId={projectId}
          name={
            taskName(byTask.get(task.id)?.title ?? byTask.get(task.id)?.description ?? '') ||
            task.id
          }
          onOpenTask={onOpenTask}
        />
      ))}
    </ul>
  )
}
