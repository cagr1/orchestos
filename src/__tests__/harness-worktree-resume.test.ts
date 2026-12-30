import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import { requestTaskRun } from '../dashboard/handlers/chat.ts'
import { handleApiRunsRevert } from '../dashboard/handlers/runs.ts'
import { INTERRUPTED_REASON, reconcileTaskRuns } from '../dashboard/handlers/task-run-reconcile.ts'
import {
  handleApiTasksApply,
  handleApiTasksBulkDelete,
  handleApiTasksDelete,
  loadTaskRows,
} from '../dashboard/handlers/tasks.ts'
import { createChatSession, listChatMessages } from '../db/chat-sessions.ts'
import { getProject, purgeProject, updateProjectSettings, upsertProject } from '../db/projects.ts'
import { getRunSteps } from '../db/run-steps.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { insertTaskLaunch } from '../db/task-launches.ts'
import { upsertTaskRunWatch } from '../db/task-run-watch.ts'
import { deleteInstinct, insertInstinct } from '../instincts/store.ts'
import { _resetCatalog } from '../router/model-catalog.ts'
import { recordAttempt } from '../run/attempts.ts'
import { pausedAfterRecovery } from '../run/executors/agent-recovery.ts'
import { CliFailure } from '../run/executors/cli-failure.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import { runGraph } from '../run/graph-runner.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'
import { createWorktree, git, openWorktree, syncWorktreeWithProject } from '../run/sandbox.ts'
import { loadTasks, saveTasks, updateTaskStatus } from '../tasks/loader.ts'
import type { Task } from '../tasks/schema.ts'

// Cada test crea worktrees y hace merges con git real; en CI pasan de los 5 s por defecto.
setDefaultTimeout(15_000)

const previous = { home: process.env.ORCHESTOS_HOME, key: process.env.OPENROUTER_API_KEY }
let qaOutput = ''
const original = { spawn: Bun.spawn, which: Bun.which, fetch: globalThis.fetch }
const roots: string[] = []
const home = mkdtempSync(join(tmpdir(), 'uso61b-home-'))
mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
writeFileSync(
  join(home, '.orchestos', 'cache', 'models.json'),
  JSON.stringify({
    schemaVersion: 2,
    fetchedAt: Date.now(),
    models: {
      'openai/gpt-6-luna': {
        contextLength: 400000,
        priceIn: 2,
        priceOut: 10,
        supportsReasoning: true,
      },
      'anthropic/claude-haiku-4-5': { contextLength: 200000, priceIn: 1, priceOut: 5 },
    },
  }),
)
beforeAll(() => {
  process.env.ORCHESTOS_HOME = home
  process.env.OPENROUTER_API_KEY = 'test-key'
  _resetCatalog()
})
afterEach(() => {
  Bun.spawn = original.spawn
  Bun.which = original.which
  globalThis.fetch = original.fetch
})
afterAll(() => {
  db.run("DELETE FROM runs WHERE task_id = 'uso61b-task'")
  if (previous.home === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = previous.home
  if (previous.key === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = previous.key
  _resetCatalog()
  for (const root of [...roots, home]) rmSync(root, { recursive: true, force: true })
})
function fixture(overrides: Partial<Task> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'uso61b-repo-')))
  roots.push(root)
  const task: Task = {
    id: 'uso61b-task',
    description: 'Fix the implementation',
    executor: 'openrouter',
    engine: 'codex',
    executor_model: 'openai/gpt-6-luna',
    input: [],
    output: ['out.txt'],
    acceptance_criteria: ['The output is useful'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
  for (const args of [
    ['init', '-b', 'main'],
    ['config', 'user.name', 'Test'],
    ['config', 'user.email', 'test@invalid'],
  ])
    expect(git(args, root).exitCode).toBe(0)
  writeFileSync(join(root, '.gitignore'), '.orchestos/\n')
  writeFileSync(join(root, 'untouched.txt'), 'keep')
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  expect(git(['add', '-A'], root).exitCode).toBe(0)
  expect(
    git(['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'fixture'], root)
      .exitCode,
  ).toBe(0)
  return { root, task }
}
function fakeCli(
  _engine: 'codex' | 'external',
  run: (cmd: string[], cwd: string, attempt: number) => object[],
) {
  let count = 0
  const calls: { args: string[]; input: Promise<string>; cwd: string }[] = []
  Bun.which = ((bin: string) =>
    bin === 'codex' || bin === 'claude' ? '/fake/cli' : original.which(bin)) as typeof Bun.which
  Bun.spawn = ((args: string[], opts: any) => {
    if (args[0] === 'false' || args[0] === 'grep' || args[0] === 'sh')
      return original.spawn(args, opts)
    let input = ''
    const call = {
      args,
      cwd: opts.cwd,
      input: opts.stdin instanceof Blob ? opts.stdin.text() : Promise.resolve(''),
    }
    calls.push(call)
    const events = run(args, opts.cwd, ++count)
    qaOutput = existsSync(join(opts.cwd, 'out.txt'))
      ? readFileSync(join(opts.cwd, 'out.txt'), 'utf8')
      : ''
    const output = events.map((event) => JSON.stringify(event)).join('\n') + '\n'
    return {
      pid: undefined,
      stdin: {
        write(text: string) {
          input += text
        },
        end() {
          call.input = Promise.resolve(input)
        },
      },
      stdout: new Blob([output]).stream(),
      stderr: new Blob(['']).stream(),
      exited: Promise.resolve(0),
      kill() {},
    }
  }) as unknown as typeof Bun.spawn
  return calls
}
const codexDone = () => [
  { type: 'thread.started', thread_id: 'session-61' },
  { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
]
const claudeDone = () => [
  {
    type: 'result',
    session_id: 'session-61',
    num_turns: 1,
    result: 'done',
    total_cost_usd: 0.001,
    usage: { input_tokens: 10, output_tokens: 5 },
  },
]
function reviewer(verdict: 'pass' | 'fail') {
  globalThis.fetch = (async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              verdict,
              reason: verdict === 'pass' ? 'ok' : 'fix the output',
              criteria: [
                {
                  text: 'The output is useful',
                  pass: verdict === 'pass',
                  evidence: { file: 'out.txt', excerpt: qaOutput },
                },
              ],
            }),
          },
        },
      ],
      usage: { prompt_tokens: 2, completion_tokens: 2 },
    })) as unknown as typeof fetch
}
/** Un rechazo del juez con el trabajo conservado y la tarea parada, a la espera de Apply. */
async function pausedAfterRejection(root: string, task: Task) {
  const result = await execute(root, task)
  expect(result.status).toBe('retry')
  updateTaskStatus(root, task.id, { status: 'paused' })
  return result
}
async function execute(root: string, task: Task) {
  const result = await runTask({
    projectRoot: root,
    contextText: '',
    task,
    logger: new RunLogger(root, task.id),
    sandboxMode: 'worktree',
    sandboxBranch: 'main',
    modelOverride: task.executor_model,
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: {
          agent: task.engine === 'external' ? 'claude' : 'codex',
          model: task.executor_model!,
        },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
  updateTaskStatus(root, task.id, {
    run_id: result.runId,
    resume: result.resume,
    retry_reason: result.retryReason,
    retry_count:
      task.retry_count + (result.status === 'retry' || result.status === 'paused' ? 1 : 0),
    qa_verdict: result.qaVerdict,
    status:
      result.status === 'done'
        ? 'done'
        : result.status === 'retry' || result.status === 'pending'
          ? 'pending'
          : result.status === 'paused'
            ? 'paused'
            : 'failed_permanent',
  })
  return result
}

for (const { name, edit, warnings, invariant, verifyFirst } of [
  { name: 'reexport', edit: "export { value } from './value'\n", warnings: ['reexport-shell'] },
  { name: 'long line', edit: 'x'.repeat(401), warnings: ['minified-line'] },
  { name: 'fewer asserts', edit: 'test("a", run)', warnings: ['asserts 1→0'] },
  {
    name: 'fewer asserts with skip',
    edit: 'test.skip("a", run)',
    warnings: ['asserts 1→0'],
    invariant: 'skip/only 0→1',
  },
  { name: 'only', edit: 'test.only("a", () => expect(1).toBe(1))', invariant: 'skip/only 0→1' },
  { name: 'deleted test', edit: null, invariant: 'test borrado' },
  { name: 'check config', edit: '{}', invariant: 'config modificada' },
  {
    name: 'verify-first reexport',
    edit: "export { value } from './value'\n",
    warnings: ['reexport-shell'],
    verifyFirst: true,
  },
]) {
  test(`NAT.5.3 integrity: ${name}`, async () => {
    const path = name === 'check config' ? 'biome.json' : 'sample.test.ts'
    const newFile = name.includes('reexport') || name === 'long line'
    const { root, task } = fixture({ checks: [{ cmd: 'grep -qx ready out.txt' }] })
    upsertProject(root, {} as never, '')
    if (!newFile) {
      writeFileSync(
        join(root, path),
        path === 'biome.json'
          ? '{"linter":{"enabled":true}}'
          : 'test("a", () => expect(1).toBe(1))',
      )
      expect(git(['add', path], root).exitCode).toBe(0)
      expect(git(['commit', '-m', 'integrity baseline'], root).exitCode).toBe(0)
    }
    const writeEdits = (cwd: string) => {
      writeFileSync(join(cwd, 'out.txt'), 'ready')
      if (edit === null) rmSync(join(cwd, path))
      else writeFileSync(join(cwd, path), edit)
    }
    if (verifyFirst) {
      const wt = createWorktree(task.id, 'main', root)
      task.resume = { worktree: wt.path, branch: wt.branch, base: 'main' }
      task.verify_first = true
      writeEdits(wt.path)
      saveTasks(root, { version: 1, project: 'test', tasks: [task] })
    }
    const calls = fakeCli('codex', (_args, cwd) => {
      writeEdits(cwd)
      return codexDone()
    })
    reviewer('pass')

    const result = await execute(root, task)
    const run = getRun(result.runId)
    expect(result.status).toBe(invariant ? 'retry' : 'done')
    expect(loadTasks(root).tasks[0]?.retry_count).toBe(invariant ? 1 : 0)
    expect(calls).toHaveLength(verifyFirst ? 0 : 1)
    for (const warning of warnings ?? []) {
      expect(run?.integrity_json).toContain(warning)
      expect(result.retryReason ?? '').not.toContain(warning)
    }
    if (invariant) {
      expect(run?.failure_kind).toBe('integrity')
      expect(run?.integrity_json).toContain(invariant)
      expect(result.retryReason).toContain(invariant)
      expect(run?.checks_json).toBeNull()
    } else {
      expect(run?.checks_json).toContain('grep -qx ready out.txt')
      expect(run?.qa_verdict).toBe('pass')
    }
  })
}

for (const preserved of ['passing', 'failing', 'empty', 'absent'] as const) {
  test(`VER.5.2 verifies preserved work first: ${preserved}`, async () => {
    const check = 'grep -qx ready out.txt'
    const { root, task } = fixture({
      acceptance_criteria: [],
      checks: [{ cmd: check }],
      retry_count: 2,
    })
    if (preserved !== 'absent') {
      const wt = createWorktree(task.id, 'main', root)
      task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: 'session-61' }
      if (preserved !== 'empty')
        writeFileSync(join(wt.path, 'out.txt'), preserved === 'passing' ? 'ready' : 'unfinished')
    }
    const resume = task.resume
    const marked = { ...task, verify_first: true }
    saveTasks(root, { version: 1, project: 'test', tasks: [marked] })
    const calls = fakeCli('codex', (_args, cwd) => {
      writeFileSync(join(cwd, 'out.txt'), 'ready')
      return codexDone()
    })
    const lesson = insertInstinct({
      trigger: task.description,
      action: 'check',
      verified: true,
      source: 'manual',
    })
    const result = await execute(root, marked).finally(() => deleteInstinct(lesson.id))
    const lessonIds = JSON.parse(getRun(result.runId)!.instinct_ids_json!)
    const stored = loadTasks(root).tasks[0]!
    expect(stored.verify_first).toBeUndefined()
    if (preserved === 'empty' || preserved === 'absent') {
      expect(lessonIds).toEqual([lesson.id])
      expect(result.status).toBe('done')
      expect(calls).toHaveLength(1)
      return
    }
    expect(calls).toHaveLength(0)
    expect(lessonIds).toEqual([])
    expect(getRun(result.runId)).toMatchObject({
      input_tokens: 0,
      output_tokens: 0,
      model: task.executor_model,
      executor_reply: null,
    })
    expect(
      getRunSteps(task.id)
        .filter((step) => step.type === 'phase')
        .map((step) => step.label),
    ).toEqual(preserved === 'failing' ? ['checks'] : ['checks', 'reviewer'])
    if (preserved === 'failing') {
      expect(result.status).toBe('pending')
      expect(stored).toMatchObject({ status: 'pending', retry_count: 2 })
      expect(stored.resume).toMatchObject({ worktree: resume!.worktree, branch: resume!.branch })
      expect(stored.resume?.session_id).toBeUndefined()
      expect(stored.retry_reason).toContain(check)
      expect((await execute(root, stored)).status).toBe('done')
      expect(calls).toHaveLength(1)
      expect(calls[0]!.args).not.toContain('resume')
      expect(await calls[0]!.input).toContain(check)
    } else {
      expect(result.status).toBe('done')
      expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('ready')
    }
  })
}

test('USO.93.3 — una pausa del verificador conserva verify-first: no se re-ejecuta al agente', async () => {
  const { root, task } = fixture({
    acceptance_criteria: [{ kind: 'command', text: 'corre el check', cmd: "sh -c 'exit 127'" }],
  })
  const wt = createWorktree(task.id, 'main', root)
  task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: 'session-61' }
  writeFileSync(join(wt.path, 'out.txt'), 'ready')
  const marked = { ...task, verify_first: true }
  saveTasks(root, { version: 1, project: 'test', tasks: [marked] })
  const calls = fakeCli('codex', () => codexDone())
  const first = await execute(root, marked)
  expect(first.status).toBe('paused')
  expect(calls).toHaveLength(0)
  // retry_count lo decide graph-runner (cubierto en harness-evidence); aquí, solo verify-first.
  expect(loadTasks(root).tasks[0]).toMatchObject({ verify_first: true })
})

const unavailableBrowser = "sh -c 'echo browser unavailable; exit 69' verify-web.ts"

for (const scenario of [
  { kind: 'missing CLI', reason: 'CLI no disponible', calls: 2 },
  { kind: 'CLI exit', reason: 'codex produced no turn.completed event', calls: 1 },
  { kind: 'missing fork', reason: 'fork-point: missing', calls: 1 },
  { kind: 'missing resume fork', reason: 'fork-point: missing', calls: 0 },
  { kind: 'empty QA', reason: 'QA response not parseable', calls: 1 },
  { kind: 'incomplete QA', reason: 'QA response must include exactly', calls: 0 },
  { kind: 'browser', reason: 'browser unavailable', calls: 0 },
  { kind: '429', reason: '429 Too Many Requests', calls: 1 },
  { kind: 'project exit', reason: 'Project build subprocess exited with code 1', calls: 2 },
  { kind: 'product check', reason: 'false', calls: 2 },
  { kind: 'valid QA rejection', reason: 'fix the output', calls: 2 },
]) {
  test(`NAT.5.1 — ${scenario.kind} conserva el trabajo y cobra según la causa`, async () => {
    const productCheck = scenario.kind === 'product check'
    const charges =
      productCheck || scenario.kind === 'valid QA rejection' || scenario.kind === 'project exit'
    const browser = scenario.kind === 'browser'
    const verifyFirst =
      browser ||
      scenario.kind === 'incomplete QA' ||
      scenario.kind === 'missing resume fork' ||
      scenario.kind === 'CLI exit'
    const cmd = browser ? unavailableBrowser : 'false'
    const { root, task } = fixture({
      retry_count: 1,
      ...(browser || productCheck
        ? { acceptance_criteria: [{ kind: 'command', text: 'Run the check', cmd }] }
        : {}),
      ...(verifyFirst ? { verify_first: true } : {}),
    })
    const witness = Buffer.from('preserved work\r\n')
    if (scenario.kind === 'CLI exit') {
      writeFileSync(join(root, 'out.txt'), witness)
      expect(git(['add', 'out.txt'], root).exitCode).toBe(0)
      expect(git(['commit', '-m', 'witness'], root).exitCode).toBe(0)
    }
    const wt = createWorktree(task.id, 'main', root)
    task.resume = { worktree: wt.path, branch: wt.branch, base: 'main' }
    writeFileSync(join(wt.path, 'out.txt'), witness)
    saveTasks(root, { version: 1, project: 'test', tasks: [task] })
    if (scenario.kind === 'missing resume fork')
      expect(
        git(['config', '--unset', `branch.${wt.branch}.orchestosForkPoint`], root).exitCode,
      ).toBe(0)

    let unavailable = false
    const attempts: number[] = []
    const calls = fakeCli('codex', (_args, cwd, attempt) => {
      attempts.push(loadTasks(root).tasks[0]!.retry_count)
      writeFileSync(join(cwd, 'out.txt'), witness)
      if (scenario.kind === 'missing CLI') {
        unavailable = attempt === 1
        throw new Error('Executable not found in $PATH: "codex"')
      }
      if (scenario.kind === 'CLI exit') return []
      if (scenario.kind === '429')
        return [{ type: 'turn.failed', error: { message: '429 Too Many Requests' } }]
      if (scenario.kind === 'project exit')
        return [
          {
            type: 'turn.failed',
            error: {
              message: 'Project build subprocess exited with code 1: SyntaxError in out.txt',
            },
          },
        ]
      if (scenario.kind === 'missing fork') {
        const branch = git(['symbolic-ref', '--short', 'HEAD'], cwd).stdout
        expect(
          git(['config', '--unset', `branch.${branch}.orchestosForkPoint`], cwd).exitCode,
        ).toBe(0)
      }
      return codexDone()
    })
    const fakeWhich = Bun.which
    Bun.which = ((binary: string, options?: Parameters<typeof Bun.which>[1]) => {
      if (binary === 'codex' && unavailable) {
        unavailable = false
        return null
      }
      return fakeWhich(binary, options)
    }) as typeof Bun.which
    const wait = spyOn(Bun, 'sleep').mockResolvedValue(undefined)
    if (scenario.kind === 'valid QA rejection') reviewer('fail')
    else
      globalThis.fetch = (async () =>
        Response.json({
          choices: [
            {
              message: {
                content: scenario.kind === 'empty QA' ? '' : '{"verdict":"pass","reason":"ok"}',
              },
            },
          ],
        })) as unknown as typeof fetch
    const diagnose = async () => {
      throw new Error('Diagnosis unavailable in fixture')
    }

    try {
      const result = await runGraph({
        projectRoot: root,
        contextText: '',
        sandboxMode: 'worktree',
        diagnoseFn: diagnose,
        orcheConfig: {
          ...DEFAULT_CONFIG,
          roles: {
            executor: { agent: 'codex', model: task.executor_model! },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
        },
      })
      const stored = loadTasks(root).tasks[0]!
      if (scenario.kind === 'valid QA rejection') {
        expect(stored).toMatchObject({ status: 'done', retry_count: 2, qa_verdict: 'fail' })
        expect(attempts).toEqual([1, 2])
        expect(calls).toHaveLength(scenario.calls)
        expect(readFileSync(join(root, 'out.txt'))).toEqual(witness)
        return
      }
      expect(result.tasks[0]?.outcome).toBe('paused')
      expect(stored.retry_count).toBe(charges ? 3 : 1)
      expect(stored.retry_reason).toContain(scenario.reason)
      expect(stored.resume?.worktree).toBe(wt.path)
      expect(readFileSync(join(wt.path, 'out.txt'))).toEqual(witness)
      expect(calls).toHaveLength(scenario.calls)
      if (verifyFirst) expect(stored.verify_first).toBe(true)
      // Only an executor that returned leaves work that can be verified without it.
      if (scenario.kind === '429') expect(stored.resume?.finished).toBeUndefined()
      if (scenario.kind === 'empty QA' || scenario.kind === 'product check')
        expect(stored.resume?.finished).toBe(true)
      if (charges) expect(attempts).toEqual([1, 2])
      if (scenario.kind === 'missing CLI') expect(wait).toHaveBeenCalledWith(60_000)
    } finally {
      wait.mockRestore()
    }
  })
}

test('VER.5.2 — verify-first no gasta el turno de corrección de integridad del agente', async () => {
  const { root, task } = fixture({
    acceptance_criteria: [],
    checks: [{ cmd: 'grep -qx ready out.txt' }],
    output: ['out.txt', 'sample.test.ts'],
  })
  writeFileSync(join(root, 'sample.test.ts'), 'test("a", run)\n')
  expect(git(['add', 'sample.test.ts'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'baseline test'], root).exitCode).toBe(0)
  const wt = createWorktree(task.id, 'main', root)
  task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: 'session-61' }
  writeFileSync(join(wt.path, 'out.txt'), 'ready')
  writeFileSync(join(wt.path, 'sample.test.ts'), 'test.skip("a", run)\n')
  const marked = { ...task, verify_first: true }
  saveTasks(root, { version: 1, project: 'test', tasks: [marked] })
  // El agente deja el archivo intacto: la señal sigue y debe recibir su turno de corrección.
  const calls = fakeCli('codex', () => codexDone())
  const first = await execute(root, marked)
  expect(first.status).toBe('pending')
  expect(calls).toHaveLength(0)
  const second = await execute(root, loadTasks(root).tasks[0]!)
  expect(calls).toHaveLength(1)
  expect(second.status).toBe('retry')
  expect(getRun(second.runId)?.failure_kind).toBe('integrity')
})

test('QA failure → same files and branch in a clean codex thread → success clears worktree and resume', async () => {
  const { root, task } = fixture()
  const calls = fakeCli('codex', (args, cwd, attempt) => {
    if (attempt === 1) writeFileSync(join(cwd, 'out.txt'), 'first attempt')
    else {
      expect(args).not.toContain('resume')
      expect(args).not.toContain('session-61')
      expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toBe('first attempt')
      writeFileSync(join(cwd, 'out.txt'), 'corrected')
    }
    return codexDone()
  })
  reviewer('fail')
  const first = await execute(root, task)
  expect(first.status, JSON.stringify(first)).toBe('retry')
  const stored = loadTasks(root).tasks[0]!
  expect(stored.resume?.session_id).toBeUndefined()
  expect(existsSync(stored.resume!.worktree)).toBe(true)
  expect(git(['worktree', 'list', '--porcelain'], root).stdout).toContain(stored.resume!.branch)
  reviewer('pass')
  const second = await execute(root, stored)
  expect(second.status).toBe('done')
  expect(await calls[0]!.input).not.toContain('intento anterior')
  expect(calls[1]!.cwd).toBe(calls[0]!.cwd)
  expect(await calls[1]!.input).toContain('fix the output')
  expect(await calls[1]!.input).toContain(
    'Corrige solo los puntos listados sobre tu trabajo actual',
  )
  // A clean thread needs the whole task, the rejection once and what is already there.
  expect(await calls[1]!.input).toContain(task.description)
  expect(await calls[1]!.input).toContain('Archivos que cambió: out.txt')
  expect((await calls[1]!.input).split('fix the output')).toHaveLength(2)
  expect(loadTasks(root).tasks[0]!.resume).toBeUndefined()
  expect(existsSync(stored.resume!.worktree)).toBe(false)
  expect(git(['branch', '--list', stored.resume!.branch], root).stdout).toBe('')
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('corrected')
})

test('merge conflict returns to the same worktree and session, then resolves on retry', async () => {
  const { root, task } = fixture()
  writeFileSync(join(root, 'out.txt'), 'original\n')
  expect(git(['add', 'out.txt'], root).exitCode).toBe(0)
  expect(
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'original output'],
      root,
    ).exitCode,
  ).toBe(0)
  const calls = fakeCli('codex', (_args, cwd, attempt) => {
    if (attempt === 1) {
      writeFileSync(join(cwd, 'out.txt'), 'task\n')
      writeFileSync(join(root, 'out.txt'), 'base advanced\n')
      expect(git(['add', 'out.txt'], root).exitCode).toBe(0)
      expect(
        git(
          [
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@invalid',
            'commit',
            '-m',
            'base advanced',
          ],
          root,
        ).exitCode,
      ).toBe(0)
    } else {
      expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toContain('<<<<<<< ')
      expect(git(['rev-parse', '--verify', 'MERGE_HEAD'], cwd).exitCode).toBe(0)
      writeFileSync(join(cwd, 'out.txt'), 'base advanced\ntask\n')
    }
    return codexDone()
  })
  reviewer('pass')
  const first = await execute(root, task)
  expect(first.status).toBe('retry')
  expect(first.retryReason).toContain('La rama `main` avanzó')
  expect(first.retryReason).not.toContain('unexpected')
  expect(first.resume?.session_id).toBe('session-61')
  expect(getRun(first.runId)!.failure_kind).toBe('merge_conflict')
  const second = await execute(root, loadTasks(root).tasks[0]!)
  expect(second.status, JSON.stringify(second)).toBe('done')
  expect(calls[1]!.cwd).toBe(calls[0]!.cwd)
  expect(await calls[1]!.input).toContain(first.retryReason!)
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('base advanced\ntask\n')
  expect(existsSync(first.resume!.worktree)).toBe(false)
}, 15_000)

for (const marker of ['<<<<<<< task', '>>>>>>> main']) {
  test(`remaining ${marker} fails before checks and QA`, async () => {
    const { root, task } = fixture({ checks: [{ cmd: 'false' }] })
    let checks = 0
    let qa = 0
    fakeCli('codex', (_args, cwd) => {
      writeFileSync(join(cwd, 'out.txt'), `${marker}\nunresolved\n`)
      return codexDone()
    })
    const spawn = Bun.spawn
    Bun.spawn = ((args: string[], options: any) => {
      if (args[0] === 'false') checks++
      return spawn(args, options)
    }) as typeof Bun.spawn
    globalThis.fetch = (async () => {
      qa++
      throw new Error('QA must not run')
    }) as unknown as typeof fetch
    const result = await execute(root, task)
    expect(result.status).toBe('retry')
    expect(result.retryReason).toContain('Quedan marcadores de conflicto en: out.txt')
    expect(getRun(result.runId)!.failure_kind).toBe('merge_conflict')
    expect(result.resume?.session_id).toBe('session-61')
    expect(checks).toBe(0)
    expect(qa).toBe(0)
    expect(readFileSync(join(result.resume!.worktree, 'out.txt'), 'utf8')).toContain(marker)
  })
}

for (const engine of ['codex', 'external'] as const) {
  test(`${engine}: unavailable session falls back to full prompt over preserved files`, async () => {
    const { root, task } = fixture({
      engine,
      executor_model: engine === 'codex' ? 'openai/gpt-6-luna' : 'anthropic/claude-haiku-4-5',
    })
    const wt = createWorktree(task.id, 'main', root)
    writeFileSync(join(wt.path, 'out.txt'), 'prior work')
    task.resume = { worktree: wt.path, branch: wt.branch, session_id: 'missing-session' }
    task.retry_count = 0
    task.retry_reason = 'fix this reason'
    const calls = fakeCli(engine, (args, cwd, attempt) => {
      expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toBe('prior work')
      if (attempt === 1) {
        expect(args).toContain(engine === 'codex' ? 'resume' : '--resume')
        return engine === 'codex'
          ? [{ type: 'error', message: 'session not found' }]
          : [
              {
                type: 'result',
                is_error: true,
                errors: ['No conversation found with session ID: missing-session'],
              },
            ]
      }
      expect(args).not.toContain(engine === 'codex' ? 'resume' : '--resume')
      return engine === 'codex' ? codexDone() : claudeDone()
    })
    reviewer('pass')
    const result = await execute(root, task)
    expect(result.status, JSON.stringify(result)).toBe('done')
    expect(calls.length).toBe(2)
    const full = await calls[1]!.input
    expect(full).toContain('Task: Fix the implementation')
    expect(full).toContain('PREVIOUS ATTEMPT FAILED')
    expect(full).toContain('El worktree ya contiene tu intento anterior')
  })
}

test('paused QA rejection preserves work; Apply merges effective paths, leaves verdict intact and cleans resume', async () => {
  const { root, task } = fixture()
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'still useful')
    writeFileSync(join(cwd, 'extra.txt'), 'extra')
    rmSync(join(cwd, 'untouched.txt'))
    mkdirSync(join(cwd, 'dist'))
    writeFileSync(join(cwd, 'dist', 'build.js'), 'build')
    return codexDone()
  })
  reviewer('fail')
  await pausedAfterRejection(root, task)
  const stored = loadTasks(root).tasks[0]!
  expect(stored.status).toBe('paused')
  expect(loadTaskRows(root)[0]!.resume).toEqual(stored.resume)
  const response = await handleApiTasksApply(
    new URL(`http://localhost/api/tasks/${task.id}/apply`),
    root,
  )
  expect(response.status).toBe(200)
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('still useful')
  expect(readFileSync(join(root, 'extra.txt'), 'utf8')).toBe('extra')
  expect(existsSync(join(root, 'untouched.txt'))).toBe(false)
  expect(existsSync(join(root, 'dist', 'build.js'))).toBe(false)
  const applied = loadTasks(root).tasks[0]!
  expect(applied).toMatchObject({
    status: 'done',
    qa_verdict: 'fail',
    retry_reason: 'Aplicado por el usuario pese a QA',
  })
  expect(applied.resume).toBeUndefined()
  expect(existsSync(stored.resume!.worktree)).toBe(false)
  expect(
    (await handleApiTasksApply(new URL(`http://localhost/api/tasks/${task.id}/apply`), root))
      .status,
  ).toBe(409)
})

test('failed checks retain worktree even when exhausted, without calling QA', async () => {
  const { root, task } = fixture({ retry_count: 2, checks: [{ cmd: 'false' }] })
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'failed check work')
    return codexDone()
  })
  globalThis.fetch = (() => {
    throw new Error('QA must not run')
  }) as unknown as typeof fetch
  const result = await execute(root, task)
  expect(result.status).toBe('paused')
  expect(readFileSync(join(result.resume!.worktree, 'out.txt'), 'utf8')).toBe('failed check work')
  expect(result.retryReason).not.toContain('\n')
})

test('openWorktree rejects another repo, wrong branch and missing paths; stale resume starts fresh', async () => {
  const { root, task } = fixture()
  const wt = createWorktree(task.id, 'main', root)
  const other = fixture().root
  expect(openWorktree(other, wt.path, wt.branch)).toBeNull()
  expect(openWorktree(root, wt.path, 'main')).toBeNull()
  expect(openWorktree(root, join(root, 'missing'), wt.branch)).toBeNull()
  task.resume = { worktree: join(root, 'missing'), branch: wt.branch, session_id: 'stale' }
  fakeCli('codex', (args, cwd) => {
    expect(args).not.toContain('resume')
    writeFileSync(join(cwd, 'out.txt'), 'fresh')
    return codexDone()
  })
  reviewer('pass')
  expect((await execute(root, task)).status).toBe('done')
  expect(loadTasks(root).tasks[0]!.resume).toBeUndefined()
})

test('Apply uses the preserved base when the project is on another branch', async () => {
  const { root, task } = fixture({ status: 'failed_permanent', qa_verdict: 'fail' })
  const wt = createWorktree(task.id, 'main', root)
  writeFileSync(join(wt.path, 'out.txt'), 'preserved work')
  task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: 'session-61' }
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  expect(git(['checkout', '-b', 'active'], root).exitCode).toBe(0)
  writeFileSync(join(root, 'active.txt'), 'active branch only')
  expect(git(['add', 'active.txt'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'active branch'], root).exitCode).toBe(0)
  const activeHead = git(['rev-parse', 'active'], root).stdout
  const mainHead = git(['rev-parse', 'main'], root).stdout

  const response = await handleApiTasksApply(
    new URL(`http://localhost/api/tasks/${task.id}/apply`),
    root,
  )

  expect(response.status, await response.text()).toBe(200)
  expect(git(['show', 'main:out.txt'], root).stdout).toBe('preserved work')
  expect(git(['rev-parse', 'main'], root).stdout).not.toBe(mainHead)
  expect(git(['rev-parse', 'active'], root).stdout).toBe(activeHead)
  expect(git(['show', 'active:out.txt'], root).exitCode).not.toBe(0)
  expect(readFileSync(join(root, 'active.txt'), 'utf8')).toBe('active branch only')
  expect(loadTasks(root).tasks[0]).toMatchObject({ status: 'done', qa_verdict: 'fail' })
  expect(loadTasks(root).tasks[0]!.resume).toBeUndefined()
  expect(existsSync(wt.path)).toBe(false)
  expect(git(['worktree', 'list', '--porcelain'], root).stdout).not.toContain(wt.branch)
  expect(git(['branch', '--list', wt.branch], root).stdout).toBe('')
})

test('graph persists resume intact when the harness has insufficient output budget', async () => {
  const { root, task } = fixture({ description: 'context '.repeat(210000) })
  const wt = createWorktree(task.id, 'main', root)
  writeFileSync(join(wt.path, 'out.txt'), 'keep prior work')
  task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: 'session-61' }
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  const calls = fakeCli('codex', () => {
    throw new Error('Executor must not run without context budget')
  })
  globalThis.fetch = (() => {
    throw new Error('No LLM request expected')
  }) as unknown as typeof fetch

  const result = await runGraph({
    projectRoot: root,
    contextText: '',
    sandboxMode: 'worktree',
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: { agent: 'codex', model: task.executor_model! },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })

  expect(result.tasks).toHaveLength(1)
  expect(result.tasks[0]).toMatchObject({ outcome: 'paused', usd_cost: 0 })
  const stored = loadTasks(root).tasks[0]!
  expect(stored.status).toBe('paused')
  expect(stored.retry_reason).toContain('context insuficiente:')
  expect(stored.retry_reason).toContain('se necesitan al menos 2048')
  expect(stored.resume).toEqual(task.resume)
  expect(stored.retry_count).toBe(0)
  expect(calls).toHaveLength(0)
  expect(readFileSync(join(wt.path, 'out.txt'), 'utf8')).toBe('keep prior work')
  expect(git(['worktree', 'list', '--porcelain'], root).stdout).toContain(wt.branch)
  expect(git(['branch', '--list', wt.branch], root).stdout).not.toBe('')
})

for (const mode of ['individual', 'bulk'] as const) {
  test(`${mode} deletion removes preserved worktrees and branches only for selected tasks`, async () => {
    const { root, task } = fixture({ status: 'failed_permanent' })
    const tasks = [task, { ...task, id: 'uso61b-second' }, { ...task, id: 'uso61b-keep' }]
    const worktrees = tasks.map((item) => {
      const wt = createWorktree(item.id, 'main', root)
      recordAttempt(root, `.orchestos/attempts/${item.id}`, item.id)
      writeFileSync(join(wt.path, 'out.txt'), item.id)
      item.resume = { worktree: wt.path, branch: wt.branch, base: 'main', session_id: item.id }
      return wt
    })
    saveTasks(root, { version: 1, project: 'test', tasks })
    const ids = mode === 'individual' ? [task.id] : [task.id, tasks[1]!.id]

    const response =
      mode === 'individual'
        ? handleApiTasksDelete(new URL(`http://localhost/api/tasks/${task.id}`), root)
        : await handleApiTasksBulkDelete(
            new Request('http://localhost/api/tasks/bulk-delete', {
              method: 'POST',
              body: JSON.stringify({ ids }),
            }),
            root,
          )

    expect(response.status, await response.text()).toBe(200)
    expect(loadTasks(root).tasks.map(({ id }) => id)).toEqual(
      tasks.filter(({ id }) => !ids.includes(id)).map(({ id }) => id),
    )
    const listed = git(['worktree', 'list', '--porcelain'], root).stdout
    for (const [index, item] of tasks.entries()) {
      expect(existsSync(join(root, '.orchestos/attempts', item.id))).toBe(!ids.includes(item.id))
      const wt = worktrees[index]!
      if (ids.includes(item.id)) {
        expect(existsSync(wt.path)).toBe(false)
        expect(listed).not.toContain(wt.branch)
        expect(listed).not.toContain(wt.path)
        expect(git(['branch', '--list', wt.branch], root).stdout).toBe('')
      } else {
        expect(readFileSync(join(wt.path, 'out.txt'), 'utf8')).toBe(item.id)
        expect(listed).toContain(wt.branch)
        expect(loadTasks(root).tasks.find(({ id }) => id === item.id)!.resume).toEqual(item.resume)
      }
    }
  })
}

for (const changed of [true, false]) {
  test(`USO.70.1 executor error with changed=${changed} preserves only nonempty worktree`, async () => {
    const { root, task } = fixture()
    let worktreePath = ''
    fakeCli('codex', (_args, cwd) => {
      worktreePath = cwd
      if (changed) writeFileSync(join(cwd, 'out.txt'), 'unfinished work')
      throw new Error('executor crashed')
    })
    const result = await execute(root, task)
    expect(result.status).toBe('failed')
    expect(result.retryReason).toContain('executor crashed')
    expect(existsSync(worktreePath)).toBe(changed)
    const stored = loadTasks(root).tasks[0]!
    if (changed) {
      expect(result.resume?.worktree).toBe(worktreePath)
      expect(stored.resume).toEqual(result.resume)
      expect(readFileSync(join(worktreePath, 'out.txt'), 'utf8')).toBe('unfinished work')
    } else {
      expect(result.resume).toBeUndefined()
      expect(stored.resume).toBeUndefined()
      expect(result.retryReason).not.toContain('Trabajo conservado')
    }
  })
}

test('USO.70.2 QA exception pauses the harness, preserves work and does not spend retries', async () => {
  const { root, task } = fixture({ retry_count: 1 })
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'work awaiting review')
    return codexDone()
  })
  globalThis.fetch = (async () => {
    throw new Error('reviewer unavailable')
  }) as unknown as typeof fetch
  const result = await runTask({
    projectRoot: root,
    contextText: '',
    task,
    logger: new RunLogger(root, task.id),
    sandboxMode: 'worktree',
    sandboxBranch: 'main',
    modelOverride: task.executor_model,
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: { agent: 'codex', model: task.executor_model! },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
  expect(result.status).toBe('paused')
  expect(result.retryReason).toContain('QA no pudo revisar: reviewer unavailable')
  expect(result.qaVerdict).toBeUndefined()
  expect(task.retry_count).toBe(1)
  expect(loadTasks(root).tasks[0]!.retry_count).toBe(1)
  expect(result.resume?.finished).toBe(true)
  expect(readFileSync(join(result.resume!.worktree, 'out.txt'), 'utf8')).toBe(
    'work awaiting review',
  )
  const run = getRun(result.runId)!
  expect(run.failure_kind).toBe('unexpected')
  expect(run.qa_verdict).toBeNull()
  expect(run.qa_reason).toContain('QA no pudo revisar: reviewer unavailable')
})

test('SIGKILL after worktree creation leaves a paused task with durable resume', async () => {
  const { root, task } = fixture({ engine: 'single-shot', executor_model: 'mock/model' })
  const script = join(home, 'kill-runner.ts')
  const ready = join(home, 'kill-runner-ready')
  const modulePath = (path: string) =>
    JSON.stringify(fileURLToPath(new URL(`../${path}`, import.meta.url)))
  writeFileSync(
    script,
    `
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { runMigrations } from ${modulePath('db/migrate.ts')}
    import { DEFAULT_CONFIG } from ${modulePath('config/schema.ts')}
    import { loadTasks } from ${modulePath('tasks/loader.ts')}
    import { runTask } from ${modulePath('run/harness.ts')}
    import { RunLogger } from ${modulePath('run/logger.ts')}
    import { singleShotEngine } from ${modulePath('run/executors/single-shot.ts')}
    runMigrations()
    const root = ${JSON.stringify(root)}
    const task = loadTasks(root).tasks[0]
    singleShotEngine.run = async (ctx) => {
      writeFileSync(join(ctx.effectiveRoot, 'out.txt'), 'work before SIGKILL')
      writeFileSync(${JSON.stringify(ready)}, 'ready')
      setInterval(() => {}, 1000)
      return await new Promise(() => {})
    }
    await runTask({ projectRoot: root, task, contextText: '', logger: new RunLogger(root, task.id), sandboxMode: 'worktree', sandboxBranch: 'main', orcheConfig: { ...DEFAULT_CONFIG, roles: { executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' }, reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' } } } })
  `,
  )
  updateTaskStatus(root, task.id, { status: 'running' })
  upsertProject(root, {} as never, '')
  const project = getProject(root)!
  const proc = original.spawn([process.execPath, script], {
    cwd: root,
    env: { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const output = new Response(proc.stderr).text()
  try {
    const deadline = Date.now() + 15_000
    while (!existsSync(ready) && Date.now() < deadline) await Bun.sleep(25)
    expect(existsSync(ready)).toBe(true)
    const before = loadTasks(root).tasks[0]!
    expect(before.resume?.worktree).toBeTruthy()
    proc.kill('SIGKILL')
    await proc.exited
    upsertTaskRunWatch({
      root,
      task_id: task.id,
      project_id: project.id,
      session_id: null,
      pid: proc.pid,
    })
    reconcileTaskRuns({ probe: () => false, schedule: () => ({ stop() {} }) }).stop()
    const after = loadTasks(root).tasks[0]!
    expect(after.status).toBe('paused')
    expect(after.retry_reason).toBe(INTERRUPTED_REASON)
    expect(after.resume).toEqual(before.resume)
    expect(readFileSync(join(after.resume!.worktree, 'out.txt'), 'utf8')).toBe(
      'work before SIGKILL',
    )
  } finally {
    proc.kill('SIGKILL')
    await proc.exited
    const stderr = await output
    if (!existsSync(ready)) console.error(stderr)
    purgeProject(project.id)
    db.run('DELETE FROM task_run_watch WHERE root = ?', [root])
  }
}, 30_000)

test('typed timeout pauses a worktree attempt with durable resume and one-line reason', async () => {
  const { root, task } = fixture({ engine: 'single-shot' })
  const engine = spyOn(singleShotEngine, 'run').mockImplementation(async (ctx) => {
    expect(loadTasks(root).tasks[0]!.resume?.worktree).toBe(ctx.effectiveRoot)
    writeFileSync(join(ctx.effectiveRoot, 'out.txt'), 'unfinished on timeout')
    throw new CliFailure({ kind: 'timeout', message: 'provider stopped\nmore detail' })
  })
  try {
    const result = await runTask({
      projectRoot: root,
      contextText: '',
      task,
      logger: new RunLogger(root, task.id),
      sandboxMode: 'worktree',
      sandboxBranch: 'main',
      modelOverride: task.executor_model,
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
    expect(result.status).toBe('paused')
    expect(result.retryReason).toBe('provider stopped more detail')
    expect(result.resume).toEqual(loadTasks(root).tasks[0]!.resume)
    expect(readFileSync(join(result.resume!.worktree, 'out.txt'), 'utf8')).toBe(
      'unfinished on timeout',
    )
  } finally {
    engine.mockRestore()
  }
})

test('NAT.5.2: an approval pause persists the worktree and reason without charging an attempt', async () => {
  const { root, task } = fixture({ engine: 'single-shot', retry_count: 1 })
  const reason = 'Aprobación rechazada: mkdir one'
  const engine = spyOn(singleShotEngine, 'run').mockImplementation(async (ctx) => {
    writeFileSync(join(ctx.effectiveRoot, 'out.txt'), 'unfinished after denial')
    return pausedAfterRecovery(
      ctx.model,
      'ses_1',
      { inputTokens: 40, outputTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0, usd: 0.06 },
      reason,
    )
  })
  try {
    const result = await runGraph({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'worktree',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
    expect(result.tasks[0]?.outcome).toBe('paused')
    const stored = loadTasks(root).tasks.find(({ id }) => id === task.id)
    expect(stored).toMatchObject({ retry_count: 1, retry_reason: reason })
    expect(stored?.resume?.worktree).toBeDefined()
    expect(stored?.resume?.finished).toBeUndefined()
    expect(stored?.resume?.worktree).toBeDefined()
    expect(readFileSync(join(stored!.resume!.worktree, 'out.txt'), 'utf8')).toBe(
      'unfinished after denial',
    )
    expect(getRun(stored!.run_id!)).toMatchObject({ cli_session_id: 'ses_1' })
  } finally {
    engine.mockRestore()
  }
})

for (const passes of [false, true]) {
  test(`approval rechecks the advanced base (passes: ${passes})`, async () => {
    const { root, task } = fixture({ checks: [{ cmd: 'grep -qx keep untouched.txt' }] })
    fakeCli('codex', (_args, cwd) => {
      writeFileSync(join(cwd, 'out.txt'), 'approved')
      return codexDone()
    })
    reviewer('pass')
    const review = globalThis.fetch
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      writeFileSync(join(root, 'untouched.txt'), passes ? 'keep' : 'changed')
      writeFileSync(join(root, 'base.txt'), 'base advanced')
      expect(git(['add', 'untouched.txt', 'base.txt'], root).exitCode).toBe(0)
      expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
      return review(...args)
    }) as typeof fetch

    const result = await execute(root, task)
    expect(readFileSync(join(root, 'base.txt'), 'utf8')).toBe('base advanced')
    if (passes) {
      expect(result.status).toBe('done')
      expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
    } else {
      expect(result.status).toBe('retry')
      expect(result.retryReason).toContain(
        'la base cambió y grep -qx keep untouched.txt falla sobre ella:',
      )
      expect(getRun(result.runId)?.failure_kind).toBe('check')
      expect(existsSync(join(root, 'out.txt'))).toBe(false)
      expect(readFileSync(join(result.resume!.worktree, 'untouched.txt'), 'utf8')).toBe('changed')
    }
  })
}

test('approval recheck: an unavailable verifier pauses without spending a retry', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'sh check.sh' }] })
  writeFileSync(join(root, 'check.sh'), '[ -f base.txt ] && exit 127\nexit 0\n')
  expect(git(['add', 'check.sh'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'check script'], root).exitCode).toBe(0)
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('pass')
  const review = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    writeFileSync(join(root, 'base.txt'), 'base advanced')
    expect(git(['add', 'base.txt'], root).exitCode).toBe(0)
    expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
    return review(...args)
  }) as typeof fetch

  const result = await execute(root, task)
  expect(result.status).toBe('paused')
  expect(result.retryReason).toStartWith('no pude verificar:')
  expect(getRun(result.runId)?.failure_kind).toBe('verifier')
  expect(existsSync(join(root, 'out.txt'))).toBe(false)
})

test('approval pauses without spending a retry when the base keeps moving', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'sh advance.sh' }] })
  // Cada corrida del check avanza la base: la integración nunca encuentra la base que verificó.
  writeFileSync(
    join(root, 'advance.sh'),
    `date +%s%N > "${root}/moving.txt"\ngit -C "${root}" add moving.txt\ngit -C "${root}" commit -qm move\nexit 0\n`,
  )
  expect(git(['add', 'advance.sh'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'advance script'], root).exitCode).toBe(0)
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('pass')

  const result = await runGraph({
    projectRoot: root,
    contextText: '',
    sandboxMode: 'worktree',
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: { agent: 'codex', model: task.executor_model! },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
  const reason =
    'No la integré porque el proyecto cambió mientras se verificaba. Apply cuando quieras.'
  expect(result.tasks[0]).toMatchObject({ outcome: 'paused', error: reason })
  const stored = loadTasks(root).tasks[0]!
  expect(stored).toMatchObject({ retry_count: 0, retry_reason: reason })
  expect(getRun(stored.run_id!)?.failure_kind).toBe('base_moved')
  expect(existsSync(join(root, 'out.txt'))).toBe(false)
  expect(readFileSync(join(stored.resume!.worktree, 'out.txt'), 'utf8')).toBe('approved')
  writeFileSync(join(root, 'advance.sh'), 'exit 0\n')
  expect(git(['add', 'advance.sh'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'stop moving base'], root).exitCode).toBe(0)
  const apply = await handleApiTasksApply(
    new URL(`http://localhost/api/tasks/${task.id}/apply`),
    root,
  )
  expect(apply.status).toBe(200)
  expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
})

test('approval recheck: a real failure wins over an unavailable verifier', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'sh missing.sh' }, { cmd: 'sh real.sh' }] })
  writeFileSync(join(root, 'missing.sh'), '[ -f base.txt ] && exit 127\nexit 0\n')
  writeFileSync(join(root, 'real.sh'), '[ -f base.txt ] && exit 1\nexit 0\n')
  expect(git(['add', 'missing.sh', 'real.sh'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'check scripts'], root).exitCode).toBe(0)
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('pass')
  const review = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    writeFileSync(join(root, 'base.txt'), 'base advanced')
    expect(git(['add', 'base.txt'], root).exitCode).toBe(0)
    expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
    return review(...args)
  }) as typeof fetch

  const result = await execute(root, task)
  expect(result.status).toBe('retry')
  expect(result.retryReason).toContain('la base cambió y sh real.sh falla sobre ella')
  expect(getRun(result.runId)?.failure_kind).toBe('check')
})

for (const overlaps of [true, false]) {
  test(`approval preserves user edits (overlap: ${overlaps})`, async () => {
    const { root, task } = fixture({ retry_count: 1 })
    // Con proyecto registrado, el run lleva project_id y el reporte del chat lo encuentra.
    upsertProject(root, {} as never, '')
    const userPath = overlaps ? 'out.txt' : 'untouched.txt'
    fakeCli('codex', (_args, cwd) => {
      writeFileSync(join(cwd, 'out.txt'), 'approved')
      writeFileSync(join(root, userPath), 'user edit')
      return codexDone()
    })
    reviewer('pass')

    const result = await runGraph({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'worktree',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'codex', model: task.executor_model! },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
    expect(readFileSync(join(root, userPath), 'utf8')).toBe('user edit')
    if (!overlaps) {
      expect(result.tasks[0]?.outcome).toBe('completed')
      expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
      expect(git(['status', '--short', '--', userPath], root).stdout).toBe('M untouched.txt')
      return
    }

    const reason =
      'No la integré porque tienes cambios sin guardar en: out.txt. Apply cuando quieras.'
    expect(result.tasks[0]).toMatchObject({ outcome: 'paused', error: reason })
    const stored = loadTasks(root).tasks[0]!
    expect(stored).toMatchObject({ retry_count: 1, retry_reason: reason })
    expect(stored.resume).toBeDefined()
    expect(getRun(stored.run_id!)).toMatchObject({
      failure_kind: 'integration_blocked',
      status: 'blocked',
      qa_verdict: 'pass',
    })
    const url = new URL(`http://localhost/api/tasks/${task.id}/apply`)
    const blocked = await handleApiTasksApply(url, root)
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ error: reason })
    expect(readFileSync(join(root, userPath), 'utf8')).toBe('user edit')
    rmSync(join(root, userPath))
    const base = git(['rev-parse', 'HEAD'], root).stdout
    const session = createChatSession({ agent: 'claude' })
    insertTaskLaunch({
      id: `launch-${task.id}`,
      root,
      task_id: task.id,
      project_id: getRun(stored.run_id!)!.project_id,
      session_id: session.id,
      pid: 1,
      started_at: new Date().toISOString(),
    })
    expect((await handleApiTasksApply(url, root)).status).toBe(200)
    // La tarjeta del chat lee el último reporte: tras Apply ya no muestra el motivo de la pausa.
    expect(listChatMessages(session.id).at(-1)?.taskReport).toMatchObject({
      summary: 'Aplicado por el usuario',
    })
    expect(loadTasks(root).tasks[0]).toMatchObject({
      status: 'done',
      retry_reason: 'Aplicado por el usuario',
    })
    expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
    expect(getRun(stored.run_id!)).toMatchObject({
      status: 'done',
      result: 'Aplicado por el usuario',
      commit_sha: git(['rev-parse', 'HEAD'], root).stdout,
      commit_base_sha: base,
    })
    const revert = handleApiRunsRevert(
      new URL(`http://localhost/api/runs/${stored.run_id}/revert`),
      { root, id: getRun(stored.run_id!)!.project_id },
    )
    expect(revert.status).toBe(200)
    expect(existsSync(join(root, 'out.txt'))).toBe(false)
  })
}

test('approval rechecks with worktree setup artifacts on the new base', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'grep -qx ready setup.flag' }] })
  upsertProject(root, {} as never, '')
  const project = getProject(root)!
  updateProjectSettings(project.id, { setup_script: 'echo ready > setup.flag' })
  try {
    fakeCli('codex', (_args, cwd) => {
      writeFileSync(join(cwd, 'out.txt'), 'approved')
      return codexDone()
    })
    reviewer('pass')
    const review = globalThis.fetch
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      writeFileSync(join(root, 'base.txt'), 'base advanced')
      expect(git(['add', 'base.txt'], root).exitCode).toBe(0)
      expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
      return review(...args)
    }) as typeof fetch

    expect((await execute(root, task)).status).toBe('done')
    expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
    expect(git(['show', 'HEAD:setup.flag'], root).exitCode).not.toBe(0)
  } finally {
    purgeProject(project.id)
  }
})

for (const edge of ['tracked setup change', 'untracked check artifact'] as const) {
  test(`approval rechecks the advanced base with a ${edge}`, async () => {
    const { root, task } = fixture({ checks: [{ cmd: 'sh check.sh' }] })
    writeFileSync(
      join(root, 'check.sh'),
      'if test -f base.txt; then mkdir -p dist; echo derived > dist/check.tsbuildinfo; fi\n',
    )
    expect(git(['add', 'check.sh'], root).exitCode).toBe(0)
    expect(
      git(
        ['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'add check'],
        root,
      ).exitCode,
    ).toBe(0)
    upsertProject(root, {} as never, '')
    const project = getProject(root)!
    if (edge === 'tracked setup change') {
      updateProjectSettings(project.id, { setup_script: 'echo setup > untouched.txt' })
      writeFileSync(join(root, 'check.sh'), 'test -f out.txt\n')
      expect(git(['add', 'check.sh'], root).exitCode).toBe(0)
      expect(
        git(
          [
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@invalid',
            'commit',
            '-m',
            'use output check',
          ],
          root,
        ).exitCode,
      ).toBe(0)
    }
    try {
      fakeCli('codex', (_args, cwd) => {
        if (edge === 'tracked setup change')
          expect(readFileSync(join(cwd, 'untouched.txt'), 'utf8').trim()).toBe('setup')
        writeFileSync(join(cwd, 'out.txt'), 'approved')
        return codexDone()
      })
      reviewer('pass')
      const review = globalThis.fetch
      globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
        writeFileSync(join(root, 'base.txt'), 'base advanced')
        writeFileSync(join(root, 'untouched.txt'), 'new base')
        expect(git(['add', 'base.txt', 'untouched.txt'], root).exitCode).toBe(0)
        expect(
          git(
            [
              '-c',
              'user.name=Test',
              '-c',
              'user.email=test@invalid',
              'commit',
              '-m',
              'advance base',
            ],
            root,
          ).exitCode,
        ).toBe(0)
        return review(...args)
      }) as typeof fetch

      const result = await execute(root, task)
      expect(result.status).toBe('done')
      expect(JSON.parse(getRun(result.runId)!.checks_json!)).toHaveLength(2)
      expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
      expect(git(['show', 'HEAD:untouched.txt'], root).stdout).toBe('new base')
      expect(existsSync(join(root, 'dist', 'check.tsbuildinfo'))).toBe(false)
    } finally {
      purgeProject(project.id)
    }
  })
}

test('Apply rechecks the advanced base and records the result before integration', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'sh check.sh' }] })
  writeFileSync(join(root, 'check.sh'), 'cat untouched.txt; grep -qx keep untouched.txt\n')
  expect(git(['add', 'check.sh'], root).exitCode).toBe(0)
  expect(
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'add check'],
      root,
    ).exitCode,
  ).toBe(0)
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('fail')
  const result = await pausedAfterRejection(root, task)
  expect(JSON.parse(getRun(result.runId)!.checks_json!)).toMatchObject([{ exitCode: 0 }])
  const advance = (content: string) => {
    writeFileSync(join(root, 'untouched.txt'), content)
    expect(git(['add', 'untouched.txt'], root).exitCode).toBe(0)
    expect(
      git(
        ['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', 'advance base'],
        root,
      ).exitCode,
    ).toBe(0)
  }
  advance('broken\n')
  const url = new URL(`http://localhost/api/tasks/${task.id}/apply`)
  const blocked = await handleApiTasksApply(url, root)
  expect(blocked.status).toBe(409)
  const { error } = await blocked.json()
  expect(error).toContain('la base cambió y sh check.sh falla sobre ella: broken')
  expect(error).not.toContain('\n')
  expect(existsSync(join(root, 'out.txt'))).toBe(false)
  expect(loadTasks(root).tasks[0]?.resume).toBeDefined()
  expect(JSON.parse(getRun(result.runId)!.checks_json!).at(-1)).toMatchObject({ exitCode: 1 })
  expect((await handleApiTasksApply(url, root)).status).toBe(409)

  advance('keep\n')
  expect((await handleApiTasksApply(url, root)).status).toBe(200)
  expect(git(['show', 'HEAD:out.txt'], root).stdout).toBe('approved')
  const run = getRun(result.runId)!
  expect(run.status).toBe('done')
  expect(JSON.parse(run.checks_json!).at(-1)).toMatchObject({ exitCode: 0, stdout: 'keep\n' })
})

test('approval integrates declared outputs updated by checks on the new base', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'sh check.sh' }] })
  writeFileSync(join(root, 'check.sh'), 'if test -f base.txt; then cat base.txt > out.txt; fi\n')
  expect(git(['add', 'check.sh'], root).exitCode).toBe(0)
  expect(git(['commit', '-m', 'add check'], root).exitCode).toBe(0)
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('pass')
  const review = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    writeFileSync(join(root, 'base.txt'), 'checked on the new base')
    expect(git(['add', 'base.txt'], root).exitCode).toBe(0)
    expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
    return review(...args)
  }) as typeof fetch

  const result = await execute(root, task)
  expect(result.status).toBe('done')
  const committed = git(['show', 'HEAD:out.txt'], root).stdout
  expect(committed).toBe('checked on the new base')
  const run = getRun(result.runId)!
  expect(JSON.parse(run.snapshot_after!)).toEqual({
    'out.txt': createHash('sha1').update(committed).digest('hex'),
  })
  expect(JSON.parse(run.file_diffs!)).toEqual([
    expect.objectContaining({ path: 'out.txt', diff: expect.stringContaining(`+${committed}`) }),
  ])
})

test('approval pauses a snapshot when the base moves', async () => {
  const { root, task } = fixture({ checks: [{ cmd: 'grep -qx keep untouched.txt' }] })
  writeFileSync(join(root, '.gitignore'), '/.orchestos/*\n')
  writeFileSync(join(root, 'local.txt'), 'user edit')
  fakeCli('codex', (_args, cwd) => {
    expect(readFileSync(join(cwd, 'local.txt'), 'utf8')).toBe('user edit')
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    return codexDone()
  })
  reviewer('pass')
  const review = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    writeFileSync(join(root, 'base.txt'), 'base advanced')
    expect(git(['add', 'base.txt'], root).exitCode).toBe(0)
    expect(git(['commit', '-m', 'advance base'], root).exitCode).toBe(0)
    return review(...args)
  }) as typeof fetch

  const result = await execute(root, task)
  expect({ status: result.status, reason: result.retryReason }).toEqual({
    status: 'paused',
    reason: 'No la integré porque el proyecto cambió mientras se verificaba. Apply cuando quieras.',
  })
  expect(getRun(result.runId)).toMatchObject({
    status: 'blocked',
    failure_kind: 'base_moved',
    qa_verdict: 'pass',
  })
  expect(readFileSync(join(result.resume!.worktree, 'local.txt'), 'utf8')).toBe('user edit')
  expect(readFileSync(join(root, 'local.txt'), 'utf8')).toBe('user edit')
  expect(existsSync(join(root, 'out.txt'))).toBe(false)
})

test('approval pauses when an ignored user file blocks integration', async () => {
  const { root, task } = fixture()
  fakeCli('codex', (_args, cwd) => {
    writeFileSync(join(cwd, 'out.txt'), 'approved')
    writeFileSync(join(root, '.gitignore'), '.orchestos/\nout.txt\n')
    writeFileSync(join(root, 'out.txt'), 'ignored user edit')
    return codexDone()
  })
  reviewer('pass')

  const result = await execute(root, task)
  expect(result.status).toBe('paused')
  expect(result.retryReason).toBe(
    'No la integré porque tienes cambios sin guardar en: out.txt. Apply cuando quieras.',
  )
  expect(getRun(result.runId)?.failure_kind).toBe('integration_blocked')
  expect(result.resume).toBeDefined()
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('ignored user edit')
})

test('CUPO.1.1 — dos rechazos iguales paran; run_task exige diagnóstico y abre un hilo nuevo', async () => {
  const id = 'cupo11-task'
  db.run('DELETE FROM runs WHERE task_id = ?', [id])
  const { root, task } = fixture({ id, checks: [{ cmd: 'false' }] })
  const calls = fakeCli('codex', (_args, cwd, attempt) => {
    writeFileSync(join(cwd, 'out.txt'), `attempt ${attempt}`)
    return codexDone()
  })
  const run = () =>
    runGraph({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'worktree',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'codex', model: task.executor_model! },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
  const stored = () => loadTasks(root).tasks[0]!
  // El lanzamiento del dashboard no corre nada aquí: la tarea la corre `run`.
  const relaunch = async (args: { cause?: string; new_method?: string }, automatic: boolean) => {
    const fake = Bun.spawn
    Bun.spawn = (() => ({
      pid: process.pid,
      stdout: new Blob(['']).stream(),
      stderr: new Blob(['']).stream(),
      exited: new Promise(() => {}),
      kill() {},
      unref() {},
    })) as unknown as typeof Bun.spawn
    try {
      return await requestTaskRun(
        { ok: true, task_id: id, ...args },
        root,
        null,
        undefined,
        automatic,
      )
    } finally {
      Bun.spawn = fake
    }
  }

  expect((await run()).tasks[0]?.outcome).toBe('paused')
  expect(calls).toHaveLength(2)
  expect(stored()).toMatchObject({ status: 'paused', retry_count: 2 })
  expect(stored().retry_reason).toStartWith('Stopped: rejected twice for the same reason')
  expect(readFileSync(join(stored().resume!.worktree, 'out.txt'), 'utf8')).toBe('attempt 2')

  expect(await relaunch({}, true)).toEqual({
    error: expect.stringContaining('needs cause and new_method'),
  })
  const diagnosis = { cause: 'the tool cannot do it', new_method: 'generate it from scratch' }
  expect(await relaunch(diagnosis, true)).toHaveProperty('launchId')
  expect(stored()).toMatchObject({ status: 'pending', retry_count: 2 })
  expect(stored().resume?.session_id).toBeUndefined()

  expect((await run()).tasks[0]?.outcome).toBe('paused')
  expect(calls).toHaveLength(3)
  expect(calls[2]!.args).not.toContain('resume')
  const prompt = `${calls[2]!.args.join(' ')}${await calls[2]!.input}`
  expect(prompt).toContain('New method: generate it from scratch')
  expect(stored().repetition?.stopped?.user_only).toBe(true)

  expect(await relaunch({ cause: 'still', new_method: 'another way' }, true)).toEqual({
    error: expect.stringContaining('only the user'),
  })
  expect(await relaunch(diagnosis, false)).toEqual({
    error: expect.stringContaining('already tried'),
  })
  expect(await relaunch({ cause: 'still', new_method: 'another way' }, false)).toHaveProperty(
    'launchId',
  )
  // El turno del usuario abre cuenta nueva.
  expect(stored().retry_count).toBe(0)
})

/** Tarea de dos checks; cada verificación lista los que fallan, `null` pasa y el juez no responde. */
function repeatedFixture(id: string, rejections: (string[] | null)[], write = true) {
  db.run('DELETE FROM runs WHERE task_id = ?', [id])
  const { root, task } = fixture({
    id,
    acceptance_criteria: [
      { kind: 'command', text: 'A', cmd: 'true A' },
      { kind: 'command', text: 'B', cmd: 'true B' },
      'C',
    ],
  })
  const calls = fakeCli('codex', (_args, cwd, attempt) => {
    if (write) writeFileSync(join(cwd, 'out.txt'), `attempt ${attempt}`)
    return codexDone()
  })
  let verified = 0
  let failing: string[] = []
  const spawn = Bun.spawn
  Bun.spawn = ((args: string[], options: any) => {
    const name = args[1]
    if (args[0] !== 'true' || (name !== 'A' && name !== 'B')) return spawn(args, options)
    if (name === 'A') failing = rejections[verified++] ?? []
    return original.spawn([failing.includes(name) ? 'false' : 'true'], options)
  }) as typeof Bun.spawn
  globalThis.fetch = (async () =>
    new Response('judge down', { status: 400 })) as unknown as typeof fetch
  const run = () =>
    runGraph({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'worktree',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'codex', model: task.executor_model! },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
  const stored = () => loadTasks(root).tasks[0]!
  // El lanzamiento del dashboard no corre nada aquí: la tarea la corre `run`.
  const relaunch = async (args: { cause?: string; new_method?: string }, automatic: boolean) => {
    const fake = Bun.spawn
    Bun.spawn = (() => ({
      pid: process.pid,
      stdout: new Blob(['']).stream(),
      stderr: new Blob(['']).stream(),
      exited: new Promise(() => {}),
      kill() {},
      unref() {},
    })) as unknown as typeof Bun.spawn
    try {
      return await requestTaskRun(
        { ok: true, task_id: id, ...args },
        root,
        null,
        undefined,
        automatic,
      )
    } finally {
      Bun.spawn = fake
    }
  }
  return { calls, run, stored, relaunch }
}
const method = { cause: 'the tool cannot do it', new_method: 'generate it from scratch' }

test('CUPO.1.1 — dos output_missing paran conservando el worktree', async () => {
  const { run, stored } = repeatedFixture('cupo11-missing', [], false)
  await run()
  expect(stored().status).toBe('paused')
  expect(stored().retry_reason).toStartWith('Stopped: ')
  expect(existsSync(stored().resume?.worktree ?? '')).toBe(true)
})

test('CUPO.1.1 — un punto ajeno al de la parada no bloquea tras el método nuevo', async () => {
  const { run, stored, relaunch } = repeatedFixture('cupo11-other', [['A'], ['A', 'B'], ['B']])
  await run()
  expect(stored().retry_reason).toStartWith('Stopped: ')
  expect(await relaunch(method, false)).toHaveProperty('launchId')
  await run()
  expect(stored().repetition?.stopped?.user_only).toBeUndefined()
})

test('CUPO.1.1 — la reverificación no borra la racha', async () => {
  const { calls, run, stored, relaunch } = repeatedFixture('cupo11-verify', [
    ['A'],
    null,
    ['A'],
    ['A'],
  ])
  await run()
  expect(stored().status).toBe('paused')
  expect(await relaunch({}, true)).toHaveProperty('launchId')
  await run()
  expect(calls).toHaveLength(3)
  expect(stored().retry_reason).toStartWith('Stopped: ')
})

test('CUPO.1.1 — el orquestador relanza con diagnóstico una sola vez por cuenta', async () => {
  const { run, stored, relaunch } = repeatedFixture('cupo11-once', [['A'], ['A'], ['B'], ['B']])
  await run()
  expect(await relaunch(method, true)).toHaveProperty('launchId')
  await run()
  expect(stored().status).toBe('paused')
  expect(await relaunch({ cause: 'other', new_method: 'another way' }, true)).toEqual({
    error: expect.stringContaining('only the user'),
  })
})

const commitAll = (root: string, message: string) => {
  expect(git(['add', '-A'], root).exitCode).toBe(0)
  expect(
    git(['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', message], root)
      .exitCode,
  ).toBe(0)
}
/** An attempt that finished and failed `check` because of files the project had wrong. */
function failedAttempt(check: string, files: Record<string, string>, work: string) {
  const { root, task } = fixture({ acceptance_criteria: [], checks: [{ cmd: check }] })
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content)
  commitAll(root, 'before the attempt')
  const wt = createWorktree(task.id, 'main', root)
  writeFileSync(join(wt.path, 'out.txt'), work)
  task.resume = { worktree: wt.path, branch: wt.branch, base: 'main', finished: true }
  task.verify_first = true
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  return { root, task, wt }
}

for (const saved of ['committed', 'unsaved'] as const) {
  test(`CUPO.1.9.9 — Resume verifies over the user's ${saved} fix without calling the agent`, async () => {
    const { root, task } = failedAttempt(
      'grep -qx fixed other.txt',
      { 'other.txt': 'broken\n' },
      'ready\n',
    )
    writeFileSync(join(root, 'other.txt'), 'fixed\n')
    if (saved === 'committed') commitAll(root, 'user fix')
    const calls = fakeCli('codex', codexDone)
    const result = await execute(root, task)
    expect(result.status, JSON.stringify(result)).toBe('done')
    expect(calls).toHaveLength(0)
    expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('ready\n')
    expect(readFileSync(join(root, 'other.txt'), 'utf8')).toBe('fixed\n')
    expect(git(['status', '--porcelain', 'other.txt'], root).stdout).toBe(
      saved === 'committed' ? '' : 'M other.txt',
    )
  })
}

test('CUPO.1.9.9 — a clash goes to the agent with both versions and costs no attempt', async () => {
  const { root, task, wt } = failedAttempt(
    'grep -qx project out.txt',
    { 'out.txt': 'original\n' },
    'agent\n',
  )
  writeFileSync(join(root, 'out.txt'), 'project\n')
  commitAll(root, 'user change')
  let seen = ''
  const calls = fakeCli('codex', (_args, cwd) => {
    seen = readFileSync(join(cwd, 'out.txt'), 'utf8')
    writeFileSync(join(cwd, 'out.txt'), 'project\nagent\n')
    return codexDone()
  })
  const result = await execute(root, task)
  expect(result.status, JSON.stringify(result)).toBe('done')
  expect(calls).toHaveLength(1)
  expect(calls[0]!.cwd).toBe(wt.path)
  expect(seen).toMatch(/^<<<<<<< .*\nagent\n=======\nproject\n>>>>>>> .*\n$/)
  expect(await calls[0]!.input).toContain('chocan con tu trabajo en: out.txt')
  expect(loadTasks(root).tasks[0]!.retry_count).toBe(0)
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('project\nagent\n')
})

test('CUPO.1.9.9 — accepting work that clashes leaves the copy as it was', () => {
  const { root, wt } = failedAttempt('true', { 'out.txt': 'original\n' }, 'agent\n')
  writeFileSync(join(root, 'out.txt'), 'project\n')
  const head = git(['rev-parse', 'HEAD'], wt.path).stdout
  expect(git(['add', 'out.txt'], wt.path).exitCode).toBe(0)
  expect(syncWorktreeWithProject(wt, ['out.txt'], false)).toBeNull()
  expect(git(['rev-parse', 'HEAD'], wt.path).stdout).toBe(head)
  expect(readFileSync(join(wt.path, 'out.txt'), 'utf8')).toBe('agent\n')
  expect(git(['diff', '--cached', '--name-only'], wt.path).stdout).toBe('out.txt')
})

for (const lock of ['config.lock', 'branch'] as const) {
  test(`CUPO.1.9.9 — a git failure (${lock}) leaves the copy on its old base`, () => {
    const { root, wt } = failedAttempt('true', { 'other.txt': 'old\n' }, 'agent\n')
    writeFileSync(join(root, 'other.txt'), 'new\n')
    commitAll(root, 'user fix')
    const head = git(['rev-parse', 'HEAD'], wt.path).stdout
    const fork = () => git(['config', `branch.${wt.branch}.orchestosForkPoint`], root).stdout
    const file = join(root, '.git', lock === 'branch' ? `refs/heads/${wt.branch}.lock` : lock)
    writeFileSync(file, '')
    expect(() => syncWorktreeWithProject(wt, ['out.txt'], true)).toThrow()
    expect(fork()).toBe(head)
    rmSync(file)
    expect(git(['rev-parse', 'HEAD'], wt.path).stdout).toBe(head)
    expect(readFileSync(join(wt.path, 'other.txt'), 'utf8')).toBe('old\n')
    expect(git(['status', '--porcelain'], wt.path).stdout).toBe('?? out.txt')
    expect(syncWorktreeWithProject(wt, ['out.txt'], true)?.changed).toEqual(['other.txt'])
  })
}

test('CUPO.1.9.9 — what the setup script left never clashes with the project', () => {
  const { root } = fixture()
  const wt = createWorktree('uso61b-task', 'main', root, 'echo setup > generated.txt')
  writeFileSync(join(wt.path, 'out.txt'), 'agent\n')
  writeFileSync(join(root, 'generated.txt'), 'project\n')
  commitAll(root, 'user adds it')
  expect(syncWorktreeWithProject(wt, ['out.txt'], true)).toEqual({
    changed: ['generated.txt'],
    conflicts: [],
  })
  expect(readFileSync(join(wt.path, 'generated.txt'), 'utf8')).toBe('project\n')
  expect(readFileSync(join(wt.path, 'out.txt'), 'utf8')).toBe('agent\n')
})

test('CUPO.1.9.9 — sync keeps new, deleted and ignored files, and is a no-op when repeated', () => {
  const { root, wt } = failedAttempt(
    'true',
    { 'gone.txt': 'x\n', 'old.txt': 'x\n', '.gitignore': '.orchestos/\ncache/\n' },
    'agent\n',
  )
  rmSync(join(wt.path, 'gone.txt'))
  mkdirSync(join(wt.path, 'cache'))
  writeFileSync(join(wt.path, 'cache', 'a'), 'kept')
  rmSync(join(root, 'old.txt'))
  writeFileSync(join(root, 'new.txt'), 'new\n')
  expect(syncWorktreeWithProject(wt, ['out.txt'], true)).toEqual({
    changed: ['new.txt', 'old.txt'],
    conflicts: [],
  })
  expect(wt.snapshot).toBe(true)
  expect(existsSync(join(wt.path, 'old.txt'))).toBe(false)
  expect(existsSync(join(wt.path, 'gone.txt'))).toBe(false)
  expect(readFileSync(join(wt.path, 'new.txt'), 'utf8')).toBe('new\n')
  expect(readFileSync(join(wt.path, 'cache', 'a'), 'utf8')).toBe('kept')
  expect(git(['status', '--porcelain'], wt.path).stdout.split('\n').sort()).toEqual([
    '?? out.txt',
    'D gone.txt',
  ])
  expect(syncWorktreeWithProject(wt, ['out.txt'], true)).toBeNull()
  // Saving those same changes turns the copy back into one that integrates with a commit.
  commitAll(root, 'user saves')
  expect(syncWorktreeWithProject(wt, ['out.txt'], true)?.conflicts).toEqual([])
  expect(wt.snapshot).toBe(false)
})
