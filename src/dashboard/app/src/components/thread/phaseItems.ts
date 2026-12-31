import { type RoleColorId, roleColor } from '@/lib/roleColors'
import { msg } from '../../i18n'

export type HarnessPhase = 'executor' | 'checks' | 'reviewer'
export const HARNESS_PHASES: readonly HarnessPhase[] = ['executor', 'checks', 'reviewer']
export const PHASE_LABEL: Record<HarnessPhase, string> = {
  executor: msg('Executor'),
  checks: msg('Checks'),
  reviewer: msg('Reviewer'),
}

export interface PhaseEvent {
  phase: HarnessPhase
  agent: string
  model: string
  skipped?: boolean
  /** Executor de criterio: colorea con `executor_judgment`. */
  level?: 'judgment'
}

type StepLike = { type: string; detail?: string | null }

/** Todas las fases persistidas, en orden; un reintento vuelve a abrir `executor`. */
export function phaseEvents(steps: readonly StepLike[]): PhaseEvent[] {
  const events: PhaseEvent[] = []
  for (const step of steps) {
    if (step.type !== 'phase' || !step.detail) continue
    try {
      const value = JSON.parse(step.detail) as PhaseEvent
      if (HARNESS_PHASES.includes(value.phase)) events.push(value)
    } catch {
      // A malformed row is skipped; the next one still names the active phase.
    }
  }
  return events
}

export type PhaseItemState = 'done' | 'active' | 'future' | 'skipped'
export interface PhaseItem {
  phase: HarnessPhase
  label: string
  state: PhaseItemState
  /** "Codex · gpt-6-luna" solo en la fase activa. */
  who?: string
  /** Token de color de la fase activa; `undefined` = neutro. */
  color?: RoleColorId
}

/** Rol que actúa en cada fase; Checks la corre código, no un rol. */
export function phaseRole(phase: HarnessPhase, level?: 'judgment'): string | null {
  if (phase === 'checks') return null
  if (phase === 'reviewer') return 'reviewer'
  return level === 'judgment' ? 'executor_judgment' : 'executor'
}

export function phaseRowItems(
  events: readonly PhaseEvent[],
  agentName: (agent: string) => string,
  assignments?: Record<string, { color?: string } | null | undefined> | null,
): PhaseItem[] | null {
  const current = events.at(-1)
  if (!current) return null
  const activeIndex = HARNESS_PHASES.indexOf(current.phase)
  return HARNESS_PHASES.map((phase, index) => {
    const skipped = events.some((event) => event.phase === phase && event.skipped)
    if (skipped) return { phase, label: PHASE_LABEL[phase], state: 'skipped' as const }
    if (index < activeIndex) {
      // A phase the harness never entered (no checks configured) did not pass: it is struck, not ticked.
      const ran = events.some((event) => event.phase === phase)
      return {
        phase,
        label: PHASE_LABEL[phase],
        state: ran ? ('done' as const) : ('skipped' as const),
      }
    }
    if (index > activeIndex) return { phase, label: PHASE_LABEL[phase], state: 'future' as const }
    const role = phaseRole(phase, current.level)
    return {
      phase,
      label: PHASE_LABEL[phase],
      state: 'active' as const,
      who:
        phase === 'checks'
          ? undefined
          : [agentName(current.agent), current.model].filter(Boolean).join(' · ') || undefined,
      color: role ? roleColor(role, assignments) : undefined,
    }
  })
}

export function agentDisplayName(agent: string): string {
  if (agent === 'api') return 'API'
  return agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : agent
}
