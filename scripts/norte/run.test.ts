import { describe, expect, test } from 'bun:test'
import { countCosts, summarize, verdictFor, webFailures } from './run.mjs'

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
