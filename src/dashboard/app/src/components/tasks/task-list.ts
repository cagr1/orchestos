import type { TaskItem, TaskStatus } from '../../types/orchestos'

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'Pending',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  failed_permanent: 'Failed',
  paused: 'Paused',
  blocked: 'Blocked',
}

export const taskStatusLabel = (status: TaskStatus): string => STATUS_LABEL[status] ?? status

const GROUPS = [
  {
    id: 'attention',
    title: 'Needs attention',
    statuses: ['failed', 'failed_permanent', 'paused', 'blocked'],
  },
  { id: 'progress', title: 'In progress', statuses: ['running', 'pending'] },
  { id: 'done', title: 'Done', statuses: ['done'] },
] as const

export const DONE_PREVIEW = 5

export function searchTasks(tasks: TaskItem[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return tasks
  return tasks.filter((task) =>
    [task.id, task.title, task.description].some((text) => text?.toLowerCase().includes(needle)),
  )
}

const ranAt = (task: TaskItem) => Date.parse(task.lastRunAt ?? '') || 0

/** Grupos no vacíos, la más reciente primero; sin fecha, gana la añadida después. */
export function groupTasks(tasks: TaskItem[]) {
  const newest = [...tasks].reverse().sort((a, b) => ranAt(b) - ranAt(a))
  return GROUPS.map(({ id, title, statuses }) => ({
    id,
    title,
    tasks: newest.filter((task) => (statuses as readonly string[]).includes(task.status)),
  })).filter((group) => group.tasks.length > 0)
}

/** Qué conserva Resume cuando hay trabajo retenido; conservar no es haber pasado QA. */
export function resumeNote(resume: TaskItem['resume']): string | undefined {
  if (!resume) return
  if (resume.finished) return 'Resume rechecks the saved changes first'
  return resume.session_id
    ? 'Resume keeps the saved changes and agent session'
    : 'Resume keeps the saved changes'
}
