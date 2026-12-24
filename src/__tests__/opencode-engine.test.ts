/**
 * G.5 — unit tests for the opencode ExecutorEngine (`opencode run`, headless).
 *
 * Mismo patrón que external-engine.test.ts (Bun.spawn/Bun.which overrideados,
 * worktree real vía createWorktree + git) — el proceso opencode se mockea,
 * el diff se ejercita de verdad. Diferencia clave respecto a external.ts:
 * opencode emite NDJSON incremental (step_start/tool_use/text/step_finish),
 * no un solo blob JSON — el costo/tokens se suman entre step_finish events.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { continueTurnPrompt } from '../prompts/run-text.ts'
import { _resetOpencodeCatalog, registerNativeOpencodeModels } from '../router/opencode-catalog.ts'
import { recoveryUsageFor } from '../run/executors/agent-recovery.ts'
import {
  buildOpencodeChatArgs,
  ExecutorOpencodeError,
  opencodeEngine,
  orchestosModelToOpencodeModel,
  runOpencodeChat,
} from '../run/executors/opencode.ts'
import { correctionPrompt } from '../run/executors/retry-prompt.ts'
import type { RunContext } from '../run/middleware.ts'
import { createWorktree, git, type Worktree } from '../run/sandbox.ts'
import type { Task } from '../tasks/schema.ts'
import {
  cliRecoveryProcess,
  idleTestClock,
  spawnRecoveryProcesses,
} from './fixtures/cli-recovery.ts'

const originalWhich = Bun.which
beforeEach(() => {
  _resetOpencodeCatalog()
  registerNativeOpencodeModels(['deepseek/deepseek-v4-flash', 'anthropic/claude-sonnet-5'])
  ;(Bun as any).which = (_bin: string) => '/usr/local/bin/opencode'
})
afterEach(() => {
  _resetOpencodeCatalog()
  Bun.which = originalWhich
})

// -- fixtures (mismo patrón que external-engine.test.ts) ------------------------

const originalSpawn = Bun.spawn
const originalFetch = globalThis.fetch

interface MockProc {
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(_signal: string): void
  /** Arma el retardo de salida; lo llama el mock de `Bun.spawn`, no el constructor. */
  start?(): void
}

interface MockSpawnCall {
  cmd: string[]
  cwd: string
}

function makeMockProc(stdoutText: string, opts: { exitDelayMs?: number } = {}): MockProc {
  const encoder = new TextEncoder()
  const stdoutStream = new ReadableStream<Uint8Array>({
    start(controller) {
      queueMicrotask(() => {
        controller.enqueue(encoder.encode(stdoutText))
        controller.close()
      })
    },
  })
  const stderrStream = new ReadableStream<Uint8Array>({
    start(c) {
      c.close()
    },
  })
  let resolveExit!: (n: number) => void
  const exited = new Promise<number>((r) => {
    resolveExit = r
  })
  if (!opts.exitDelayMs) queueMicrotask(() => resolveExit(0))
  return {
    start() {
      if (opts.exitDelayMs) setTimeout(() => resolveExit(0), opts.exitDelayMs)
    },
    stdout: stdoutStream,
    stderr: stderrStream,
    exited,
    kill(_signal) {
      /* no-op */
    },
  }
}

const spawnCalls: MockSpawnCall[] = []
function installMockSpawn(stdout: string, opts: { exitDelayMs?: number } = {}): MockProc {
  return makeMockProc(stdout, opts)
}

afterEach(() => {
  Bun.spawn = originalSpawn
  globalThis.fetch = originalFetch
  spawnCalls.length = 0
})

function overrideBunSpawn(proc: MockProc, catalogOutput?: string) {
  Bun.spawn = ((cmd: string[], opts?: { cwd?: string }) => {
    spawnCalls.push({ cmd: cmd.slice(), cwd: opts?.cwd ?? '' })
    const selected =
      cmd.includes('model.list') && catalogOutput ? makeMockProc(catalogOutput) : proc
    selected.start?.()
    return selected as unknown as ReturnType<typeof Bun.spawn>
  }) as typeof Bun.spawn
}

function makeGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-g5-opencode-'))
  git(['init', '-b', 'main'], dir)
  git(['config', 'user.email', 'test@test.com'], dir)
  git(['config', 'user.name', 'Test'], dir)
  writeFileSync(join(dir, 'README.md'), 'init')
  git(['add', '-A'], dir)
  git(['commit', '-m', 'init'], dir)
  return dir
}

const repos: string[] = []
const worktrees: Worktree[] = []

describe('OpenCode chat variant arguments', () => {
  it('passes a selected variant and omits it when unset', () => {
    expect(buildOpencodeChatArgs('hello', 'openai/gpt-6', 'high')).toEqual([
      'run',
      'hello',
      '--format',
      'json',
      '--standalone',
      '--agent',
      'plan',
      '--model',
      'openai/gpt-6#high',
    ])
    const withoutVariant = buildOpencodeChatArgs('hello', 'openai/gpt-6')
    expect(withoutVariant).toContain('openai/gpt-6')
    expect(withoutVariant.some((arg) => arg.includes('#'))).toBe(false)
    expect(withoutVariant).not.toContain('--variant')
  })
})
function trackWorktree(wt: Worktree) {
  worktrees.push(wt)
  repos.push(wt.projectRoot)
}

function baseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'g5-opencode-test',
    description: 'G.5 opencode engine test',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
}

function buildCtx(worktree: Worktree, task: Task): RunContext {
  return {
    opts: {} as any,
    taskClass: 'implement',
    model: 'deepseek/deepseek-v4-flash',
    providerName: 'openrouter',
    provider: null as any,
    cliEffort: task.cli_effort,
    task,
    skillInstructions: '',
    phaseSkills: [],
    effectiveContext: '',
    contextSource: 'AGENTS.md',
    contextTokens: 0,
    effectiveRoot: worktree.path,
    worktree,
    instinctBlock: '',
    prompt: { system: '', userContent: `Task: ${task.description}` },
    contextWarnings: [],
  }
}

afterEach(() => {
  for (const wt of worktrees.splice(0)) {
    try {
      wt.cleanup()
    } catch {}
  }
  for (const r of repos.splice(0)) {
    try {
      rmSync(r, { recursive: true, force: true })
    } catch {}
  }
})

// NDJSON real (probado en vivo el 2026-07-20 con `opencode run --format json --auto`).
function ndjson(...events: object[]): string {
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`
}

const stepFinish = (cost: number, input: number, output: number) => ({
  type: 'step_finish',
  part: { type: 'step-finish', cost, tokens: { input, output } },
})

function taskCliCommand(cmd: string[]): string[] {
  if (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec')) return cmd
  expect(cmd.slice(0, 2)).toEqual(['/usr/bin/sandbox-exec', '-p'])
  expect(cmd[2]).toContain('(deny file-read*')
  return cmd.slice(3)
}

// -- tests ---------------------------------------------------------------------

describe('G.5 — opencodeEngine (opencode subprocess)', () => {
  it('auto-edit uses serve and the existing parser sums stored session parts', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('approval-server', 'main', root)
    trackWorktree(wt)
    writeFileSync(join(wt.path, 'out.txt'), 'approved edit\n')
    let exit!: (code: number) => void
    let killed = false
    const proc = makeMockProc('Server listening on http://127.0.0.1:1234\n')
    proc.exited = new Promise((resolve) => {
      exit = resolve
    })
    proc.kill = () => {
      killed = true
      exit(0)
    }
    overrideBunSpawn(proc)
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      if (path === '/api/session' && init?.method === 'POST') {
        return Response.json({ data: { id: 'ses_task' } })
      }
      if (path === '/api/session') {
        expect(new URL(url).searchParams.get('parentID')).toBe('ses_task')
        return Response.json({ data: [] })
      }
      if (path === '/api/session/ses_task/prompt') {
        return Response.json({ data: { id: 'msg_user', type: 'user' } })
      }
      if (path === '/api/permission/request') return Response.json({ data: [] })
      if (path === '/api/session/active') return Response.json({ data: {} })
      if (path === '/api/session/ses_task/message') {
        return Response.json({
          data: [
            {
              id: 'msg_assistant_1',
              type: 'assistant',
              time: { created: 1, completed: 2 },
              finish: 'tool-calls',
              cost: 0.002,
              tokens: { input: 100, output: 10 },
              content: [],
            },
            {
              id: 'msg_assistant_2',
              type: 'assistant',
              time: { created: 1, completed: 2 },
              finish: 'stop',
              cost: 0.0005,
              tokens: { input: 20, output: 2 },
              content: [{ type: 'text', text: 'done' }],
            },
          ],
          cursor: {},
        })
      }
      return new Response('unexpected', { status: 404 })
    }) as typeof fetch
    const outcome = await opencodeEngine.run(buildCtx(wt, baseTask()), {
      maxTokens: 8192,
      maxIterations: 1,
      timeoutMs: 5000,
      approvals: { runId: 'task', mode: 'auto-edit', requestApproval: async () => 'reject' },
    })
    expect(taskCliCommand(spawnCalls[0]!.cmd)).toEqual([
      'opencode',
      'serve',
      '--port',
      '0',
      '--hostname',
      '127.0.0.1',
    ])
    expect(outcome.inputTokens).toBe(120)
    expect(outcome.outputTokens).toBe(12)
    expect(outcome.usd).toBeCloseTo(0.0025, 6)
    expect(outcome.iterations).toBe(2)
    expect(outcome.files).toEqual([{ path: 'out.txt', content: 'approved edit\n' }])
    expect(killed).toBe(true)
  })

  it('happy path: NDJSON con 2 step_finish → outcome suma costo/tokens de ambos', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g5-happy', 'main', root)
    trackWorktree(wt)

    writeFileSync(join(wt.path, 'out.txt'), 'hello from opencode\n')

    const stdout = ndjson(
      { type: 'step_start', part: { type: 'step-start' } },
      { type: 'tool_use', part: { type: 'tool' } },
      stepFinish(0.002, 100, 10),
      { type: 'text', part: { type: 'text', text: 'done' } },
      stepFinish(0.0005, 20, 2),
    )
    const proc = installMockSpawn(stdout)
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask())
    const outcome = await opencodeEngine.run(ctx, {
      maxTokens: 8192,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0]!.cwd).toBe(wt.path)
    expect(taskCliCommand(spawnCalls[0]!.cmd)[0]).toBe('opencode')
    expect(spawnCalls[0]!.cmd).toContain('run')
    expect(spawnCalls[0]!.cmd).toContain('--format')
    expect(spawnCalls[0]!.cmd).toContain('json')
    expect(spawnCalls[0]!.cmd).toContain('--standalone')
    expect(spawnCalls[0]!.cmd).toContain('--auto')
    // Los ids provider/model del catálogo nativo se pasan tal cual al CLI.
    expect(spawnCalls[0]!.cmd).toContain('--model')
    expect(spawnCalls[0]!.cmd).toContain('deepseek/deepseek-v4-flash')

    expect(outcome.files).toEqual([{ path: 'out.txt', content: 'hello from opencode\n' }])
    expect(outcome.inputTokens).toBe(120)
    expect(outcome.outputTokens).toBe(12)
    expect(outcome.usd).toBeCloseTo(0.0025, 6)
    expect(outcome.iterations).toBe(2)
    expect(outcome.costByIteration).toHaveLength(1)
    expect(outcome.costByIteration[0]!.label).toBe('opencode (2 steps)')
    expect(outcome.costByIteration[0]!.binary).toBe('opencode')
    expect(outcome.log[0]).toContain('1 file(s) changed')
  })

  it('cli_effort de la tarea se pasa como sufijo #variante del modelo', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g5-variant', 'main', root)
    trackWorktree(wt)

    const proc = installMockSpawn(ndjson(stepFinish(0.001, 5, 1)))
    overrideBunSpawn(
      proc,
      JSON.stringify({
        location: 'remote',
        data: [
          {
            providerID: 'deepseek',
            id: 'deepseek-v4-flash',
            variants: [{ id: 'high', settings: {} }],
          },
        ],
      }),
    )

    const ctx = buildCtx(wt, baseTask({ cli_effort: 'high' as any }))
    await opencodeEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })

    const runCall = spawnCalls.find((call) => call.cmd.includes('run'))
    const idx = runCall?.cmd.indexOf('--model') ?? -1
    expect(idx).toBeGreaterThan(-1)
    expect(runCall?.cmd[idx + 1]).toEndWith('#high')
    expect(runCall?.cmd).not.toContain('--variant')
  })

  it('proceso de tarea sin catálogos cargados: resuelve el modelo con `opencode models`', async () => {
    _resetOpencodeCatalog()
    globalThis.fetch = (async () => {
      throw new Error('models.dev no debe consultarse si el modelo es nativo')
    }) as unknown as typeof fetch
    const root = makeGitRepo()
    const wt = createWorktree('g5-native-catalog', 'main', root)
    trackWorktree(wt)
    const proc = installMockSpawn(ndjson(stepFinish(0, 5, 1)))
    Bun.spawn = ((cmd: string[], opts?: { cwd?: string }) => {
      spawnCalls.push({ cmd: cmd.slice(), cwd: opts?.cwd ?? '' })
      const selected = cmd.includes('model.list')
        ? makeMockProc(JSON.stringify({ data: [] }))
        : cmd.at(-1) === 'models'
          ? makeMockProc('opencode/deepseek-v4.1-flash-free\n')
          : proc
      selected.start?.()
      return selected as unknown as ReturnType<typeof Bun.spawn>
    }) as typeof Bun.spawn

    const ctx = { ...buildCtx(wt, baseTask()), model: 'opencode/deepseek-v4.1-flash-free' }
    await opencodeEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })

    const runCall = spawnCalls.find((call) => call.cmd.includes('run'))
    expect(runCall?.cmd[(runCall?.cmd.indexOf('--model') ?? -2) + 1]).toBe(
      'opencode/deepseek-v4.1-flash-free',
    )
  })

  it('binario ausente: throw con mensaje accionable ANTES de crear worktree o spawn', async () => {
    const originalW = Bun.which
    ;(Bun as any).which = (_bin: string) => null
    try {
      const root = makeGitRepo()
      const wt = createWorktree('g5-no-binary', 'main', root)
      trackWorktree(wt)

      const proc = installMockSpawn(ndjson(stepFinish(0.0001, 1, 1)))
      overrideBunSpawn(proc)

      const ctx = buildCtx(wt, baseTask())
      let caught: Error | null = null
      try {
        await opencodeEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
      } catch (e: any) {
        caught = e
      }

      expect(caught).toBeInstanceOf(ExecutorOpencodeError)
      expect(caught!.message).toContain('"opencode"')
      expect(caught!.message).toContain('not found in PATH')
      expect(spawnCalls).toHaveLength(0)
    } finally {
      ;(Bun as any).which = originalW
    }
  })

  it('sin worktree: rechaza correr contra el proyecto real sin sandbox', async () => {
    const ctx = {
      ...buildCtx(
        { path: '/tmp/fake', projectRoot: '/tmp/fake', cleanup() {} } as Worktree,
        baseTask(),
      ),
      worktree: null,
    }
    let caught: Error | null = null
    try {
      await opencodeEngine.run(ctx as any, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
    } catch (e: any) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ExecutorOpencodeError)
    expect(caught!.message).toContain('worktree sandbox mode')
  })

  it.each(['resume', 'restart', 'pause', 'cancel', 'expired'] as const)(
    'NORTE.2.6b.3: OpenCode run %s',
    async (scenario) => {
      const root = makeGitRepo()
      const wt = createWorktree('opencode-recovery', 'main', root)
      trackWorktree(wt)
      const sessionID = 'ses_original'
      const first = cliRecoveryProcess(
        scenario === 'restart'
          ? ''
          : ndjson(
              { type: 'text', sessionID, part: { type: 'text', text: 'previous' } },
              { ...stepFinish(1, 10, 2), sessionID: 'ses_later' },
            ),
        true,
      )
      const final = cliRecoveryProcess(
        ndjson(
          { type: 'text', part: { type: 'text', text: 'final' } },
          {
            type: 'step_finish',
            part: {
              type: 'step-finish',
              cost: 2,
              tokens: { input: 20, output: 3, cache: { read: 4, write: 5 } },
            },
          },
        ),
        scenario === 'pause',
      )
      const expired = cliRecoveryProcess(
        ndjson({
          type: 'error',
          error: { message: 'Session not found' },
        }),
      )
      expired.proc.exited = Promise.resolve(1)
      const calls =
        scenario === 'expired'
          ? spawnRecoveryProcesses(first, expired, final)
          : spawnRecoveryProcesses(first, final)
      const clock = idleTestClock()
      const controller = new AbortController()
      const textSteps: string[] = []
      const run = opencodeEngine.run(buildCtx(wt, baseTask()), {
        maxTokens: 1024,
        maxIterations: 1,
        idleOptions: clock.idleOptions,
        signal: controller.signal,
        onStep: (step) => {
          if (step.type === 'text' && step.detail) textSteps.push(step.detail)
        },
      })
      await first.ready
      writeFileSync(join(wt.path, 'out.txt'), 'first attempt\n')
      if (scenario === 'cancel') {
        controller.abort(new Error('manual cancellation'))
        await expect(run).rejects.toThrow('manual cancellation')
        expect(calls).toHaveLength(1)
        expect(first.signals).toEqual(['SIGTERM'])
        return
      }
      clock.expire()
      if (scenario === 'pause') {
        await final.ready
        clock.expire()
      }
      const outcome = await run
      expect(first.signals).toEqual(['SIGTERM'])
      const args = calls[0]!.args
      if (scenario === 'restart') {
        expect(calls[1]!.args).toEqual(args)
      } else {
        const promptIndex = args.indexOf('run') + 1
        expect(calls[1]!.args).toEqual([
          ...args.slice(0, promptIndex),
          continueTurnPrompt(),
          ...args.slice(promptIndex + 1),
          '--session',
          sessionID,
        ])
      }
      expect(calls).toHaveLength(scenario === 'expired' ? 3 : 2)
      if (scenario === 'expired') expect(calls[2]!.args).toEqual(args)
      expect(outcome).toMatchObject({
        usd: scenario === 'restart' ? 2 : 3,
        inputTokens: scenario === 'restart' ? 20 : 30,
        outputTokens: scenario === 'restart' ? 3 : 5,
        cacheReadTokens: 4,
        cacheWriteTokens: 5,
      })
      expect(outcome.costByIteration[0]?.label.includes('(partial)')).toBe(
        scenario === 'restart' || scenario === 'expired',
      )
      expect(textSteps).toEqual(scenario === 'restart' ? ['final'] : ['previous', 'final'])
      if (scenario === 'pause') {
        expect(outcome.pauseReason).toBe('No agent activity for 5 min (2 attempts)')
        expect(outcome.cliSessionId).toBe(sessionID)
        expect(final.signals).toEqual(['SIGTERM'])
      } else {
        expect(outcome.finalText).toBe('final')
        expect(outcome.files).toEqual([{ path: 'out.txt', content: 'first attempt\n' }])
      }
    },
  )

  it('resets live role text at recovery and retains plan mode', async () => {
    const first = cliRecoveryProcess(
      ndjson({
        type: 'text',
        sessionID: 'ses_plan',
        part: { type: 'text', text: 'previous' },
      }),
      true,
    )
    const second = cliRecoveryProcess(
      ndjson({ type: 'text', part: { type: 'text', text: 'final' } }, stepFinish(1, 2, 3)),
    )
    const calls = spawnRecoveryProcesses(first, second)
    const clock = idleTestClock()
    const live: string[] = []
    const run = runOpencodeChat(
      tmpdir(),
      '',
      'original',
      undefined,
      undefined,
      undefined,
      (step) => {
        if (step.type === 'text' && step.detail) live.push(step.detail)
      },
      {
        idleOptions: clock.idleOptions,
        resetText: () => {
          live.length = 0
        },
      },
    )
    await first.ready
    expect(live).toEqual(['previous'])
    clock.expire()
    await expect(run).resolves.toMatchObject({ text: 'final', usagePartial: true })
    expect(live).toEqual(['final'])
    expect(calls[1]!.args).toEqual([
      'run',
      continueTurnPrompt(),
      '--format',
      'json',
      '--standalone',
      '--agent',
      'plan',
      '--session',
      'ses_plan',
    ])
  })

  it('sin ningun step_finish en el stream: error explícito, nunca usd=0 silencioso', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g5-no-cost', 'main', root)
    trackWorktree(wt)

    const proc = installMockSpawn(ndjson({ type: 'step_start', part: { type: 'step-start' } }))
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask())
    let caught: Error | null = null
    try {
      await opencodeEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
    } catch (e: any) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ExecutorOpencodeError)
    expect(caught!.message).toContain('step-finish')
  })

  it('líneas NDJSON corruptas/parciales se ignoran sin abortar el parseo del resto', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g5-partial', 'main', root)
    trackWorktree(wt)

    const stdout =
      ndjson(stepFinish(0.001, 10, 1)) +
      '{"type":"text","part":{"tex\n' +
      ndjson(stepFinish(0.002, 20, 2))
    const proc = installMockSpawn(stdout)
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask())
    const outcome = await opencodeEngine.run(ctx, {
      maxTokens: 1024,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(outcome.usd).toBeCloseTo(0.003, 6)
    expect(outcome.iterations).toBe(2)
  })

  it('orchestosModelToOpencodeModel: pasa ids provider/model nativos', () => {
    expect(orchestosModelToOpencodeModel('deepseek/deepseek-v4-flash')).toBe(
      'deepseek/deepseek-v4-flash',
    )
    expect(orchestosModelToOpencodeModel('anthropic/claude-sonnet-5')).toBe(
      'anthropic/claude-sonnet-5',
    )
    expect(orchestosModelToOpencodeModel(undefined)).toBeUndefined()
  })
})

describe('AUD.14 — malformed OpenCode metrics', () => {
  it('ignores null events and sums only finite numeric metrics', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('aud14-opencode', 'main', root)
    trackWorktree(wt)
    overrideBunSpawn(
      installMockSpawn(
        'null\n{"type":"step_finish","part":{"type":"step-finish","cost":"0.5","tokens":{"input":"8","output":1e999}}}\n' +
          ndjson(stepFinish(0.25, 4, 2)),
      ),
    )
    const result = await opencodeEngine.run(buildCtx(wt, baseTask()), {
      maxTokens: 4096,
      maxIterations: 3,
    })
    expect(result.usd).toBe(0.25)
    expect(result.inputTokens).toBe(4)
    expect(result.outputTokens).toBe(2)
    expect(result.iterations).toBe(2)
  })
})

describe('VER.5.4 — opencode run reanuda la sesión anterior', () => {
  const answer = ndjson(
    { type: 'text', sessionID: 'ses_old', part: { type: 'text', text: 'listo' } },
    stepFinish(0.001, 5, 1),
  )

  function spawnSequence(...runs: Array<{ stdout?: string; stderr?: string; exit?: number }>) {
    Bun.spawn = ((cmd: string[], opts?: { cwd?: string }) => {
      spawnCalls.push({ cmd: cmd.slice(), cwd: opts?.cwd ?? '' })
      const { stdout = '', stderr = '', exit = 0 } = runs.shift() ?? {}
      return {
        ...makeMockProc(stdout),
        stderr: new Response(stderr).body,
        exited: Promise.resolve(exit),
      }
    }) as any
  }

  async function run(name: string) {
    const root = makeGitRepo()
    const wt = createWorktree(name, 'main', root)
    trackWorktree(wt)
    const task = baseTask({
      retry_reason: 'falta el test',
      resume: { session_id: 'ses_old' } as Task['resume'],
    })
    const outcome = await opencodeEngine.run(buildCtx(wt, task), {
      maxTokens: 1024,
      maxIterations: 1,
      timeoutMs: 5000,
    })
    const commands = spawnCalls.map((call) => call.cmd.slice(call.cmd.indexOf('opencode') + 1))
    return { outcome, commands, task }
  }

  it('comprueba que existe y manda solo la corrección con --session', async () => {
    spawnSequence({}, { stdout: answer })
    const { outcome, commands, task } = await run('ver54-resume')
    expect(commands[0]).toEqual(['session', 'export', 'ses_old', '--standalone'])
    expect(commands).toHaveLength(2)
    expect(commands[1]![1]).toBe(correctionPrompt(task))
    expect(commands[1]!.slice(-2)).toEqual(['--session', 'ses_old'])
    expect(outcome.cliSessionId).toBe('ses_old')
    expect(outcome.costByIteration[0]!.args!.slice(-2)).toEqual(['--session', 'ses_old'])
  })

  it('sesión inexistente: sesión nueva con el prompt completo', async () => {
    spawnSequence({ exit: 1 }, { stdout: ndjson(stepFinish(0.001, 5, 1)) })
    const { outcome, commands } = await run('ver54-missing')
    expect(commands).toHaveLength(2)
    expect(commands[1]).not.toContain('--session')
    expect(commands[1]![1]).toContain('Task: G.5 opencode engine test')
    expect(outcome.inputTokens).toBe(5)
    expect(outcome.costByIteration[0]!.args).not.toContain('--session')
  })

  it('un error de sesión con trabajo ya hecho no repite la tarea', async () => {
    spawnSequence({}, { stdout: answer, stderr: 'tool: session not found', exit: 1 }, {})
    await expect(run('ver54-began')).rejects.toThrow('session not found')
    expect(spawnCalls).toHaveLength(2)
  })

  it('terminada sin texto y con salida 1: no se repite la tarea', async () => {
    const finish = stepFinish(0.001, 5, 1)
    const stopped = { ...finish, part: { ...finish.part, reason: 'stop' } }
    spawnSequence({}, { stdout: ndjson(stopped), exit: 1 })
    const { commands } = await run('ver54-answered')
    expect(commands).toHaveLength(2)
  })

  it('falla sin producir nada: sesión nueva', async () => {
    spawnSequence({}, { exit: 1 }, { stdout: ndjson(stepFinish(0.001, 5, 1)) })
    const { commands } = await run('ver54-broken')
    expect(commands).toHaveLength(3)
    expect(commands[2]).not.toContain('--session')
    expect(commands[2]![1]).toContain('Task: G.5 opencode engine test')
  })
})

describe('opencode run que termina con error', () => {
  const failed = {
    type: 'error',
    error: { type: 'provider.quota', message: 'Usage limit reached' },
  }
  const step = (reason: string) => ({
    type: 'step_finish',
    part: { type: 'step-finish', reason, cost: 0.02, tokens: { input: 30, output: 4 } },
  })
  const chat = (exit: number, ...events: object[]) => {
    Bun.spawn = (() => ({
      ...makeMockProc(ndjson(...events)),
      exited: Promise.resolve(exit),
    })) as any
    return runOpencodeChat(tmpdir(), '', 'hello', undefined)
  }

  it('un error tras un paso completo falla con su motivo e informa el gasto', async () => {
    const error = await chat(1, step('tool-calls'), failed).catch((e) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('Usage limit reached')
    expect(recoveryUsageFor(error)).toEqual({
      inputTokens: 30,
      outputTokens: 4,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      usd: 0.02,
    })
  })

  it('un paso a medias al fallar deja el gasto como parcial', async () => {
    const started = { type: 'step_start', part: { type: 'step-start' } }
    const error = await chat(1, step('tool-calls'), started, failed).catch((e) => e)
    expect(recoveryUsageFor(error)).toMatchObject({ usd: 0.02, usagePartial: true })
  })

  it('un error sin ningún paso dice el motivo del CLI', async () => {
    await expect(chat(1, failed)).rejects.toThrow('Usage limit reached')
  })

  it('una salida con error a mitad del trabajo falla', async () => {
    await expect(chat(137, step('tool-calls'))).rejects.toThrow('exited with code 137')
  })

  it('una respuesta final ya dada se conserva', async () => {
    await expect(chat(1, failed, step('stop'))).resolves.toMatchObject({ usd: 0.02 })
  })
})
