import { Activity, Kanban, ListChecks } from 'lucide-react'
import { msg } from '../../i18n'

export const WORK_VIEWS = [
  { id: 'tasks', label: msg('Tasks'), icon: Kanban },
  { id: 'runs', label: msg('Runs'), icon: Activity },
  { id: 'plan', label: msg('PLAN.md'), icon: ListChecks },
] as const

export type WorkTabView = (typeof WORK_VIEWS)[number]['id']

export const isWorkView = (tab: string): tab is WorkTabView =>
  WORK_VIEWS.some((view) => view.id === tab)
