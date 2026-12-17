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
import { MAX_RETRIES } from '../run/qa.ts'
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

async function execute(root: string, task: Task, paths: string[], content?: string) {
  spyOn(singleShotEngine, 'run').mockResolvedValue({
    files: paths.map((path) => ({ path, content: content ?? `written ${path}` })),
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

for (const attempt of [0, 1, 2]) {
  test(`1 of 2 outputs, attempt ${attempt}: done with warning and original result`, async () => {
    const { root, task } = fixture(attempt)
    upsertProject(root, {} as Parameters<typeof upsertProject>[1], '')
    const result = await execute(root, task, ['a.txt'])
    expect(result.status).toBe('done')
    expect(result.qaVerdict).toBe('skipped')
    const summary = '1 file(s) written · Declarado, no creado: b.txt'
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

const page = 'src/pages/A.tsx'
const shell = "import App from '../App'\nexport default App\n"

for (const corrected of [true, false]) {
  test(`integrity correction: ${corrected ? 'fixes' : 'retains'} the reexport signal`, async () => {
    const { root, task } = fixture()
    task.output = [page]
    task.checks = [{ cmd: `test -f ${page}` }]
    const first = await execute(root, task, [page], shell)
    const firstRow = getRun(first.runId)
    expect(first.status).toBe('retry')
    expect(firstRow?.failure_kind).toBe('integrity')
    expect(firstRow?.status).toBe('failed')
    expect(firstRow?.qa_reason).toContain(page)
    expect(first.retryReason).toBe(firstRow?.qa_reason ?? undefined)
    expect(firstRow?.integrity_json).toContain('reexport-shell')
    expect(firstRow?.checks_json).toBeNull()

    const stored = loadTasks(root).tasks[0]!
    const second = await execute(
      root,
      { ...task, resume: stored.resume, retry_count: 1 },
      corrected ? [page] : [],
      'export default function A() { return <main /> }',
    )
    const secondRow = getRun(second.runId)
    expect(second.status).toBe('done')
    expect(secondRow?.failure_kind).toBeNull()
    expect(secondRow?.checks_json).toContain(task.checks[0]!.cmd)
    if (corrected) expect(secondRow?.integrity_json).toBeNull()
    else expect(secondRow?.integrity_json).toBe(firstRow?.integrity_json ?? undefined)
    expect(readFileSync(join(root, page), 'utf8')).toContain(
      corrected ? 'function A()' : 'export default App',
    )
  })
}

test('last attempt stores integrity on a failed check without an integrity retry', async () => {
  const { root, task } = fixture(MAX_RETRIES - 1)
  const result = await execute(
    root,
    { ...task, output: [page, 'missing.txt'], checks: [{ cmd: 'false' }] },
    [page],
    shell,
  )
  const row = getRun(result.runId)
  expect(result.status).toBe('paused')
  expect(row?.failure_kind).toBe('check')
  expect(row?.integrity_json).toContain('reexport-shell')
  expect(row?.result).toContain('Declarado, no creado: missing.txt')
})
