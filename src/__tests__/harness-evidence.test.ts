import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { BROWSER_UNAVAILABLE_EXIT } from '../browser/launch.ts'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import type { RunFailureKind } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import * as instinctStore from '../instincts/store.ts'
import { calcCost } from '../router/pricing.ts'
import * as roleRunner from '../router/role-runner.ts'
import * as attempts from '../run/attempts.ts'
import * as checkRunner from '../run/checks.ts'
import { CliFailure } from '../run/executors/cli-failure.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import { buildPrompt, previousFailureForTask } from '../run/prompt.ts'
import * as qaRunner from '../run/qa.ts'
import { parseCostBreakdownJson } from '../run/transcript-parser.ts'
import { loadTasks, saveTasks, updateTaskStatus } from '../tasks/loader.ts'
import type { Task } from '../tasks/schema.ts'

// F3.3 — every failure path of runTask leaves a row in `runs` AND returns
// a non-empty `runId` that resolves via getRun() to a real record. Two
// things under test, asserted for each of the 6 failure paths:
//   (a) TaskResult.runId is non-empty (not '')
//   (b) getRun(result.runId) returns a row whose .result field contains
//       the expected error message and whose .status === 'failed'
//
// The LLM provider is mocked via globalThis.fetch (same pattern as
// harness-retry.test.ts — every provider.chat() makes exactly one fetch,
// no race window). The DB is the real `~/.orchestos/db.sqlite` singleton
// (runMigrations() in beforeAll to guarantee the schema exists in a fresh
// CI environment). Each test queries the DB with the runId returned by
// runTask, so cross-test interference is impossible — no listRuns, no
// row-count assertions.
//
// docs/done/ideas-2026-07.md #20 (2026-07-05): this real DB is the SAME one the live dashboard
// reads from — User saw these fixture rows (task_id 'f3-3-evidence') show
// up as fake "Recent Runs" every time someone ran `bun test` locally. afterAll
// below deletes every row this file inserts so the dashboard stays clean.

const originalFetch = globalThis.fetch
const originalKey = process.env.OPENROUTER_API_KEY

beforeAll(async () => {
  const { runMigrations } = await import('../db/migrate.ts')
  runMigrations()
})

afterAll(() => {
  db.run("DELETE FROM runs WHERE task_id = 'f3-3-evidence'")
  db.run("DELETE FROM runs WHERE task_id LIKE 'f3-3-evidence-uso52-%'")
})

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = originalKey
})

function tmpDir(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-f3-3-')))
}

function openRouterResponse(
  content: string,
  promptTokens = 1,
  completionTokens = 1,
  model = 'mock/model',
) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
      model,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

type FetchHandler = (body: {
  model: string
  messages: Array<{ role: string; content: string }>
}) => Response | Error | Promise<Response | Error>

function installMockFetch(handlers: FetchHandler[]) {
  const calls: Array<{ model: string; messages: Array<{ role: string; content: string }> }> = []
  let i = 0
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    calls.push(body)
    const handler = handlers[i++]
    if (!handler) throw new Error(`mock fetch: no handler for call #${i}`)
    const result = await handler(body)
    if (result instanceof Error) throw result
    return result
  }) as unknown as typeof fetch
  return calls
}

const QA_CRITERION = 'out.txt contiene hello'

function qaJson(verdict: 'pass' | 'fail', reason: string): string {
  return JSON.stringify({
    verdict,
    reason,
    criteria: [
      {
        text: QA_CRITERION,
        pass: verdict === 'pass',
        evidence: { file: 'out.txt', excerpt: 'hello' },
      },
    ],
  })
}

function baseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'f3-3-evidence',
    description: 'F3.3 evidence test',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
}

async function callRunTask(
  task: ReturnType<typeof baseTask>,
  dir: string,
  modelOverride?: string,
  codes: boolean | null = null,
  requireSpec = false,
  sandboxBranch?: string,
) {
  const { runTask } = await import('../run/harness.ts')
  const { RunLogger } = await import('../run/logger.ts')
  const log = new RunLogger(dir, task.id)
  return runTask({
    readProfile: () => ({ codes }),
    projectRoot: dir,
    contextText: '',
    task,
    modelOverride,
    logger: log,
    sandboxMode: sandboxBranch ? 'worktree' : 'cwd',
    sandboxBranch,
    orcheConfig: {
      ...DEFAULT_CONFIG,
      requireSpec,
      roles: {
        executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
}

async function assertRowForFailure(
  task: ReturnType<typeof baseTask>,
  result: Awaited<ReturnType<typeof callRunTask>>,
  expectedSubstring: string,
  expectedKind?: RunFailureKind,
) {
  expect(result.runId).not.toBe('')
  expect(result.runId.length).toBeGreaterThan(0)
  const { getRun } = await import('../db/runs.ts')
  const row = getRun(result.runId)
  expect(row).not.toBeNull()
  if (expectedKind) expect(row!.failure_kind).toBe(expectedKind)
  expect(row!.task_id).toBe(task.id)
  const haystack = `${row!.result ?? ''} ${row!.qa_reason ?? ''}`
  expect(haystack).toContain(expectedSubstring)
}

describe('AUD.3 — una excepción inesperada deja una fila de run', () => {
  it('persiste el fallo del gate de spec antes de crear RunContext', async () => {
    const dir = tmpDir()
    try {
      const task = baseTask()
      const result = await callRunTask(task, dir, undefined, null, true)
      expect(result.status).toBe('failed')
      expect(result.runId).not.toBe('')
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)
      expect(row).not.toBeNull()
      expect(row!.failure_kind).toBe('unexpected')
      expect(row!.status).toBe('failed')
      expect(row!.task_id).toBe(task.id)
      expect(row!.result).toContain('requires an approved spec')
      expect(row!.model).toBe('unknown')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persiste el modelo resuelto si el middleware chain lanza', async () => {
    const middleware = await import('../run/middleware.ts')
    const chainSpy = spyOn(middleware, 'createChain').mockImplementation((() => ({
      use() {
        return this
      },
      async run() {
        throw new Error('boom')
      },
    })) as typeof middleware.createChain)
    const dir = tmpDir()
    try {
      const task = baseTask()
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('failed')
      expect(result.runId).not.toBe('')
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)
      expect(row).not.toBeNull()
      expect(row!.failure_kind).toBe('unexpected')
      expect(row!.status).toBe('failed')
      expect(row!.result).toContain('boom')
      expect(row!.model).toBe('mock/model')
    } finally {
      chainSpy.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('F3.3 — every failure path leaves a row in runs and a non-empty runId', () => {
  it('VER.1.1: verifies web output in the worktree even with declared checks', async () => {
    const dir = tmpDir()
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(['git', ...args], { cwd: dir })
      expect(result.exitCode).toBe(0)
    }
    git('init', '-b', 'main')
    git(
      '-c',
      'user.name=Harness fixture',
      '-c',
      'user.email=fixture@example.test',
      'commit',
      '--allow-empty',
      '-m',
      'fixture',
    )
    const engine = spyOn(singleShotEngine, 'run').mockResolvedValue({
      files: [{ path: 'index.html', content: '<h1>Verified website fixture</h1>' }],
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
      iterations: 1,
      costByIteration: [],
      log: [],
    })
    const checks = spyOn(checkRunner, 'runChecks').mockImplementation(async (items, root) => {
      expect(root).not.toBe(dir)
      expect(existsSync(join(root, 'index.html'))).toBe(true)
      return items.map(({ cmd }) => ({
        cmd,
        exitCode: 1,
        stdout: 'fixture check failed',
        stderr: '',
        elapsedMs: 1,
        timedOut: false,
      }))
    })
    try {
      const task = baseTask({ output: ['index.html'], checks: [{ cmd: 'bun run build' }] })
      const result = await callRunTask(task, dir, undefined, null, false, 'main')
      const { getRun } = await import('../db/runs.ts')
      const recorded = JSON.parse(getRun(result.runId)!.checks_json!) as Array<{ cmd: string }>
      expect(recorded).toHaveLength(2)
      expect(recorded[1]!.cmd).toContain('verify-web.ts')
      expect(recorded[1]!.cmd).toContain('--no-build')
      expect(recorded[1]!.cmd).toContain('/verify/local/f3-3-evidence/1')
    } finally {
      checks.mockRestore()
      engine.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persists a provider CliFailure quota kind', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'quota', 'key'].join('-')
    installMockFetch([() => new CliFailure({ kind: 'quota', message: 'quota exhausted' })])
    const dir = tmpDir()
    try {
      const task = baseTask()
      const result = await callRunTask(task, dir)
      await assertRowForFailure(task, result, 'quota exhausted', 'quota')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('F3.1 LLM call catch: provider that throws inserts a row with the error message', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => new Error('test provider boom 401')])

    const dir = tmpDir()
    try {
      const task = baseTask()
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('failed')
      await assertRowForFailure(task, result, 'test provider boom 401', 'auth')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('parse error: LLM returns text without <<<FILE:...>>> blocks inserts a row with the parse error', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('this response has no file blocks at all')])

    const dir = tmpDir()
    try {
      const task = baseTask()
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('failed')
      await assertRowForFailure(task, result, 'No <<<FILE:...>>>', 'parse')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('third parse error pauses the single task as exhausted', async () => {
    process.env.OPENROUTER_API_KEY = ['sk-', 'test-or-key'].join('')
    installMockFetch([() => openRouterResponse('no file blocks')])
    const dir = tmpDir()
    try {
      const task = baseTask({ retry_count: 2 })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('paused')
      expect(result.pauseCause).toBe('exhausted')
      expect(result.retryReason).toContain('parse error')
      await assertRowForFailure(task, result, 'No <<<FILE:...>>>', 'parse')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('third no-change attempt pauses the single task as exhausted', async () => {
    const engine = spyOn(singleShotEngine, 'run').mockResolvedValue({
      iterations: 1,
      costByIteration: [],
      log: [],
      files: [],
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
    })
    const dir = tmpDir()
    try {
      const outcomeSpy = spyOn(instinctStore, 'recordInstinctOutcome')
      const instinct = instinctStore.insertInstinct({
        trigger: 'LRN missing',
        action: 'check',
        confidence: 0.82,
        verified: true,
        source: 'manual',
      })
      try {
        const task = baseTask({ retry_count: 2 })
        const result = await callRunTask(task, dir)
        expect(result.status).toBe('paused')
        expect(result.pauseCause).toBe('exhausted')
        expect(result.retryReason).toBe('no changes')
        expect(outcomeSpy).not.toHaveBeenCalled()
        expect(instinctStore.getInstinct(instinct.id)!.confidence).toBe(0.82)
        await assertRowForFailure(task, result, 'no changes', 'output_missing')
      } finally {
        outcomeSpy.mockRestore()
        instinctStore.deleteInstinct(instinct.id)
      }
    } finally {
      engine.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('contract violation: LLM emits a protected path inserts a row with the violation', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:orchestos.config.yaml>>>\nhello\n<<<ENDFILE>>>'),
    ])

    const dir = tmpDir()
    try {
      const task = baseTask({ output: ['out.txt'] })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('failed')
      await assertRowForFailure(task, result, 'CONTRACT VIOLATION', 'contract')
      const { getRun } = await import('../db/runs.ts')
      expect(getRun(result.runId)!.status).toBe('blocked')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  for (const mode of ['cwd', 'worktree'] as const) {
    it(`VER.2: checks and QA run in the first attempt with a missing declared output in ${mode}`, async () => {
      process.env.OPENROUTER_API_KEY = ['test', 'uso52', 'key'].join('-')
      const qaSpy = spyOn(qaRunner, 'runQA')
      installMockFetch([
        () => openRouterResponse('<<<FILE:out-a.txt>>>\nhello\n<<<ENDFILE>>>'),
        () =>
          openRouterResponse(
            JSON.stringify({
              verdict: 'pass',
              reason: 'A contains the required text',
              criteria: [
                {
                  text: 'A contains hello',
                  pass: true,
                  evidence: { file: 'out-a.txt', excerpt: 'hello' },
                },
              ],
            }),
          ),
      ])
      const dir = tmpDir()
      try {
        const task = baseTask({
          id: `f3-3-evidence-uso52-${mode}`,
          output: ['out-a.txt', 'out-b.txt'],
          acceptance_criteria: ['A contains hello'],
          checks: [{ cmd: 'test -f out-a.txt' }],
        })
        const git = (...args: string[]) => {
          const result = Bun.spawnSync(['git', ...args], { cwd: dir })
          expect(result.exitCode).toBe(0)
          return result.stdout.toString().trim()
        }
        const branch = mode === 'worktree' ? 'main' : undefined
        if (branch) {
          git('init', '-b', branch)
          // El código de producción commitea dentro de este repo temporal.
          git('config', '--local', 'user.name', 'Harness fixture')
          git('config', '--local', 'user.email', 'fixture@example.test')
          git(
            '-c',
            'user.name=Harness fixture',
            '-c',
            'user.email=fixture@example.test',
            'commit',
            '--allow-empty',
            '-m',
            'fixture',
          )
        }
        const result = await callRunTask(task, dir, undefined, null, false, branch)
        expect(result.status).toBe('done')
        expect(qaSpy).toHaveBeenCalledTimes(1)
        expect(qaSpy.mock.calls[0]![0].checksResults).toEqual([
          expect.objectContaining({ cmd: 'test -f out-a.txt', exitCode: 0 }),
        ])
        expect(qaSpy.mock.calls[0]![0].written).toEqual([{ path: 'out-a.txt', content: 'hello\n' }])
        const { getRun } = await import('../db/runs.ts')
        const row = getRun(result.runId)!
        expect(row.failure_kind).toBeNull()
        expect(row.qa_verdict).toBe('pass')
        expect(row.result).toContain('Declarado, no creado: out-b.txt')
        expect(readFileSync(join(dir, 'out-a.txt'), 'utf8')).toContain('hello')
      } finally {
        qaSpy.mockRestore()
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('USO.61: a preexisting untouched output does not block other writes', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'uso52', 'key'].join('-')
    installMockFetch([() => openRouterResponse('<<<FILE:out-b.txt>>>\nworld\n<<<ENDFILE>>>')])
    const dir = tmpDir()
    try {
      writeFileSync(join(dir, 'out-a.txt'), 'preexisting')
      const task = baseTask({
        id: 'f3-3-evidence-uso52-preexisting',
        output: ['out-a.txt', 'out-b.txt'],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      expect(readFileSync(join(dir, 'out-a.txt'), 'utf8')).toBe('preexisting')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('USO.61: an absent historic output is not included in QA or required for success', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'uso52', 'key'].join('-')
    installMockFetch([
      () => openRouterResponse('<<<FILE:out-a.txt>>>\nhello\n<<<ENDFILE>>>'),
      () => openRouterResponse('<<<FILE:out-b.txt>>>\nworld\n<<<ENDFILE>>>'),
    ])
    const dir = tmpDir()
    try {
      const task = baseTask({
        id: 'f3-3-evidence-uso52-deleted',
        retry_count: 1,
        output: ['out-a.txt', 'out-b.txt'],
      })
      const first = await callRunTask(task, dir)
      expect(first.status).toBe('done')
      db.run("UPDATE runs SET failure_kind = 'output_missing', status = 'failed' WHERE id = ?", [
        first.runId,
      ])
      rmSync(join(dir, 'out-a.txt'))
      const second = await callRunTask({ ...task, retry_count: 2 }, dir)
      expect(second.status).toBe('done')
      const { getRun } = await import('../db/runs.ts')
      expect(getRun(second.runId)!.result).toContain('Declarado, no creado: out-a.txt')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('check fail: deterministic check exits non-zero inserts a row with the check failure', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>')])

    const dir = tmpDir()
    try {
      const task = baseTask({ output: ['out.txt'], checks: [{ cmd: 'false' }] })
      const result = await callRunTask(task, dir)
      expect(result.status).toMatch(/^(failed|retry)$/)
      await assertRowForFailure(task, result, 'check failed: false exit 1', 'check')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('TRUST.1: the stderr tail survives persistence and reaches attempt 2 prompt', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'trust', 'key'].join('-')
    installMockFetch([() => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>')])
    const dir = tmpDir()
    try {
      const task = baseTask({
        checks: [
          { cmd: `bun -e 'console.error("noise".repeat(1000)+"TRUST1-MARKER"),process.exit(1)'` },
        ],
      })
      saveTasks(dir, { version: 1, project: 'trust-test', tasks: [task] })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('retry')
      expect(result.retryReason).toEndWith('TRUST1-MARKER\n')
      const { getRun } = await import('../db/runs.ts')
      expect(getRun(result.runId)!.qa_reason).toBe(result.retryReason!)
      updateTaskStatus(dir, task.id, {
        status: 'pending',
        retry_count: 1,
        retry_reason: result.retryReason,
      })
      const persisted = loadTasks(dir).tasks[0]!
      const prompt = buildPrompt(
        persisted,
        '',
        dir,
        undefined,
        undefined,
        previousFailureForTask(persisted),
      )
      expect(prompt.userContent).toContain('TRUST1-MARKER')
      expect(prompt.userContent).toContain('--- stderr (tail) ---')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('QA fail: QA judge returns verdict=fail inserts a row with the QA reason', async () => {
    const outcomeSpy = spyOn(instinctStore, 'recordInstinctOutcome')
    const instinct = instinctStore.insertInstinct({
      trigger: 'LRN QA fail',
      action: 'check',
      confidence: 0.82,
      verified: true,
      source: 'manual',
    })
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>'),
      () => openRouterResponse(qaJson('fail', 'qa fail test reason')),
    ])

    const dir = tmpDir()
    try {
      writeFileSync(join(dir, 'out.txt'), 'original')
      const task = baseTask({
        output: ['out.txt'],
        acceptance_criteria: [QA_CRITERION],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('retry')
      expect(outcomeSpy).toHaveBeenCalledTimes(1)
      expect(outcomeSpy).toHaveBeenCalledWith(expect.arrayContaining([instinct.id]), 'fail')
      expect(instinctStore.getInstinct(instinct.id)!.confidence).toBeCloseTo(0.77)
      await assertRowForFailure(task, result, 'QA fail')
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.failure_kind).toBe('qa')
      expect(row.qa_verdict).toBe('fail')
      expect(row.qa_reason).toBe('qa fail test reason')
      const saved = `.orchestos/attempts/${result.runId}`
      expect(result.retryReason).toBe(
        `Opinión del juez QA (${row.qa_model}): qa fail test reason; rechazado guardado en ${saved}`,
      )
      expect(row.result).toContain(`rechazado guardado en ${saved}`)
      expect(readFileSync(join(dir, saved, 'files/out.txt'), 'utf8')).toBe('hello\n')
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('original')
      const fileDiffs = JSON.parse(row.file_diffs ?? '[]') as Array<{ path: string; diff: string }>
      expect(fileDiffs).toHaveLength(1)
      expect(fileDiffs[0]).toMatchObject({ path: 'out.txt' })
      expect(fileDiffs[0]?.diff).toContain('+hello')
    } finally {
      outcomeSpy.mockRestore()
      instinctStore.deleteInstinct(instinct.id)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('F4.3 — missing outputs does not false-positive when LLM emitted ./out-a.txt (normalized before compare)', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('<<<FILE:./out-a.txt>>>\nhello\n<<<ENDFILE>>>')])

    const dir = tmpDir()
    try {
      const task = baseTask({ output: ['./out-a.txt', 'out-b.txt'] })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.result).toContain('Declarado, no creado: out-b.txt')
      const resultText = `${row.result ?? ''} ${row.qa_reason ?? ''}`
      expect(resultText).not.toContain('out-a.txt,')
      expect(resultText).not.toContain('./out-a.txt')
      const blocked = JSON.parse(row.files_blocked ?? '[]') as string[]
      const authorized = JSON.parse(row.files_authorized ?? '[]') as string[]
      expect(authorized).toContain('out-a.txt')
      expect(authorized).not.toContain('./out-a.txt')
      expect(blocked).not.toContain('out-a.txt')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('ERP.5.1 — el revisor LLM corre solo con criterios o un gate de revisión', () => {
  const EXEC = () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>')

  it('sin criterios ni gates reales: runQA no se llama, skipped, qa_model null y motivo', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC])
    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask({ output: ['out.txt'] }), dir)
      expect(result.status).toBe('done')
      expect(calls.length).toBe(1)
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(result.qaVerdict).toBe('skipped')
      expect(row.failure_kind).toBeNull()
      expect(row.qa_verdict).toBe('skipped')
      expect(row.qa_model).toBeNull()
      expect(row.qa_reason).toBe('Sin revisión LLM y sin checks: nada verificó esta tarea')
      const breakdown = parseCostBreakdownJson(row.cost_breakdown_json)
      expect(breakdown).toHaveLength(1)
      expect(breakdown.some((entry) => entry.label === 'reviewer')).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sin criterios con checks verdes: conserva el conteo, comandos y evidencia sin declarar QA pass', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'trust', 'key'].join('-')
    const calls = installMockFetch([EXEC])
    const dir = tmpDir()
    try {
      const result = await callRunTask(
        baseTask({ checks: [{ cmd: 'test -f out.txt' }, { cmd: 'true' }] }),
        dir,
      )
      expect(result.status).toBe('done')
      expect(result.qaVerdict).toBe('skipped')
      expect(result.qaReason).toBe(
        'Sin revisión LLM (la tarea no declara criterios). Checks: 2 en verde: test -f out.txt, true',
      )
      expect(calls).toHaveLength(1)
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.failure_kind).toBeNull()
      expect(row.qa_verdict).toBe('skipped')
      expect(row.qa_reason).toBe(result.qaReason!)
      expect(JSON.parse(row.checks_json!)).toEqual([
        expect.objectContaining({ cmd: 'test -f out.txt', exitCode: 0 }),
        expect.objectContaining({ cmd: 'true', exitCode: 0 }),
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('con criterios de aceptación: runQA se llama', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC, () => openRouterResponse(qaJson('pass', 'ok'))])
    const dir = tmpDir()
    try {
      const task = baseTask({ output: ['out.txt'], acceptance_criteria: [QA_CRITERION] })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      expect(calls.length).toBe(2)
      const { getRun } = await import('../db/runs.ts')
      expect(getRun(result.runId)!.qa_model).not.toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('con un gate real aplicado (security-review por la descripción): runQA se llama', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC, () => openRouterResponse(qaJson('pass', 'ok'))])
    const dir = tmpDir()
    try {
      const task = baseTask({
        output: ['out.txt'],
        description: 'add a new authentication endpoint',
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      expect(calls.length).toBe(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('SK.3 profile requires review and security', () => {
  for (const installed of [false, true]) {
    it(`false reviews without criteria; security-audit installed=${installed}`, async () => {
      process.env.OPENROUTER_API_KEY = ['test', 'profile', 'key'].join('-')
      const calls = installMockFetch([
        () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>'),
        () => openRouterResponse(JSON.stringify({ verdict: 'pass', reason: 'reviewed' })),
      ])
      const dir = tmpDir()
      const originalHome = process.env.ORCHESTOS_HOME
      process.env.ORCHESTOS_HOME = dir
      try {
        if (installed) {
          const library = join(dir, '.orchestos', 'skills')
          mkdirSync(library, { recursive: true })
          writeFileSync(
            join(library, 'security-audit.yaml'),
            stringify({
              id: 'security-audit',
              version: '1.0.0',
              name: 'Security audit',
              description: 'Profile security audit',
              instructions: 'PROFILE SECURITY INSTRUCTIONS',
              targets: ['openai'],
            }),
          )
        }
        const result = await callRunTask(baseTask(), dir, undefined, false)
        expect(result.status).toBe('done')
        expect(result.qaVerdict).toBe('pass')
        expect(calls).toHaveLength(2)
        expect(
          calls[1]!.messages
            .map((message) => message.content)
            .join('\n')
            .includes('PROFILE SECURITY INSTRUCTIONS'),
        ).toBe(installed)
        const { getRun } = await import('../db/runs.ts')
        const gates = JSON.parse(getRun(result.runId)!.skill_gates_json!)
        expect(gates.filter((gate: { id: string }) => gate.id === 'security-audit')).toEqual([
          expect.objectContaining({
            id: 'security-audit',
            applied: installed,
            reason: installed ? 'perfil: el usuario no programa' : 'no instalada',
          }),
        ])
      } finally {
        if (originalHome === undefined) delete process.env.ORCHESTOS_HOME
        else process.env.ORCHESTOS_HOME = originalHome
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('true keeps review skipped without criteria and does not add the profile gate', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'profile', 'key'].join('-')
    const calls = installMockFetch([
      () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>'),
    ])
    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask(), dir, undefined, true)
      expect(result.status).toBe('done')
      expect(result.qaVerdict).toBe('skipped')
      expect(calls).toHaveLength(1)
      const { getRun } = await import('../db/runs.ts')
      expect(JSON.parse(getRun(result.runId)!.skill_gates_json!)).not.toContainEqual(
        expect.objectContaining({ id: 'security-audit' }),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('ERP.6.2 — el desglose incluye el costo del revisor después del ejecutor', () => {
  for (const usd of [0.0123, null]) {
    it(`revisor con usd=${usd}: conserva el costo del adaptador o lo declara desconocido`, async () => {
      const model = 'gpt-4o-mini'
      process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
      installMockFetch([
        () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 1000, 200),
      ])
      const originalRoleClient = roleRunner.roleClient
      // Exercise the real role adapter without invoking a CLI.
      const roleSpy = spyOn(roleRunner, 'roleClient').mockImplementation((cfg, role, opts) =>
        role === 'reviewer'
          ? roleRunner.clientFromAssignment(
              role,
              { agent: 'codex', model },
              {
                ...opts,
                deps: {
                  codex: async () => ({
                    text: qaJson('pass', 'reviewed'),
                    model,
                    inputTokens: 300,
                    outputTokens: 50,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    usd,
                    contextUsed: 350,
                    contextWindow: null,
                  }),
                },
              },
            )
          : originalRoleClient(cfg, role, opts),
      )
      const dir = tmpDir()
      try {
        const result = await callRunTask(
          baseTask({ acceptance_criteria: [QA_CRITERION] }),
          dir,
          'openai/gpt-4o',
        )
        expect(result.status).toBe('done')
        const { getRun } = await import('../db/runs.ts')
        const row = getRun(result.runId)!
        const breakdown = parseCostBreakdownJson(row.cost_breakdown_json)
        expect(breakdown).toHaveLength(2)
        const reviewer = breakdown[1]!
        expect(reviewer.model).toBe(model)
        expect(reviewer.label).toBe('reviewer')
        expect(reviewer.inputTokens).toBe(300)
        expect(reviewer.outputTokens).toBe(50)
        if (usd !== null) {
          expect(reviewer.costUsd).toBe(usd)
          expect(reviewer.source).not.toBe('unknown')
        } else {
          expect(reviewer.source).toBe('unknown')
          expect(reviewer.costUsd).toBe(0)
        }
        expect(
          Math.abs(breakdown.reduce((sum, entry) => sum + entry.costUsd, 0) - row.usd_cost),
        ).toBeLessThan(1e-9)
      } finally {
        roleSpy.mockRestore()
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  for (const verdict of ['pass', 'fail'] as const) {
    it(`QA ${verdict}: persiste los tokens y costo del revisor y la suma coincide con el total`, async () => {
      process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
      installMockFetch([
        () =>
          openRouterResponse(
            '<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>',
            1000,
            200,
            'openai/gpt-4o',
          ),
        () => openRouterResponse(qaJson(verdict, 'reviewed'), 300, 50, 'openai/gpt-4o-mini'),
      ])
      const dir = tmpDir()
      try {
        const task = baseTask({ acceptance_criteria: [QA_CRITERION] })
        const result = await callRunTask(task, dir, 'openai/gpt-4o')
        expect(result.status).toBe(verdict === 'pass' ? 'done' : 'retry')
        const { getRun } = await import('../db/runs.ts')
        const row = getRun(result.runId)!
        expect(row.qa_verdict).toBe(verdict)
        const breakdown = parseCostBreakdownJson(row.cost_breakdown_json)
        expect(breakdown).toHaveLength(2)
        expect(breakdown[0]?.label).not.toBe('reviewer')
        expect(breakdown[0]?.model).toBe('openai/gpt-4o')
        const reviewerCost = calcCost('openai/gpt-4o-mini', 300, 50)
        expect(reviewerCost).toBeGreaterThan(0)
        expect(breakdown[1]).toEqual({
          label: 'reviewer',
          model: 'openai/gpt-4o-mini',
          inputTokens: 300,
          outputTokens: 50,
          costUsd: reviewerCost,
        })
        expect(row.usd_cost).toBeGreaterThan(reviewerCost)
        expect(
          Math.abs(breakdown.reduce((sum, entry) => sum + entry.costUsd, 0) - row.usd_cost),
        ).toBeLessThan(1e-9)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

describe('USO.70.3 API recovery', () => {
  for (const kind of ['timeout', 'quota', 'rate-limit'] as const) {
    it(`${kind} pauses with a one-line reason, saves then rolls back created files`, async () => {
      process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
      const dir = tmpDir()
      const task = baseTask({ output: ['out.txt', 'new.txt'] })
      writeFileSync(join(dir, 'out.txt'), 'before')
      saveTasks(dir, { version: 1, project: 'test', tasks: [task] })
      const engine = spyOn(singleShotEngine, 'run').mockImplementation(async () => {
        writeFileSync(join(dir, 'out.txt'), 'unfinished')
        writeFileSync(join(dir, 'new.txt'), 'new work')
        throw new CliFailure({ kind, message: 'typed interruption\nwith detail' })
      })
      try {
        const result = await callRunTask(task, dir)
        expect(result.status).toBe('paused')
        expect(result.retryReason).not.toContain('\n')
        expect(result.resume).toBeUndefined()
        expect(result.saved_attempt).toBeTruthy()
        expect(loadTasks(dir).tasks[0]!.saved_attempt).toBe(result.saved_attempt)
        expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('before')
        expect(existsSync(join(dir, 'new.txt'))).toBe(false)
        expect(readFileSync(join(dir, result.saved_attempt!, 'files/new.txt'), 'utf8')).toBe(
          'new work',
        )
      } finally {
        engine.mockRestore()
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('round limit saves API output, and resume leaves user edits intact with saved path in prompt', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
    const dir = tmpDir()
    const task = baseTask()
    writeFileSync(join(dir, 'out.txt'), 'before')
    saveTasks(dir, { version: 1, project: 'test', tasks: [task] })
    const engine = spyOn(singleShotEngine, 'run').mockImplementation(async () => ({
      files: [{ path: 'out.txt', content: 'unfinished' }],
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
      iterations: 3,
      costByIteration: [],
      log: [],
      pauseReason: 'Round limit reached (3)',
    }))
    try {
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('paused')
      expect(result.runId).not.toBe('')
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('before')
      writeFileSync(join(dir, 'out.txt'), 'user edit')
      engine.mockImplementation(async (ctx) => {
        expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('user edit')
        expect(ctx.prompt.userContent).toContain(result.saved_attempt!)
        expect(ctx.prompt.userContent).toContain(
          'No se sobrescribieron cambios del usuario: out.txt',
        )
        throw new CliFailure({ kind: 'timeout', message: 'timeout' })
      })
      const resumed = await callRunTask(loadTasks(dir).tasks[0]!, dir)
      expect(resumed.status).toBe('paused')
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('user edit')
      expect(loadTasks(dir).tasks[0]!.retry_reason).toContain('No se sobrescribieron')
    } finally {
      engine.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resume restores the saved output before executing and clears its reference only on done', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
    const dir = tmpDir()
    const task = baseTask()
    writeFileSync(join(dir, 'out.txt'), 'before')
    saveTasks(dir, { version: 1, project: 'test', tasks: [task] })
    const engine = spyOn(singleShotEngine, 'run').mockImplementation(async () => ({
      files: [{ path: 'out.txt', content: 'unfinished' }],
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
      iterations: 3,
      costByIteration: [],
      log: [],
      pauseReason: 'Tope de rondas',
    }))
    try {
      const paused = await callRunTask(task, dir)
      expect(loadTasks(dir).tasks[0]!.saved_attempt).toBe(paused.saved_attempt)
      engine.mockImplementation(async () => {
        expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('unfinished')
        return {
          files: [{ path: 'out.txt', content: 'finished' }],
          inputTokens: 1,
          outputTokens: 1,
          usd: 0,
          iterations: 1,
          costByIteration: [],
          log: [],
        }
      })
      const resumed = await callRunTask(loadTasks(dir).tasks[0]!, dir)
      expect(resumed.status).toBe('done')
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('finished')
      updateTaskStatus(dir, task.id, { status: 'done' })
      expect(loadTasks(dir).tasks[0]!.saved_attempt).toBeUndefined()
    } finally {
      engine.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('failed saving never rolls back live work', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
    const dir = tmpDir()
    writeFileSync(join(dir, 'out.txt'), 'before')
    const task = baseTask()
    const engine = spyOn(singleShotEngine, 'run').mockImplementation(async () => {
      writeFileSync(join(dir, 'out.txt'), 'unsaved work')
      throw new CliFailure({ kind: 'timeout', message: 'timeout' })
    })
    const saving = spyOn(attempts, 'saveRejected').mockImplementation(() => {
      throw new Error('disk full')
    })
    try {
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('failed')
      expect(result.retryReason).toContain('disk full')
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('unsaved work')
    } finally {
      engine.mockRestore()
      saving.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('QA judge errors pause, save and restore without consuming retries', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
    const dir = tmpDir()
    writeFileSync(join(dir, 'out.txt'), 'before')
    const task = baseTask({ acceptance_criteria: ['useful'], retry_count: 1 })
    installMockFetch([() => openRouterResponse('<<<FILE:out.txt>>>\nunfinished\n<<<ENDFILE>>>')])
    const judge = spyOn(qaRunner, 'runQA').mockRejectedValue(new Error('judge unavailable'))
    try {
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('paused')
      expect(result.retryReason).toContain('QA no pudo revisar: judge unavailable')
      expect(task.retry_count).toBe(1)
      expect(readFileSync(join(dir, 'out.txt'), 'utf8')).toBe('before')
      expect(result.saved_attempt).toBeTruthy()
    } finally {
      judge.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('third contract failure pauses while ordinary failures remain failed', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'pause', 'key'].join('-')
    const dir = tmpDir()
    installMockFetch([
      () => openRouterResponse('<<<FILE:orchestos.config.yaml>>>\nprotected\n<<<ENDFILE>>>'),
    ])
    try {
      const result = await callRunTask(baseTask({ retry_count: 2 }), dir)
      expect(result.status).toBe('paused')
      expect(result.retryReason).toContain('contract violation')
      expect(result.retryReason).not.toContain('\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('VER.3.1 — los criterios ejecutables los resuelve código antes del juez', () => {
  const EXEC = () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>')

  it('un file que falla: retry con el motivo, qa fail y el juez no se llama', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC])
    const judge = spyOn(qaRunner, 'runQA')
    const dir = tmpDir()
    try {
      const task = baseTask({
        acceptance_criteria: [
          { kind: 'file', text: 'out.txt dice hello', path: 'out.txt', contains: 'hello' },
          { kind: 'file', text: 'existe la guía', path: 'docs/guia.md' },
          { kind: 'visual', text: 'se ve bien' },
        ],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('retry')
      expect(result.qaVerdict).toBe('fail')
      expect(result.qaReason).toContain('CRITERION 2 FAIL file "docs/guia.md": file not found')
      expect(result.qaReason).not.toContain('CRITERION 1')
      expect(judge).not.toHaveBeenCalled()
      expect(calls).toHaveLength(1)
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.failure_kind).toBe('check')
      expect(JSON.parse(row.qa_criteria_json!)).toEqual([
        {
          text: 'out.txt dice hello',
          kind: 'file',
          pass: true,
          evidence: { source: 'check', detail: 'contains "hello"' },
        },
        {
          text: 'existe la guía',
          kind: 'file',
          pass: false,
          evidence: { source: 'check', detail: 'file not found' },
        },
      ])
    } finally {
      judge.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('solo ejecutables en verde: qa skipped, sin juez y evidencia con source', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC])
    const dir = tmpDir()
    try {
      const task = baseTask({
        acceptance_criteria: [
          { kind: 'file', text: 'out.txt dice hello', path: 'out.txt', contains: 'hello' },
          { kind: 'command', text: 'el comando sale 0', cmd: 'true' },
        ],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      expect(result.qaVerdict).toBe('skipped')
      expect(calls).toHaveLength(1)
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.qa_verdict).toBe('skipped')
      expect(row.qa_model).toBeNull()
      expect(JSON.parse(row.qa_criteria_json!)).toEqual([
        expect.objectContaining({
          kind: 'file',
          pass: true,
          evidence: expect.objectContaining({ source: 'check' }),
        }),
        expect.objectContaining({
          kind: 'command',
          pass: true,
          evidence: { source: 'check', detail: 'exit 0' },
        }),
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('un command que falla vuelve al agente por el camino de check, sin juez', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([EXEC])
    const judge = spyOn(qaRunner, 'runQA')
    const dir = tmpDir()
    try {
      const task = baseTask({
        acceptance_criteria: [{ kind: 'command', text: 'sale 3', cmd: 'false', expect_exit: 3 }],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('retry')
      expect(result.qaReason).toContain('CRITERION 1 FAIL command "false": exit 1, expected 3')
      expect(judge).not.toHaveBeenCalled()
    } finally {
      judge.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.each([
    ['orchestos-fixture-missing-command', false, 'verifier'],
    ['test -f missing.txt', true, 'check'],
    ['orchestos-fixture-missing-command', true, 'check'],
    ['test -f ../missing.txt', false, 'verifier'],
  ] as const)('USO.93.3: %s, con aserción fallida adicional=%s', async (cmd, assertion, kind) => {
    process.env.OPENROUTER_API_KEY = ['test', 'uso93', 'key'].join('-')
    installMockFetch([EXEC])
    const { runGraph } = await import('../run/graph-runner.ts')
    const { getRun } = await import('../db/runs.ts')
    const dir = tmpDir()
    try {
      const task = baseTask({
        retry_count: qaRunner.MAX_RETRIES - 1,
        acceptance_criteria: [
          { kind: 'command', text: 'ejecuta el check', cmd },
          ...(assertion && cmd !== 'test -f missing.txt'
            ? [{ kind: 'command' as const, text: 'existe el archivo', cmd: 'test -f missing.txt' }]
            : []),
        ],
      })
      saveTasks(dir, { version: 1, project: 'test', tasks: [task] })
      const graph = await runGraph({
        projectRoot: dir,
        contextText: '',
        runTaskFn: ({ task: current }) => callRunTask(current, dir),
      })
      const [persisted] = loadTasks(dir).tasks
      expect(persisted!.status).toBe('paused')
      const run = getRun(persisted!.run_id!)!
      expect(run.failure_kind).toBe(kind)
      expect(persisted!.retry_count).toBe(task.retry_count + Number(kind === 'check'))
      expect(graph.tasks[0]?.error).toBe(persisted!.retry_reason)
      expect(JSON.parse(run.checks_json!)).toContainEqual(
        expect.objectContaining({ cmd, exitCode: expect.any(Number), stderr: expect.any(String) }),
      )
      if (kind === 'verifier') {
        expect(run.qa_verdict).toBeNull()
        expect(persisted!.retry_reason).toStartWith('no pude verificar: ')
        expect(persisted!.retry_reason).toContain(cmd)
      } else {
        expect(persisted!.retry_reason).toContain('test -f missing.txt')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('USO.93.3: un criterio de archivo ilegible no oculta un check que falla', async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'uso93', 'key'].join('-')
    installMockFetch([EXEC])
    const { runGraph } = await import('../run/graph-runner.ts')
    const { getRun } = await import('../db/runs.ts')
    const dir = tmpDir()
    const outside = tmpDir()
    try {
      symlinkSync(outside, join(dir, 'linked'))
      const task = baseTask({
        retry_count: qaRunner.MAX_RETRIES - 1,
        acceptance_criteria: [
          { kind: 'file', text: 'existe fuera', path: 'linked/x.txt' },
          { kind: 'command', text: 'existe el archivo', cmd: 'test -f missing.txt' },
        ],
      })
      saveTasks(dir, { version: 1, project: 'test', tasks: [task] })
      await runGraph({
        projectRoot: dir,
        contextText: '',
        runTaskFn: ({ task: current }) => callRunTask(current, dir),
      })
      const [persisted] = loadTasks(dir).tasks
      expect(getRun(persisted!.run_id!)!.failure_kind).toBe('check')
      expect(persisted!.retry_count).toBe(task.retry_count + 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('mezcla: sin capturas, un visual queda unverified sin llamar al juez', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([EXEC])
    const dir = tmpDir()
    try {
      const task = baseTask({
        acceptance_criteria: [
          { kind: 'file', text: 'solo-ejecutable', path: 'out.txt' },
          { kind: 'visual', text: QA_CRITERION },
        ],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('done')
      expect(result.qaReason).toContain('(1 unverified)')
      expect(calls).toHaveLength(1)
      const { getRun } = await import('../db/runs.ts')
      const stored = JSON.parse(getRun(result.runId)!.qa_criteria_json!)
      expect(stored).toEqual([
        expect.objectContaining({ kind: 'file', pass: true }),
        expect.objectContaining({
          kind: 'visual',
          source: 'judge',
          pass: true,
          unverified: true,
          reason: 'no screenshots: visual criterion not checked',
        }),
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('VER.3.1b — un navegador que no arranca es del sistema, no de la tarea', () => {
  it('pausa sin juez ni reintento y registra el motivo como fallo de navegador', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const calls = installMockFetch([
      // El Revisor escribe los escenarios ocultos a la vez que arranca el ejecutor.
      () => openRouterResponse('[]'),
      () => openRouterResponse('<<<FILE:index.html>>>\n<h1>hola</h1>\n<<<ENDFILE>>>'),
    ])
    const judge = spyOn(qaRunner, 'runQA')
    const checks = spyOn(checkRunner, 'runChecks').mockImplementation(async (items) =>
      items.map(({ cmd }) => ({
        cmd,
        exitCode: BROWSER_UNAVAILABLE_EXIT,
        stdout: 'browser unavailable: no chromium',
        stderr: '',
        elapsedMs: 1,
        timedOut: false,
      })),
    )
    const dir = tmpDir()
    try {
      const task = baseTask({
        output: ['index.html'],
        acceptance_criteria: [{ kind: 'dom', text: 'hay título', selector: 'h1' }],
      })
      const result = await callRunTask(task, dir)
      expect(result.status).toBe('paused')
      expect(result.pauseCause).toBeUndefined()
      expect(result.failureKind).toBe('browser')
      expect(result.qaReason).toBeUndefined()
      expect(result.retryReason).toContain('browser unavailable: no chromium')
      expect(result.retryReason).not.toContain('CRITERION')
      expect(judge).not.toHaveBeenCalled()
      expect(calls).toHaveLength(2)
      const { getRun } = await import('../db/runs.ts')
      expect(getRun(result.runId)!.failure_kind).toBe('browser')
    } finally {
      checks.mockRestore()
      judge.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
