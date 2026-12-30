import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { deleteInstinct, insertInstinct, setInstinctStatus } from '../../instincts/store.ts'
import { handleApiHealth } from '../handlers/setup.ts'

let root = ''
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('PUL.1 Health counts every task that needs attention, including plain failures', async () => {
  root = mkdtempSync(join(tmpdir(), 'orchestos-health-'))
  const task = (status: string) => ({
    id: status.replace('_', '-'),
    description: status,
    executor: 'openrouter',
    input: [],
    output: ['a.txt'],
    depends_on: [],
    acceptance_criteria: ['a'],
    status,
  })
  writeFileSync(
    join(root, 'tasks.yaml'),
    stringify({
      version: 1,
      project: 'health',
      tasks: ['done', 'pending', 'failed', 'failed_permanent', 'paused'].map(task),
    }),
  )
  const res = await handleApiHealth(root, async () => ({ available: false, channel: null }))
  const body = (await res.json()) as { blockedTasks: { id: string; status: string }[] }
  expect(body.blockedTasks.map((t) => t.id)).toEqual(['failed', 'failed-permanent', 'paused'])
  expect(body.blockedTasks.map((t) => t.status)).toEqual(['failed', 'failed_permanent', 'paused'])
})

test('PUL.10 Health counts proposed lessons, not the ones already turned off', async () => {
  root = mkdtempSync(join(tmpdir(), 'orchestos-health-'))
  const pending = async () => {
    const res = await handleApiHealth(root, async () => ({ available: false, channel: null }))
    return ((await res.json()) as { pendingApproval: { unverifiedInstincts: number } })
      .pendingApproval.unverifiedInstincts
  }
  const before = await pending()
  const lesson = insertInstinct({ trigger: 't', action: 'a', verified: false, source: 'auto' })
  try {
    expect(await pending()).toBe(before + 1)
    setInstinctStatus(lesson.id, 'retired')
    expect(await pending()).toBe(before)
  } finally {
    deleteInstinct(lesson.id)
  }
})
