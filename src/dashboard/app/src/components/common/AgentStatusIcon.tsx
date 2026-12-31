import { Circle, Diamond, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import { msg, t } from '../../i18n'

const indicatorPriority = ['approval', 'failed', 'delegating', 'working', 'done', 'idle'] as const
export type AgentIndicator = (typeof indicatorPriority)[number]

export type AgentStatusSets = {
  runningSessionIds: ReadonlySet<string>
  delegatingSessionIds: ReadonlySet<string>
  failedSessionIds: ReadonlySet<string>
  unseenSessionIds: ReadonlySet<string>
  approvalSessionIds?: ReadonlySet<string>
}

export function agentIndicator(
  id: string,
  status: string | undefined,
  sessions: AgentStatusSets,
): AgentIndicator {
  if (status === 'waiting_approval' || sessions.approvalSessionIds?.has(id)) return 'approval'
  if (sessions.failedSessionIds.has(id)) return 'failed'
  if (sessions.runningSessionIds.has(id))
    return sessions.delegatingSessionIds.has(id) ? 'delegating' : 'working'
  if (sessions.unseenSessionIds.has(id)) return 'done'
  return 'idle'
}

export function projectIndicators(
  projects: readonly { id: string; agents: readonly { id: string; status: string }[] }[],
  sessionProjectIds: ReadonlyMap<string, string>,
  sessions: AgentStatusSets,
): ReadonlyMap<string, AgentIndicator> {
  const indicators = new Map<string, AgentIndicator>()
  const add = (projectId: string, indicator: AgentIndicator) => {
    const current = indicators.get(projectId) ?? 'idle'
    if (indicatorPriority.indexOf(indicator) < indicatorPriority.indexOf(current))
      indicators.set(projectId, indicator)
  }
  for (const [id, projectId] of sessionProjectIds)
    add(projectId, agentIndicator(id, undefined, sessions))
  for (const project of projects)
    for (const agent of project.agents)
      add(project.id, agentIndicator(agent.id, agent.status, sessions))
  return indicators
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
  approval: { label: msg('Needs approval'), tooltip: msg('Approval') },
  failed: { label: msg('Failed'), tooltip: msg('Failed') },
  delegating: { label: msg('Delegating'), tooltip: msg('Delegating') },
  working: { label: msg('Working'), tooltip: msg('Working') },
  done: { label: msg('Done'), tooltip: msg('Done') },
}

export function AgentStatusIcon({
  icon,
  indicator,
  project = false,
}: {
  icon: ReactNode
  indicator: AgentIndicator
  project?: boolean
}) {
  const reduced = useReducedMotion()
  if (indicator === 'idle') return <span className="relative inline-flex shrink-0">{icon}</span>
  const status = labels[indicator]
  return (
    <Tooltip content={t(status.tooltip)}>
      <span className="relative inline-flex shrink-0" role="img" aria-label={t(status.label)}>
        {icon}
        {(indicator === 'working' || indicator === 'delegating') && (
          <motion.span
            aria-hidden="true"
            className={`pointer-events-none absolute rounded-full ${project ? '-inset-1 text-app-accent motion-reduce:transform-none!' : `-inset-0.5 border border-app-accent/70 border-t-transparent ${indicator === 'delegating' ? 'border-b-transparent' : ''}`}`}
            style={
              project
                ? {
                    backgroundImage:
                      indicator === 'delegating'
                        ? 'repeating-conic-gradient(from 24deg, transparent, currentColor 130deg, transparent 132deg 180deg)'
                        : 'conic-gradient(from 24deg, transparent, currentColor 310deg, transparent 312deg)',
                    maskImage:
                      'radial-gradient(circle closest-side, transparent calc(100% - 1.5px), #000 calc(100% - 1px) calc(100% - 0.5px), transparent)',
                  }
                : undefined
            }
            animate={{ rotate: reduced ? 0 : 360 }}
            transition={
              reduced ? { type: false } : { duration: 1.2, ease: 'linear', repeat: Infinity }
            }
          />
        )}
        {indicator === 'approval' && (
          <motion.span
            aria-hidden="true"
            className="pointer-events-none absolute -right-0.5 -bottom-0.5 text-app-warning"
            animate={{ opacity: reduced ? 1 : [1, 0.45, 1, 0.45, 1, 0.45, 1] }}
            transition={reduced ? { type: false } : { duration: 4, ease: 'easeInOut' }}
          >
            <Diamond size={10} fill="currentColor" strokeWidth={0} />
          </motion.span>
        )}
        {indicator === 'done' && (
          <Circle
            aria-hidden="true"
            size={8}
            fill="currentColor"
            strokeWidth={0}
            className="pointer-events-none absolute -right-0.5 -bottom-0.5 text-app-accent"
          />
        )}
        {indicator === 'failed' && (
          <X
            aria-hidden="true"
            size={10}
            strokeWidth={3}
            className="pointer-events-none absolute -right-0.5 -bottom-0.5 text-app-error"
          />
        )}
      </span>
    </Tooltip>
  )
}
