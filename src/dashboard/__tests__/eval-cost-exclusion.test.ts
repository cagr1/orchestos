import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { db } from '../../db/sqlite.ts'
import { handleApiHealth } from '../handlers/setup.ts'
import { handleApiUsage } from '../handlers/usage.ts'

const noBrowser = async () => ({ available: false, channel: null })

const suffix = randomUUID()
const controlRunId = `cost-control-${suffix}`
const evalRunId = `cost-eval-${suffix}`
const controlModel = `control-${suffix}`
const evalModel = `eval-${suffix}`
const now = new Date().toISOString()

function insertFixtureRun(id: string, model: string, cost: number): void {
  db.run(
    `INSERT INTO runs
      (id, prompt, task_class, model, provider, status, input_tokens, output_tokens, usd_cost, elapsed_ms, created_at)
     VALUES (?, 'fixture', 'test', ?, 'claude', 'done', 10, 5, ?, 1, ?)`,
    [id, model, cost, now],
  )
}

describe('dashboard cost queries include all runs', () => {
  beforeAll(() => {
    insertFixtureRun(controlRunId, controlModel, 1.25)
    insertFixtureRun(evalRunId, evalModel, 99)
  })

  afterAll(() => {
    db.run('DELETE FROM runs WHERE id IN (?, ?)', [controlRunId, evalRunId])
  })

  test('GET /api/usage includes every run', async () => {
    const response = await handleApiUsage()
    const body = (await response.json()) as {
      byDayModel: Array<{ model: string; usd: number; runs: number }>
    }

    expect(body.byDayModel.find((row) => row.model === controlModel)).toMatchObject({
      usd: 1.25,
      runs: 1,
    })
    expect(body.byDayModel.find((row) => row.model === evalModel)).toMatchObject({
      usd: 99,
      runs: 1,
    })
  })

  test('GET /api/health costLast7d uses the same total', async () => {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const expected =
      db
        .query<{ total: number }, string>(
          `SELECT COALESCE(SUM(runs.usd_cost), 0) AS total
         FROM runs
         WHERE runs.created_at >= ?`,
        )
        .get(cutoff)?.total ?? 0

    const response = await handleApiHealth(process.cwd(), noBrowser)
    expect(await response.json()).toMatchObject({
      costLast7d: expected,
      costLast7dPartial: false,
    })
  })
})

test('Usage and Health mark unpriced runs while retaining measured spend', async () => {
  const unknownModel = `unknown-${suffix}`
  const ids = [`unpriced-${suffix}`, `partial-${suffix}`]
  const before = await (await handleApiHealth(process.cwd(), noBrowser)).json()
  try {
    for (const [index, id] of ids.entries()) {
      db.run(
        `INSERT INTO runs
          (id, prompt, task_class, model, provider, status, input_tokens, output_tokens,
           usd_cost, usd_unknown, elapsed_ms, created_at)
         VALUES (?, 'fixture', 'test', ?, 'codex', 'done', 10, 5, ?, 1, 1, ?)`,
        [id, index === 0 ? unknownModel : `partial-${unknownModel}`, index === 0 ? 0 : 0.01, now],
      )
    }

    const response = await handleApiUsage()
    const usage = (await response.json()) as {
      byDayModel: Array<{ model: string }>
      byHour: Array<{ model: string }>
      totalUsdPartial: boolean
      totals: { orchestos: { usdPartial: boolean } }
    }
    const health = await (await handleApiHealth(process.cwd(), noBrowser)).json()
    for (const rows of [usage.byDayModel, usage.byHour]) {
      expect(rows.find((row) => row.model === unknownModel)).toMatchObject({
        priced: false,
        usd: null,
        runs: 1,
      })
      expect(rows.find((row) => row.model === `partial-${unknownModel}`)).toMatchObject({
        priced: false,
        usd: 0.01,
        runs: 1,
      })
    }
    expect(usage.totalUsdPartial).toBe(true)
    expect(usage.totals.orchestos.usdPartial).toBe(true)
    expect(health).toMatchObject({ costLast7dPartial: true })
    expect(health.costLast7d).toBeCloseTo(before.costLast7d + 0.01, 8)
  } finally {
    db.run('DELETE FROM runs WHERE id IN (?, ?)', ids)
  }
})
