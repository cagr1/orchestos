import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import { reportTaskOutcome } from '../dashboard/handlers/task-report.ts'
import { createChatSession, deleteChatSession, listChatMessages } from '../db/chat-sessions.ts'
import { getProject, purgeProject, upsertProject } from '../db/projects.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'
import { git } from '../run/sandbox.ts'
import { loadTasks, saveTasks, updateTaskStatus } from '../tasks/loader.ts'
import type { Task } from '../tasks/schema.ts'

const roots: string[] = []
const tasks: string[] = []
const originalRun = singleShotEngine.run
afterEach(() => {
  singleShotEngine.run = originalRun
})
afterAll(() => {
  for (const id of tasks) db.run('DELETE FROM runs WHERE task_id = ?', [id])
  for (const root of roots) {
    const project = getProject(root)
    if (project) purgeProject(project.id)
    rmSync(root, { recursive: true, force: true })
  }
})

function fixture(retryCount = 0) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'uso72-')))
  roots.push(root)
  const task: Task = {
    id: `uso72-${randomUUID()}`,
    description: 'Write a.txt and b.txt',
    executor: 'openrouter',
    engine: 'single-shot',
    executor_model: 'mock/model',
    input: [],
    output: ['a.txt', 'b.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: retryCount,
  }
  tasks.push(task.id)
  expect(git(['init', '-b', 'main'], root).exitCode).toBe(0)
  expect(git(['config', 'user.name', 'Test'], root).exitCode).toBe(0)
  expect(git(['config', 'user.email', 'test@invalid'], root).exitCode).toBe(0)
  writeFileSync(join(root, '.gitignore'), '.orchestos/\n')
  saveTasks(root, { version: 1, project: 'USO.72', tasks: [task] })
  expect(git(['add', '.'], root).exitCode).toBe(0)
  expect(
    git(['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'fixture'], root)
      .exitCode,
  ).toBe(0)
  return { root, task }
}

async function execute(root: string, task: Task, paths: string[]) {
  spyOn(singleShotEngine, 'run').mockResolvedValue({
    files: paths.map((path) => ({ path, content: `written ${path}` })),
    inputTokens: 1,
    outputTokens: 1,
    usd: 0,
    iterations: 1,
    costByIteration: [],
    log: [],
  })
  return runTask({
    projectRoot: root,
    task,
    contextText: '',
    logger: new RunLogger(root, task.id),
    sandboxMode: 'worktree',
    sandboxBranch: 'main',
    readProfile: () => ({ codes: true }),
    modelOverride: 'mock/model',
    projectId: getProject(root)?.id,
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
}

test('1 of 2 outputs, first attempt: retries with output_missing and preserves the file', async () => {
  const { root, task } = fixture()
  const result = await execute(root, task, ['a.txt'])
  expect(result.status).toBe('retry')
  expect(result.qaReason).toBe('missing declared output(s): b.txt')
  expect(result.retryReason).toBe('missing declared output(s): b.txt')
  expect(getRun(result.runId)?.failure_kind).toBe('output_missing')
  expect(getRun(result.runId)?.status).toBe('failed')
  expect(readFileSync(join(result.resume!.worktree, 'a.txt'), 'utf8')).toBe('written a.txt')
})

for (const attempt of [1, 2]) {
  test(`1 of 2 outputs, attempt ${attempt}: done with warning and original result`, async () => {
    const { root, task } = fixture(attempt)
    upsertProject(root, {} as Parameters<typeof upsertProject>[1], '')
    const result = await execute(root, task, ['a.txt'])
    expect(result.status).toBe('done')
    expect(result.qaVerdict).toBe('skipped')
    const summary = 'done · incomplete: missing b.txt · 1 file(s) written'
    expect(getRun(result.runId)?.result).toBe(summary)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('written a.txt')
    updateTaskStatus(root, task.id, { status: 'done' })
    const session = createChatSession({ agent: 'api' })
    try {
      reportTaskOutcome(root, session.id, task.id, getProject(root)!.id)
      expect(listChatMessages(session.id)[0]?.taskReport?.summary).toBe(summary)
      expect(summary).not.toContain('\n')
    } finally {
      deleteChatSession(session.id)
    }
  })
}

test('2 of 2 outputs: done without warning', async () => {
  const { root, task } = fixture()
  const result = await execute(root, task, ['a.txt', 'b.txt'])
  expect(result.status).toBe('done')
  expect(getRun(result.runId)?.result).toBe('2 file(s) written')
})

for (const attempt of [0, 2]) {
  test(`0 of 2 outputs, attempt ${attempt}: keeps the existing no-changes behavior`, async () => {
    const { root, task } = fixture(attempt)
    const result = await execute(root, task, [])
    expect(result.status).toBe(attempt === 0 ? 'retry' : 'paused')
    expect(result.qaReason).toBe('no changes')
    expect(getRun(result.runId)?.failure_kind).toBe('output_missing')
    expect(existsSync(join(root, 'a.txt'))).toBe(false)
  })
}

test('retry can deliver the preserved partial output without new writes', async () => {
  const { root, task } = fixture()
  const first = await execute(root, task, ['a.txt'])
  expect(first.status).toBe('retry')
  const stored = loadTasks(root).tasks[0]!
  const second = await execute(root, { ...stored, retry_count: 1 }, [])
  expect(second.status).toBe('done')
  expect(getRun(second.runId)?.result).toContain('done · incomplete: missing b.txt')
  expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('written a.txt')
})
