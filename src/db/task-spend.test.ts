import { afterEach, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { insertRun, taskSpend } from './runs.ts'
import { db } from './sqlite.ts'

const taskId = `spend-${randomUUID()}`
afterEach(() => void db.run('DELETE FROM runs WHERE task_id = ?', [taskId]))

const run = (over: Partial<Parameters<typeof insertRun>[0]>) =>
  insertRun({
    project_id: null,
    prompt: 'p',
    task_class: 'code',
    model: 'm',
    provider: 'codex',
    skill_id: null,
    task_id: taskId,
    allowed_outputs: null,
    files_attempted: null,
    files_authorized: null,
    files_blocked: null,
    snapshot_before: null,
    snapshot_after: null,
    qa_verdict: null,
    qa_reason: null,
    status: 'failed',
    input_tokens: 0,
    output_tokens: 0,
    usd_cost: 0,
    elapsed_ms: 1,
    result: null,
    ...over,
  })

test('CUPO.1.3 every attempt counts its cached context, its review and an unknown price', () => {
  const first = run({
    input_tokens: 10,
    output_tokens: 5,
    cache_read_tokens: 100,
    cache_write_tokens: 20,
    usd_cost: 2,
    cost_breakdown_json: JSON.stringify([
      { label: 'external', costUsd: 1.5 },
      { label: 'reviewer', costUsd: 0.5 },
    ]),
  })
  const unknown = run({ input_tokens: 7, usd_unknown: true, status: 'done' })
  run({}) // re-verified without calling a model
  expect(taskSpend(taskId, null)).toEqual([
    { runId: first, failed: true, tokens: 135, usd: 2, reviewUsd: 0.5 },
    { runId: unknown, failed: false, tokens: 7, usd: null, reviewUsd: 0 },
  ])
  expect(taskSpend(taskId, 'other-project')).toEqual([])
})
