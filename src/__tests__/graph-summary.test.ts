import { describe, expect, it } from 'bun:test'
import type { GraphRunResult } from '../run/graph-runner.ts'
import { printGraphSummary } from '../run/graph-summary.ts'

const tasksYamlByRoot = new Map<string, Array<{ id: string; retry_count: number }>>()

const mockLoadTasks = (root: string) => {
  const tasks = tasksYamlByRoot.get(root) ?? []
  return {
    version: 1 as const,
    project: 'mock',
    tasks: tasks.map((t) => ({
      id: t.id,
      description: '',
      executor: 'openrouter' as const,
      input: [],
      output: ['out/x.txt'],
      depends_on: [],
      status: 'done' as const,
      retry_count: t.retry_count,
    })),
  }
}

const MOCK_ROOT = '/mock/project'

const setRetry = (entries: Array<{ id: string; retry_count: number }>) => {
  tasksYamlByRoot.set(MOCK_ROOT, entries)
}

const makeResult = (): GraphRunResult => ({
  tasks: [
    {
      id: 't1-alone',
      outcome: 'completed',
      usd_cost: 0.00012,
      tokens: { input: 100, output: 200 },
      elapsed_ms: 1234,
    },
    {
      id: 't2-retried',
      outcome: 'completed',
      usd_cost: 0.00023,
      tokens: { input: 150, output: 300 },
      elapsed_ms: 2345,
    },
    {
      id: 't3-rate-limit',
      outcome: 'rate_limited_then_completed',
      usd_cost: 0.00045,
      tokens: { input: 200, output: 400 },
      elapsed_ms: 3456,
    },
    {
      id: 't4-failed',
      outcome: 'failed_permanent',
      error: 'deterministic check failed',
      usd_cost: 0.00056,
      tokens: { input: 250, output: 450 },
      elapsed_ms: 5678,
    },
    {
      id: 't5-blocked',
      outcome: 'blocked',
      error: 'blocked by failed_permanent ancestor: t4-failed',
      usd_cost: 0,
      tokens: { input: 0, output: 0 },
      elapsed_ms: 0,
    },
    {
      id: 't6-skipped',
      outcome: 'skipped_circuit_breaker',
      usd_cost: 0,
      tokens: { input: 0, output: 0 },
      elapsed_ms: 0,
    },
  ],
  aggregated_cost: 0.00136,
  aggregated_tokens: { input: 700, output: 1350 },
  aggregated_ms: 12713,
  autonomy_metric: 0.5,
})

// ── B2: printGraphSummary — categorizes outcomes into the 3 plan buckets ───────
describe('printGraphSummary (B2)', () => {
  it('muestra — para una tarea sin costo medido y marca el total como mínimo', () => {
    setRetry([])
    const result = makeResult()
    result.tasks[0]!.usd_unknown = true
    result.aggregated_cost_unknown = true
    const out = capture(() => printGraphSummary(result, MOCK_ROOT, mockLoadTasks))
    expect(out).toMatch(/t1-alone\s+completed\s+—/i)
    expect(out).toContain('≥ $0.00136')
    expect(out).toContain('— costo desconocido')
  })

  it('prints the autonomy metric in the headline', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('[run --graph] ── Summary ──')
    expect(out).toContain('★ autonomy: 3/6 (50.0%)')
  })

  it('groups tasks into 3 plan buckets + Unfinished', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('✓ Completed alone (1) — no retries, no intervention')
    expect(out).toContain('↻ Retried and resolved (2) — diagnose recovered the task')
    expect(out).toContain('⊘ Branch blocked (2) — 1 failed, 1 descendant(s) skipped')
    expect(out).toContain('— Unfinished (1) — tasks waiting to resume')
  })

  it('puts completed-with-no-retry in the Completed alone bucket', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    const completedAlone = out.match(/✓ Completed alone[\s\S]*?(?=\n {2}[↻⊘—]|$)/)?.[0] ?? ''
    const otherBuckets = out.replace(completedAlone, '')
    expect(completedAlone).toContain('t1-alone')
    expect(otherBuckets).not.toContain('t1-alone')
  })

  it('puts retried-completed and rate-limited-completed in the Retried bucket', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toMatch(/Retried and resolved[\s\S]*t2-retried/)
    expect(out).toMatch(/Retried and resolved[\s\S]*t3-rate-limit/)
  })

  it('puts failed_permanent and blocked in the Branch blocked bucket', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toMatch(/Branch blocked[\s\S]*t4-failed/)
    expect(out).toMatch(/Branch blocked[\s\S]*t5-blocked/)
  })

  it('shows retry count per task and "requeue" for rate-limit outcomes', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('t1-alone')
    expect(out).toContain('t2-retried')
    expect(out).toMatch(/t3-rate-limit[\s\S]*requeue/)
  })

  it('surfaces circuit break reason when set', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const r = makeResult()
    r.circuit_break_reason = 'cost limit reached ($0.50)'
    const out = capture(() => printGraphSummary(r, MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('⏹ circuit break: cost limit reached ($0.50)')
  })

  it('prints totals + autonomy recap at the bottom', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('total: 6 task(s) · $0.00136 · 12713ms')
    expect(out).toMatch(/★ autonomy: 3\/6/)
  })

  it('shows error sub-line for failed/blocked tasks', () => {
    setRetry([
      { id: 't1-alone', retry_count: 0 },
      { id: 't2-retried', retry_count: 2 },
      { id: 't3-rate-limit', retry_count: 0 },
      { id: 't4-failed', retry_count: 3 },
      { id: 't5-blocked', retry_count: 0 },
      { id: 't6-skipped', retry_count: 0 },
    ])
    const out = capture(() => printGraphSummary(makeResult(), MOCK_ROOT, mockLoadTasks))
    expect(out).toContain('└─ deterministic check failed')
    expect(out).toContain('└─ blocked by failed_permanent ancestor: t4-failed')
  })

  it('degrades gracefully when tasks.yaml is missing (retry column shows "?")', () => {
    setRetry([])
    const out = capture(() =>
      printGraphSummary(makeResult(), '/missing/tasks-yaml', () => {
        throw new Error('ENOENT: tasks.yaml')
      }),
    )
    expect(out).toContain('★ autonomy: 3/6 (50.0%)')
    expect(out).toMatch(/t1-alone\s+completed\s+\$\S+\s+\?\s/)
  })
})

// ── helpers ───────────────────────────────────────────────────────────────────
function capture(fn: () => void): string {
  const chunks: string[] = []
  const orig = console.log
  console.log = (...args: unknown[]) => chunks.push(args.map(String).join(' '))
  try {
    fn()
  } finally {
    console.log = orig
  }
  return chunks.join('\n')
}
