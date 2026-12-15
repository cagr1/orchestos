import type { RecoveryUsage } from './agent-recovery.ts'

interface OpenCodeUsageSample {
  cost?: number
  tokens?: { input?: number; output?: number; cache?: { read?: number; write?: number } }
}

function confirmedNumber(value: number | undefined): number | undefined {
  return Number.isFinite(value) ? value : undefined
}

export function measureOpencodeUsage(samples: OpenCodeUsageSample[]): RecoveryUsage | undefined {
  if (!samples.length) return undefined
  const usage: RecoveryUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    usd: null,
  }
  for (const { cost, tokens } of samples) {
    const usd = confirmedNumber(cost)
    const input = confirmedNumber(tokens?.input)
    const output = confirmedNumber(tokens?.output)
    if (usd !== undefined) usage.usd = (usage.usd ?? 0) + usd
    if (usd === undefined || input === undefined || output === undefined) usage.usagePartial = true
    usage.inputTokens += input ?? 0
    usage.outputTokens += output ?? 0
    usage.cacheReadTokens += confirmedNumber(tokens?.cache?.read) ?? 0
    usage.cacheWriteTokens += confirmedNumber(tokens?.cache?.write) ?? 0
  }
  return usage
}
