import { CliFailure } from './cli-failure.ts'
import type { ExecutorStepEvent } from './step-event.ts'
import type { ExecutorOutcome } from './types.ts'

export const AGENT_IDLE_REASON = 'No agent activity for 5 min'
export const AGENT_IDLE_RECOVERY_REASON = 'No agent activity for 5 min (2 attempts)'

export class AgentIdleError extends CliFailure {
  constructor(reason = AGENT_IDLE_REASON) {
    super({ kind: 'timeout', message: reason })
  }
}

export function pausedForInactivity(model: string): ExecutorOutcome {
  return {
    pauseReason: AGENT_IDLE_REASON,
    files: [],
    iterations: 0,
    inputTokens: 0,
    outputTokens: 0,
    usd: 0,
    costByIteration: [
      {
        label: 'inactivity',
        model,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        source: 'unknown',
      },
    ],
    log: [AGENT_IDLE_REASON],
  }
}

interface IdleClock {
  now(): number
  schedule(callback: () => void, ms: number): () => void
}

const systemClock: IdleClock = {
  now: Date.now,
  schedule(callback, ms) {
    const timer = setTimeout(callback, ms)
    return () => clearTimeout(timer)
  },
}

export interface AgentIdleOptions {
  clock?: IdleClock
  warnMs?: number
  recoverMs?: number
}

function testThreshold(value: string | undefined, fallback: number): number {
  const ms = Number(value)
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : fallback
}

export function watchAgentIdle(
  onIdleTimeout: () => void,
  onStep?: (step: ExecutorStepEvent) => void,
  {
    clock = systemClock,
    warnMs = testThreshold(process.env.ORCHESTOS_IDLE_WARN_MS, 90_000),
    recoverMs = testThreshold(process.env.ORCHESTOS_IDLE_RECOVER_MS, 300_000),
  }: AgentIdleOptions = {},
) {
  let lastActivity = clock.now()
  let cancelWarning: (() => void) | undefined
  let cancelTimeout: (() => void) | undefined
  let closed = false
  let shown = false
  let approving = 0
  let approvalPending = false
  const commands = new Set<string>()

  const publish = (visible: boolean) => {
    if (!visible && !shown) return
    shown = visible
    onStep?.({
      type: 'agent_activity',
      label: 'activity',
      detail: visible ? JSON.stringify({ lastActivity, openCommands: commands.size }) : undefined,
    })
  }

  const cancelTimers = () => {
    cancelWarning?.()
    cancelTimeout?.()
  }
  const reset = () => {
    if (closed) return
    lastActivity = clock.now()
    cancelTimers()
    publish(!approvalPending && !approving && commands.size > 0)
    if (approvalPending || approving || commands.size) return
    if (warnMs < recoverMs) cancelWarning = clock.schedule(() => publish(true), warnMs)
    cancelTimeout = clock.schedule(() => {
      clear()
      onIdleTimeout()
    }, recoverMs)
  }
  const clear = () => {
    if (closed) return
    closed = true
    cancelTimers()
    commands.clear()
    publish(false)
  }

  reset()
  return {
    touch() {
      if (!shown || !commands.size) reset()
    },
    commandStarted(id: string) {
      if (closed || commands.has(id)) return
      commands.add(id)
      reset()
    },
    commandEnded(id: string) {
      if (commands.delete(id)) reset()
    },
    setApprovalPending(pending: boolean) {
      if (approvalPending === pending) return
      approvalPending = pending
      reset()
    },
    async awaitingApproval<T>(request: () => Promise<T>): Promise<T> {
      approving++
      reset()
      try {
        return await request()
      } finally {
        approving--
        reset()
      }
    },
    clear,
  }
}
