/**
 * src/analyze/patterns.ts — S30
 *
 * Analyzes completed runs to detect recurring failure patterns and suggest improvements.
 * Designed to be called after `task run` completes or via `orchestos runs analyze`.
 *
 * Two layers:
 *   groupRunsByOutcome(runs)       — pure aggregation, no LLM (testable)
 *   analyzeRunPatterns(groups, …)  — LLM call (Auxiliary role) to generate PatternSuggestion[]
 *
 * PatternSuggestion is intentionally advisory — it never modifies anything.
 */

import { loadOrcheConfig } from '../config/load.ts'
import {
  renderPatternsFailBlock,
  renderPatternsSystem,
  renderPatternsUser,
} from '../prompts/gen-text.ts'
import { clientFromAssignment, roleClient } from '../router/role-runner.ts'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface PatternSuggestion {
  pattern: string
  frequency: number
  fix_hint: string
  confidence: 'high' | 'medium' | 'low'
  layer?: 'agent' | 'product'
  cause?: string
}

interface RunOutcomeGroups {
  qaPass: number
  qaFail: number
  blocked: number
  parseError: number
  total: number
  failReasons: string[]
  runIds: string[]
  topModels: Record<string, number>
  avgCostUsd: number
  avgCostPartial: boolean
  avgElapsedMs: number
}

// Minimal shape of what we need from a RunRecord
export interface RunSummary {
  id?: string
  status: string
  qa_verdict: string | null
  qa_reason: string | null
  model: string
  usd_cost: number
  usd_unknown?: 0 | 1
  elapsed_ms: number
  result: string | null
}

// ---------------------------------------------------------------------------
// S30.1 — pure aggregation (no LLM, fully testable)
// ---------------------------------------------------------------------------

export function groupRunsByOutcome(runs: RunSummary[]): RunOutcomeGroups {
  let qaPass = 0
  let qaFail = 0
  let blocked = 0
  let parseError = 0
  const failReasons: string[] = []
  const modelCounts: Record<string, number> = {}
  let totalCost = 0
  let avgCostPartial = false
  let totalElapsed = 0

  for (const r of runs) {
    totalCost += r.usd_cost ?? 0
    avgCostPartial ||= r.usd_unknown === 1
    totalElapsed += r.elapsed_ms ?? 0

    const model = r.model ?? 'unknown'
    modelCounts[model] = (modelCounts[model] ?? 0) + 1

    if (r.status === 'blocked') {
      blocked++
    } else if (r.result?.startsWith('parse error')) {
      parseError++
    } else if (r.qa_verdict === 'pass') {
      qaPass++
    } else if (r.qa_verdict === 'fail' && r.status !== 'done') {
      qaFail++
      if (r.qa_reason) failReasons.push(r.qa_reason)
    }
  }

  const n = runs.length || 1
  return {
    qaPass,
    qaFail,
    blocked,
    parseError,
    total: runs.length,
    failReasons,
    runIds: runs.flatMap((run) => (run.id ? [run.id] : [])),
    topModels: modelCounts,
    avgCostUsd: totalCost / n,
    avgCostPartial,
    avgElapsedMs: totalElapsed / n,
  }
}

// ---------------------------------------------------------------------------
// S30.2 — LLM pattern analysis
// ---------------------------------------------------------------------------

export const ANALYZE_SYSTEM = renderPatternsSystem()

export function buildAnalyzePrompt(groups: RunOutcomeGroups): string {
  const failBlock = renderPatternsFailBlock(
    groups.failReasons.length > 0
      ? groups.failReasons
          .slice(0, 5)
          .map((r) => `  - ${r}`)
          .join('\n')
      : null,
  )

  const modelBlock = Object.entries(groups.topModels)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([m, n]) => `  ${m}: ${n} runs`)
    .join('\n')

  return renderPatternsUser({
    total: String(groups.total),
    runIds: groups.runIds.join(', '),
    pass: String(groups.qaPass),
    fail: String(groups.qaFail),
    blocked: String(groups.blocked),
    parseError: String(groups.parseError),
    avgCost: `${groups.avgCostPartial ? '≥ ' : ''}$${groups.avgCostUsd.toFixed(4)}`,
    avgElapsed: String(Math.round(groups.avgElapsedMs / 1000)),
    failBlock,
    models: modelBlock,
  })
}

export async function analyzeRunPatterns(
  groups: RunOutcomeGroups,
  modelOverride?: string,
  root = process.cwd(),
): Promise<PatternSuggestion[]> {
  if (groups.total < 3) return []

  const client = modelOverride
    ? clientFromAssignment('auxiliary', { agent: 'api', model: modelOverride }, { cwd: root })
    : roleClient(loadOrcheConfig(root), 'auxiliary', { cwd: root })
  const prompt = buildAnalyzePrompt(groups)

  let text: string
  try {
    const resp = await client.provider.chat({
      model: client.model,
      system: ANALYZE_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    })
    text = resp.text
  } catch {
    return []
  }

  return parsePatternSuggestions(text)
}

// ---------------------------------------------------------------------------
// S30.5 — Parser (pure, testable without LLM)
// ---------------------------------------------------------------------------

export function parsePatternSuggestions(raw: string): PatternSuggestion[] {
  const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) ?? raw.match(/(\[[\s\S]*\])/)
  const jsonStr = jsonMatch?.[1] ?? raw.trim()

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonStr)
  } catch {
    return []
  }

  if (!Array.isArray(parsed)) return []

  const results: PatternSuggestion[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const i = item as Record<string, unknown>
    if (typeof i.pattern !== 'string' || typeof i.fix_hint !== 'string') continue
    results.push({
      pattern: i.pattern,
      frequency:
        typeof i.frequency === 'number' &&
        Number.isFinite(i.frequency) &&
        Number.isInteger(i.frequency) &&
        i.frequency >= 0
          ? i.frequency
          : 0,
      fix_hint: i.fix_hint,
      layer: i.layer === 'product' ? 'product' : 'agent',
      cause: typeof i.cause === 'string' ? i.cause : '',
      confidence: ['high', 'medium', 'low'].includes(i.confidence as string)
        ? (i.confidence as 'high' | 'medium' | 'low')
        : 'low',
    })
  }
  return results
}
