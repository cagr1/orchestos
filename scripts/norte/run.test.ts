import { describe, expect, test } from 'bun:test'
import {
  countCosts,
  expectedCost,
  killLeftovers,
  quotaBlockers,
  roleMismatches,
  summarize,
  taskWaitFinished,
  verdictFor,
  waitingForDependencies,
  webFailures,
} from './run.mjs'

type WebCheck = {
  width: number
  brokenImages: string[]
  failedRequests: string[]
  pageErrors: string[]
}

const cleanWebCheck = (width: number): WebCheck => ({
  width,
  brokenImages: [],
  failedRequests: [],
  pageErrors: [],
})

const passing = () => ({
  tasks: [{ id: 'task-1', status: 'done', retryCount: 0, qaVerdict: 'pass' }],
  interventions: [] as Array<{ at: string; reason: string; action: string }>,
  build: { ok: true },
  screenshots: ['web-390.png', 'web-1280.png'],
  web: [cleanWebCheck(390), cleanWebCheck(1280)],
  reasons: [] as string[],
})

describe('NORTE.1 pure results', () => {
  test('a chained pending task waits without intervention and finishes waiting if its dependency stops', () => {
    const first = { id: 'first', status: 'running', launch: { settled: null } }
    const next = { id: 'next', status: 'pending', dependsOn: ['first'] }
    const tasks = [first, next]
    expect(waitingForDependencies(next, tasks)).toBe(true)
    expect(taskWaitFinished(next, tasks)).toBe(false)
    for (const status of ['failed_permanent', 'paused']) {
      first.status = status
      expect(taskWaitFinished(next, tasks)).toBe(true)
    }
    first.status = 'done'
    expect(waitingForDependencies(next, tasks)).toBe(false)
    expect(taskWaitFinished(next, tasks)).toBe(false)
    expect(taskWaitFinished({ ...next, status: 'done', launch: { settled: {} } }, tasks)).toBe(true)
    expect(taskWaitFinished({ ...next, status: 'done' }, tasks)).toBe(false)
  })
  test('a pending task behind a cut chain counts as finished', () => {
    const head = { id: 'a', status: 'failed_permanent', dependsOn: [] as string[] }
    const last = { id: 'c', status: 'pending', dependsOn: ['b'] }
    const tasks = [head, { id: 'b', status: 'pending', dependsOn: ['a'] }, last]
    expect(taskWaitFinished(last, tasks)).toBe(true)
    head.status = 'running'
    expect(taskWaitFinished(last, tasks)).toBe(false)
  })
  test('killLeftovers skips an empty temp path', async () => {
    const exec = () => {
      throw new Error('must not execute')
    }
    expect(await killLeftovers('', exec)).toBe(0)
  })

  test('killLeftovers terminates processes matching the temp path', async () => {
    const calls: Array<[string, string[]]> = []
    const exec = (command: string, args: string[]) => {
      calls.push([command, args])
      return command === 'pgrep' ? '123\n456\n' : ''
    }
    const waits: number[] = []
    expect(
      await killLeftovers('/tmp/orchestos-norte-abc', exec as never, async (ms) => {
        waits.push(ms)
      }),
    ).toBe(2)
    expect(calls).toEqual([
      ['pgrep', ['-f', '/tmp/orchestos-norte-abc']],
      ['pkill', ['-TERM', '-f', '/tmp/orchestos-norte-abc']],
      ['pkill', ['-KILL', '-f', '/tmp/orchestos-norte-abc']],
    ])
    expect(waits).toEqual([2000])
  })

  test('killLeftovers treats pgrep exit 1 as no matches', async () => {
    const calls: string[] = []
    const exec = (command: string) => {
      calls.push(command)
      throw new Error('exit 1')
    }
    expect(await killLeftovers('/tmp/orchestos-norte-abc', exec)).toBe(0)
    expect(calls).toEqual(['pgrep'])
  })

  test('sums known costs including zero', () => {
    expect(countCosts([{ costUsd: 0 }, { costUsd: 1.25 }, { costUsd: 2.5 }])).toEqual({
      cost_usd: 3.75,
      unknown_cost_count: 0,
    })
    expect(countCosts([])).toEqual({ cost_usd: 0, unknown_cost_count: 0 })
  })

  test('unknown costs preserve null and report their count', () => {
    expect(countCosts([{ costUsd: 5 }, { costUsd: null }, { costUsd: null }])).toEqual({
      cost_usd: null,
      unknown_cost_count: 2,
    })
  })

  test('only the complete unattended result passes', () => {
    expect(verdictFor(passing())).toEqual({ verdict: 'pass', reasons: [] })
  })

  test('broken images fail the matching viewport', () => {
    const result = passing()
    result.web[1]!.brokenImages.push('/one.png', '/two.png')
    expect(verdictFor(result).reasons).toEqual(['1280px: 2 broken images'])
  })

  test('failed requests fail the matching viewport', () => {
    const result = passing()
    result.web[1]!.failedRequests.push('404 /missing')
    expect(verdictFor(result).reasons).toEqual(['1280px: 1 failed requests'])
  })

  test('page errors fail the matching viewport', () => {
    const result = passing()
    result.web[1]!.pageErrors.push('uncaught')
    expect(verdictFor(result).reasons).toEqual(['1280px: 1 page errors'])
  })

  test('build requires two web checks', () => {
    expect(verdictFor({ ...passing(), web: [] }).reasons).toEqual(['0/2 web checks'])
    expect(verdictFor({ ...passing(), build: { ok: false }, web: [] }).reasons).toEqual([
      'Build failed',
    ])
  })

  test('clean web checks have no failures', () => {
    expect(webFailures(passing().web)).toEqual([])
  })

  test('no tasks cannot pass vacuously', () => {
    expect(verdictFor({ ...passing(), tasks: [] })).toEqual({
      verdict: 'fail',
      reasons: ['No tasks'],
    })
  })

  test.each(['pending', 'running', 'paused', 'failed_permanent'])('status %s fails', (status) => {
    const result = passing()
    result.tasks[0]!.status = status
    expect(verdictFor(result).verdict).toBe('fail')
  })

  test.each(['fail', 'skipped', null])('QA %s fails', (qaVerdict) => {
    expect(
      verdictFor({ ...passing(), tasks: [{ id: 'task-1', status: 'done', qaVerdict }] }).verdict,
    ).toBe('fail')
  })

  test('checks every task', () => {
    const result = passing()
    result.tasks.push({ id: 'task-2', status: 'done', qaVerdict: 'fail', retryCount: 1 })
    expect(verdictFor(result).reasons).toEqual(['task-2: QA fail'])
  })

  test('records all failure reasons', () => {
    const result = passing()
    result.interventions.push({ at: 'now', reason: 'pending', action: 'Approve & Run' })
    result.build.ok = false
    result.screenshots = []
    expect(verdictFor({ ...result, reasons: ['Task timeout'] })).toEqual({
      verdict: 'fail',
      reasons: ['Task timeout', '1 interventions', 'Build failed', '0/2 screenshots'],
    })
  })

  test('abort takes precedence over an otherwise passing result', () => {
    expect(verdictFor({ ...passing(), aborted: true }).verdict).toBe('aborted')
  })

  test('summary prints one line per field and the JSON path', () => {
    expect(
      summarize({ verdict: 'fail', cost_usd: null, reasons: ['a\nb'] }, '/tmp/result.json'),
    ).toBe('verdict: fail\ncost_usd: null\nreasons: ["a\\nb"]\nresult_json: /tmp/result.json')
  })
})

describe('NORTE.1.5 config and quota', () => {
  test('accepts either configured executor level but rejects a third model', () => {
    const levels = {
      executor: { agent: 'codex', model: 'luna' },
      executor_judgment: { agent: 'claude', model: 'sonnet' },
    }
    expect(
      roleMismatches(
        [
          { taskId: 'm', provider: 'codex', model: 'luna' },
          { taskId: 'j', provider: 'claude', model: 'sonnet' },
        ],
        levels,
      ),
    ).toEqual([])
    expect(
      roleMismatches([{ taskId: 'other', provider: 'claude', model: 'opus' }], levels),
    ).toHaveLength(1)
    expect(
      roleMismatches([{ taskId: 'wrong-provider', provider: 'codex', model: 'sonnet' }], levels),
    ).toHaveLength(1)
  })
  const roles = {
    executor: { agent: 'codex', model: 'gpt-6-luna' },
    reviewer: { agent: 'claude', model: 'claude-sonnet-5-5' },
  }

  test('a run on the chat agent instead of the configured executor fails (NORTE 1–9)', () => {
    expect(
      roleMismatches(
        [
          {
            taskId: 't1',
            provider: 'claude',
            model: 'claude-opus-5-5',
            qaModel: 'claude-opus-5-5',
          },
        ],
        roles,
      ),
    ).toEqual([
      't1: executor ran claude/claude-opus-5-5, configured codex/gpt-6-luna',
      't1: reviewer ran claude-opus-5-5, configured claude/claude-sonnet-5-5',
    ])
  })

  test('the configured executor and reviewer pass; no executor role fails', () => {
    expect(
      roleMismatches(
        [{ taskId: 't1', provider: 'codex', model: 'gpt-6-luna', qaModel: 'claude-sonnet-5-5' }],
        roles,
      ),
    ).toEqual([])
    expect(roleMismatches([], {})).toEqual(['Config has no executor role'])
    expect(roleMismatches([], roles)).toEqual(['No executor runs to check'])
    // El turno del chat (orquestador, sin tarea) no se compara con el executor.
    expect(
      roleMismatches(
        [
          { taskId: null, provider: 'claude', model: 'claude-opus-5-5', qaModel: null },
          { taskId: 't1', provider: 'codex', model: 'gpt-6-luna', qaModel: 'claude-sonnet-5-5' },
        ],
        roles,
      ),
    ).toEqual([])
  })

  const reading = (remainingPct: number, observedAt: string) => ({
    windows: [{ id: 'five_hour', remainingPct }],
    observedAt,
  })
  const now = new Date('2026-12-08T19:00:00Z')

  test('quota blocks when missing, stale or low', () => {
    expect(quotaBlockers({ reading: null, now })).toEqual(['Claude 5 h quota: no reading'])
    expect(quotaBlockers({ reading: reading(97, '2026-12-08T18:30:00Z'), now })).toEqual([
      'Claude 5 h quota: reading is 30 min old',
    ])
    expect(quotaBlockers({ reading: reading(40, '2026-12-08T18:55:00Z'), now })).toEqual([
      'Claude 5 h quota: 40% left (< 60%)',
    ])
    expect(
      quotaBlockers({
        reading: {
          windows: [{ id: 'five_hour', remainingPct: 90, observedAt: '2026-12-08T18:00:00Z' }],
          observedAt: '2026-12-08T18:59:00Z',
        },
        now,
      }),
    ).toEqual(['Claude 5 h quota: reading is 60 min old'])
  })

  test('expected cost is the median of earlier runs with the same executor', () => {
    const results = [
      { executor_configured: 'codex/gpt-6-luna', cost_usd: 0.3 },
      { executor_configured: 'codex/gpt-6-luna', cost_usd: 0.5 },
      { executor_configured: 'codex/gpt-6-luna', cost_usd: null },
      { cost_usd: 7.5 },
    ]
    expect(expectedCost(results, 'codex/gpt-6-luna')).toBeCloseTo(0.4)
    expect(expectedCost(results, 'claude/claude-opus-5-5')).toBeNull()
  })
})
