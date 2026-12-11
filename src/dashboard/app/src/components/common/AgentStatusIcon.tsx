import { motion, useReducedMotion } from 'motion/react'
import { Tooltip } from '@/components/ui/tooltip'
import { ProviderLogo } from './ProviderLogos'

export type AgentIndicator = 'approval' | 'failed' | 'delegating' | 'working' | 'done' | 'idle'

export type AgentStatusSets = {
  runningSessionIds: ReadonlySet<string>
  delegatingSessionIds: ReadonlySet<string>
  failedSessionIds: ReadonlySet<string>
  unseenSessionIds: ReadonlySet<string>
}

export function agentIndicator(
  id: string,
  status: string | undefined,
  sessions: AgentStatusSets,
): AgentIndicator {
  if (status === 'waiting_approval') return 'approval'
  if (sessions.failedSessionIds.has(id)) return 'failed'
  if (sessions.runningSessionIds.has(id))
    return sessions.delegatingSessionIds.has(id) ? 'delegating' : 'working'
  if (sessions.unseenSessionIds.has(id)) return 'done'
  return 'idle'
}

export function updateUnseenSessions(
  unseen: ReadonlySet<string>,
  previousRunning: ReadonlySet<string>,
  running: ReadonlySet<string>,
  visibleId: string | null,
): ReadonlySet<string> {
  const finished = [...previousRunning].filter(
    (id) => id !== visibleId && !running.has(id) && !unseen.has(id),
  )
  if (!finished.length && (visibleId === null || !unseen.has(visibleId))) return unseen
  const next = new Set([...unseen, ...finished])
  if (visibleId !== null) next.delete(visibleId)
  return next
}

const labels = {
  approval: { label: 'Needs approval', tooltip: 'Approval' },
  failed: { label: 'Failed', tooltip: 'Failed' },
  delegating: { label: 'Delegating', tooltip: 'Delegating' },
  working: { label: 'Working', tooltip: 'Working' },
  done: { label: 'Done', tooltip: 'Done' },
}

export function AgentStatusIcon({
  id,
  indicator,
  size = 16,
}: {
  id: string
  indicator: AgentIndicator
  size?: number
}) {
  const reduced = useReducedMotion()
  const logo = <ProviderLogo id={id} size={size} />
  if (indicator === 'idle') return <span className="relative inline-flex shrink-0">{logo}</span>
  const status = labels[indicator]
  return (
    <Tooltip content={status.tooltip}>
      <span className="relative inline-flex shrink-0" role="img" aria-label={status.label}>
        {logo}
        {(indicator === 'working' || indicator === 'delegating') && (
          <motion.span
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-0.5 rounded-full border border-app-accent/70 border-t-transparent ${indicator === 'delegating' ? 'border-b-transparent' : ''}`}
            animate={{ rotate: reduced ? 0 : 360 }}
            transition={
              reduced ? { type: false } : { duration: 1.2, ease: 'linear', repeat: Infinity }
            }
          />
        )}
        {indicator === 'approval' && (
          <motion.span
            aria-hidden="true"
            className="pointer-events-none absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-app-warning/70"
            animate={{ opacity: reduced ? 1 : [1, 0.45, 1, 0.45, 1, 0.45, 1] }}
            transition={reduced ? { type: false } : { duration: 4, ease: 'easeInOut' }}
          />
        )}
        {(indicator === 'done' || indicator === 'failed') && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ${indicator === 'done' ? 'bg-app-accent/70' : 'bg-app-error/70'}`}
          />
        )}
      </span>
    </Tooltip>
  )
}
