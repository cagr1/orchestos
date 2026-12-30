import { Activity, Kanban, ListChecks } from 'lucide-react'

export const WORK_VIEWS = [
  { id: 'tasks', label: 'Tasks', icon: Kanban },
  { id: 'runs', label: 'Runs', icon: Activity },
  { id: 'plan', label: 'PLAN.md', icon: ListChecks },
] as const

export type WorkTabView = (typeof WORK_VIEWS)[number]['id']

export const isWorkView = (tab: string): tab is WorkTabView =>
  WORK_VIEWS.some((view) => view.id === tab)
