import { t } from '../../i18n'
export interface AgentActivity {
  lastActivity: number
  openCommands: number
}

export function latestAgentActivity(
  steps: readonly { type: string; detail?: string | null }[],
): AgentActivity | null {
  const detail = steps.findLast((step) => step.type === 'agent_activity')?.detail
  if (!detail) return null
  try {
    return JSON.parse(detail) as AgentActivity
  } catch {
    return null
  }
}

export function agentActivityLabel(
  activity: AgentActivity | null,
  now: number,
): string | undefined {
  if (!activity) return undefined
  if (activity.openCommands > 0) return t('Command running')
  const seconds = Math.max(0, Math.floor((now - activity.lastActivity) / 1000))
  return t('No activity · {time}', {
    time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  })
}
