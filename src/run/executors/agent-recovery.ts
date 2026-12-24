import { continueTurnPrompt } from '../../prompts/run-text.ts'
import type { CostBreakdownEntry } from '../transcript-parser.ts'
import { AGENT_IDLE_RECOVERY_REASON, AgentIdleError } from './agent-idle.ts'
import type { ExecutorOutcome } from './types.ts'

const failedRecoveryUsage = new WeakMap<Error, RecoveryUsage>()

export interface RecoveryUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usd: number | null
  usagePartial?: boolean
}

export class AgentRecoveryError extends AgentIdleError {
  constructor(
    readonly usage: RecoveryUsage,
    reason = AGENT_IDLE_RECOVERY_REASON,
    readonly sessionId?: string,
  ) {
    super(reason)
  }
}

export function recoveryUsageFor(error: unknown): RecoveryUsage | undefined {
  if (error instanceof AgentRecoveryError) return error.usage
  return error instanceof Error ? failedRecoveryUsage.get(error) : undefined
}

export function recoveryCostLabel(label: string, partial?: boolean): string {
  return partial ? `${label} (partial)` : label
}

export function recoveryCostEntry(
  label: string,
  model: string,
  usage: RecoveryUsage,
): CostBreakdownEntry {
  return {
    label: recoveryCostLabel(label, usage.usagePartial),
    model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: usage.usd ?? 0,
    source: usage.usd === null ? 'unknown' : 'reported',
  }
}

export function pausedAfterRecovery(
  model: string,
  sessionId: string | undefined,
  usage: RecoveryUsage,
  reason = AGENT_IDLE_RECOVERY_REASON,
): ExecutorOutcome {
  const usd = usage.usd ?? 0
  return {
    ...usage,
    usd,
    cliSessionId: sessionId,
    pauseReason: reason,
    files: [],
    iterations: 0,
    costByIteration: [recoveryCostEntry('inactivity', model, usage)],
    log: [reason],
  }
}

interface AgentInput {
  prompt: string
  sessionId?: string
}

type AgentAttempt<T> = { sessionId?: string; usage?: RecoveryUsage } & (
  | { kind: 'done'; value: T }
  | { kind: 'idle'; retryable?: false }
  | { kind: 'expired'; error: Error }
  | { kind: 'failed'; error: Error }
)

export async function recoverAgentTurn<T>({
  initial,
  freshPrompt,
  attempt,
  signal,
  resetText,
}: {
  initial: AgentInput
  freshPrompt: () => string
  attempt: (input: AgentInput) => Promise<AgentAttempt<T>>
  signal?: AbortSignal
  resetText?: () => void
}) {
  let input = initial
  let usedIdleRetry = false
  let replacedSession = false
  const usage: RecoveryUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    usd: null,
  }

  while (true) {
    signal?.throwIfAborted()
    const retried = usedIdleRetry || replacedSession
    let result: AgentAttempt<T>
    try {
      result = await attempt(input)
    } catch (error) {
      signal?.throwIfAborted()
      if (retried && error instanceof Error)
        failedRecoveryUsage.set(error, { ...usage, usagePartial: true })
      throw error
    }
    signal?.throwIfAborted()
    const measured = result.usage
    if (!measured || measured.usagePartial) usage.usagePartial = true
    if (measured) {
      usage.inputTokens += measured.inputTokens
      usage.outputTokens += measured.outputTokens
      usage.cacheReadTokens += measured.cacheReadTokens
      usage.cacheWriteTokens += measured.cacheWriteTokens
      if (measured.usd !== null) usage.usd = (usage.usd ?? 0) + measured.usd
    }
    const sessionId = result.sessionId ?? input.sessionId
    if (result.kind === 'done') {
      if (!retried) delete usage.usagePartial
      return { ...result, sessionId, usage }
    }
    if (result.kind === 'failed' || (result.kind === 'expired' && replacedSession)) {
      if (retried || measured) failedRecoveryUsage.set(result.error, usage)
      throw result.error
    }
    if (result.kind === 'expired') {
      replacedSession = true
      input = { prompt: freshPrompt() }
    } else {
      if (usedIdleRetry || result.retryable === false)
        return { ...result, sessionId, usage, exhausted: usedIdleRetry }
      usedIdleRetry = true
      if (sessionId) input = { prompt: continueTurnPrompt(), sessionId }
    }
    resetText?.()
  }
}
