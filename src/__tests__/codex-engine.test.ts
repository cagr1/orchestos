/**
 * G.4.2b — unit tests for the codex ExecutorEngine (`codex exec`, headless).
 *
 * Mismo patrón que external-engine.test.ts/opencode-engine.test.ts
 * (Bun.spawn/Bun.which overrideados, worktree real vía createWorktree + git).
 * Diferencia clave: codex NO expone total_cost_usd en su JSONL (a diferencia
 * de claude/opencode) — el costo se computa vía calcCost() sobre el catálogo
 * real, así que estos tests seedean un catálogo de disco (mismo patrón que
 * harness-engine-persistence.test.ts) para que `openai/gpt-5.4` resuelva a
 * un precio real. Los modelos sin precio mantienen el costo como desconocido.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _resetCatalog, ensureCatalogLoaded } from '../router/model-catalog.ts'
import {
  buildCodexArgs,
  buildCodexArgsDisplay,
  buildCodexChatArgs,
  buildCodexResumeArgs,
  CODEX_CHAT_EFFORT_LEVELS,
  codexEngine,
  codexSessionUsage,
  ExecutorCodexError,
  orchestosModelToCodexModel,
  parseCodexStream,
  readCodexRolloutContext,
  runCodexChat,
  sinceSessionStart,
} from '../run/executors/codex.ts'
import type { RunContext } from '../run/middleware.ts'
import { createWorktree, git, type Worktree } from '../run/sandbox.ts'
import type { Task } from '../tasks/schema.ts'

import {
  cliRecoveryProcess,
  idleTestClock,
  spawnRecoveryProcesses,
} from './fixtures/cli-recovery.ts'

// Seedea el catálogo en un ORCHESTOS_HOME temporal — mismo gotcha documentado
// en harness-engine-persistence.test.ts: cacheFilePath() resuelve a
// ${ORCHESTOS_HOME}/.orchestos/cache/models.json (con `.orchestos/` interpuesto).
function seedCatalog(): string {
  const home = mkdtempSync(join(tmpdir(), 'orchestos-g42b-cat-'))
  mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
  writeFileSync(
    join(home, '.orchestos', 'cache', 'models.json'),
    JSON.stringify({
      schemaVersion: 2,
      fetchedAt: Date.now(),
      models: {
        'openai/gpt-5.4': {
          contextLength: 400000,
          priceIn: 2,
          priceOut: 10,
          supportsReasoning: true,
          maxOutputTokens: 128000,
        },
        'openai/gpt-6-luna': {
          contextLength: 400000,
          priceIn: 2,
          priceOut: 10,
          supportsReasoning: true,
          maxOutputTokens: 128000,
        },
      },
    }),
  )
  return home
}

const _testOrchHome = seedCatalog()
const _prevOrchHome = process.env.ORCHESTOS_HOME
const originalWhich = Bun.which

beforeAll(async () => {
  process.env.ORCHESTOS_HOME = _testOrchHome
  _resetCatalog()
  await ensureCatalogLoaded()
})

// Sin esto, cualquier archivo de test que corra DESPUÉS de este en el mismo
// proceso de `bun test` y sea el PRIMERO en importar `db.ts` (el singleton se
// resuelve una sola vez, en su primer import) queda apuntando a este
// `_testOrchHome` — un directorio que nunca corrió `runMigrations()` — con
// fallos tipo "no such table: instincts". Hallazgo real de CI (2026-08-14),
// ver LEDGER.md. Mismo patrón de restauración que engine-selection.test.ts/
// harness-engine-persistence.test.ts.
afterAll(() => {
  if (_prevOrchHome === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = _prevOrchHome
  rmSync(_testOrchHome, { recursive: true, force: true })
})

beforeEach(() => {
  ;(Bun as any).which = (_bin: string) => '/usr/local/bin/codex'
})
afterEach(() => {
  Bun.which = originalWhich
})

// -- fixtures (mismo patrón que opencode-engine.test.ts) ------------------------

const originalSpawn = Bun.spawn

it('VER.1.2 task exec and resumed exec carry the web MCP offer', () => {
  const offer = { tools: ['verify_web'], root: '/web', previewDir: '/previews/task' }
  for (const args of [
    buildCodexArgs('prompt', undefined, undefined, offer),
    buildCodexResumeArgs('session', undefined, undefined, offer),
    // Lo que History muestra debe ser lo que recibe el subproceso.
    buildCodexArgsDisplay(undefined, undefined, offer),
  ]) {
    expect(args).not.toContain('features.plugins=false')
    expect(args).not.toContain('features.remote_plugin=false')
    expect(args).toContain('mcp_servers.orchestos.default_tools_approval_mode="approve"')
    const config = args.find((arg) => arg.startsWith('mcp_servers.orchestos.args='))!
    expect(JSON.parse(config.split('=').slice(1).join('='))).toEqual([
      join(import.meta.dir, '../mcp/server.ts'),
      '--tools',
      'verify_web',
      '--root',
      '/web',
      '--preview-dir',
      '/previews/task',
    ])
  }
})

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
  env?: Record<string, string | undefined>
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
  spawnCalls.length = 0
})

function overrideBunSpawn(proc: MockProc) {
  Bun.spawn = ((cmd: string[], opts?: { cwd?: string; env?: Record<string, string> }) => {
    spawnCalls.push({ cmd: cmd.slice(), cwd: opts?.cwd ?? '', env: opts?.env })
    proc.start?.()
    return proc as unknown as ReturnType<typeof Bun.spawn>
  }) as typeof Bun.spawn
}

function makeGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-g42b-codex-'))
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
function trackWorktree(wt: Worktree) {
  worktrees.push(wt)
  repos.push(wt.projectRoot)
}

function baseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'g42b-codex-test',
    description: 'G.4.2b codex engine test',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
}

function buildCtx(worktree: Worktree, task: Task, model = 'openai/gpt-5.4'): RunContext {
  return {
    opts: { projectRoot: worktree.projectRoot } as any,
    taskClass: 'implement',
    model,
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

// JSONL real (probado en vivo el 2026-07-27 con `codex exec --json` contra un git repo temporal).
function jsonl(...events: object[]): string {
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`
}

const turnCompleted = (input: number, output: number) => ({
  type: 'turn.completed',
  usage: {
    input_tokens: input,
    output_tokens: output,
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    reasoning_output_tokens: 0,
  },
})

// -- tests ---------------------------------------------------------------------

describe('G.4.2b — codexEngine (codex subprocess)', () => {
  it('advertises and encodes the verified chat effort controls', () => {
    expect(CODEX_CHAT_EFFORT_LEVELS).toEqual([
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
      'ultra',
    ])
    expect(buildCodexChatArgs('hello', 'gpt-5.4', 'high')).toContain('model_reasoning_effort=high')
    expect(buildCodexChatArgs('hello', 'gpt-5.4')).not.toContain('model_reasoning_effort')
  })
  it('requests reasoning summaries on task and chat invocations', () => {
    expect(buildCodexArgs('hello')).toContain('model_reasoning_summary=auto')
    expect(buildCodexArgsDisplay()).toContain('model_reasoning_summary=auto')
    expect(buildCodexChatArgs('hello')).toContain('model_reasoning_summary=auto')
  })
  it('envía prompts por stdin y no los expone en argv', () => {
    const prompt = 'linea1\nlinea2 "x" & y'
    for (const args of [buildCodexArgs(prompt), buildCodexChatArgs(prompt)]) {
      expect(args).toContain('-')
      expect(args.some((arg) => arg.includes('linea1'))).toBe(false)
    }
  })
  it('UI.24.6a — una imagen = un --image <ruta>; sin imágenes los args no cambian', () => {
    const base = buildCodexChatArgs('p', 'gpt-5.4', 'high')
    expect(buildCodexChatArgs('p', 'gpt-5.4', 'high', [])).toEqual(base)
    expect(base).not.toContain('--image')
    const withImages = buildCodexChatArgs('p', 'gpt-5.4', 'high', ['/t/a.png', '/t/b.jpg'])
    expect(withImages.slice(base.length)).toEqual(['--image', '/t/a.png', '--image', '/t/b.jpg'])
  })
  it('preserva la configuración global y permite chat sin Git', () => {
    const args = buildCodexChatArgs('prompt')
    expect(args).not.toContain('--ignore-user-config')
    expect(args).toContain('--skip-git-repo-check')
  })

  it('USO.109 — la tarea usa el home del usuario y recibe identidad de escritor', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('r851-codex-home', 'main', root)
    trackWorktree(wt)
    writeFileSync(join(wt.path, 'out.txt'), 'ok\n')
    overrideBunSpawn(installMockSpawn(jsonl(turnCompleted(10, 2))))

    await codexEngine.run(buildCtx(wt, baseTask({ engine: 'codex' })), {
      maxTokens: 8192,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0]!.cwd).toBe(wt.path)
    expect(spawnCalls[0]!.env?.CODEX_HOME).toBeUndefined()
    expect(spawnCalls[0]!.env?.ORCHESTOS_ROLE).toBe('executor')
    expect(spawnCalls[0]!.env?.AGENT_WRITER_TOKEN).toBeTruthy()
  })

  it('USO.109 — el chat de worktree usa el home del usuario sin identidad de ejecutor', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('r851-chat-home', 'main', root)
    trackWorktree(wt)
    overrideBunSpawn(installMockSpawn(jsonl(turnCompleted(10, 2))))

    await runCodexChat(
      wt.path,
      'system',
      'hello',
      5000,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      wt.projectRoot,
    )

    expect(spawnCalls[0]!.cwd).toBe(wt.path)
    expect(spawnCalls[0]!.env?.CODEX_HOME).toBeUndefined()
    expect(spawnCalls[0]!.env?.ORCHESTOS_ROLE).toBeUndefined()
    expect(spawnCalls[0]!.env?.AGENT_WRITER_TOKEN).toBeUndefined()
    expect(existsSync(join(wt.path, '.orchestos', 'agent-home'))).toBe(false)
  })

  it('runCodexChat reports null price for a CLI default model', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-codex-chat-cost-'))
    try {
      overrideBunSpawn(installMockSpawn(jsonl(turnCompleted(10, 2))))
      const result = await runCodexChat(root, 'system', 'hello', 5000)
      expect(result.usd).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  // CX.6 — línea real del rollout (2026-10-17): contexto = last_token_usage.total_tokens, no el acumulado.
  it('CX.6 — readCodexRolloutContext lee el último token_count del rollout por thread_id', async () => {
    const home = mkdtempSync(join(tmpdir(), 'orchestos-codex-rollout-'))
    try {
      const dir = join(home, 'sessions', '2026', '10', '17')
      mkdirSync(dir, { recursive: true })
      const tc = (last: number) =>
        JSON.stringify({
          payload: {
            type: 'token_count',
            info: {
              last_token_usage: { input_tokens: last - 5, total_tokens: last },
              total_token_usage: { input_tokens: 41364 },
              model_context_window: 258400,
            },
          },
        })
      writeFileSync(
        join(dir, 'rollout-2026-10-17T10-00-00-thread-1.jsonl'),
        `${tc(11000)}\n${tc(20790)}\n`,
      )
      writeFileSync(join(dir, 'rollout-2026-10-17T10-00-00-thread-2.jsonl'), `${tc(999)}\n`)
      expect(await readCodexRolloutContext(home, 'thread-1')).toEqual({
        contextUsed: 20790,
        contextWindow: 258400,
      })
      expect(await readCodexRolloutContext(home, 'missing')).toEqual({
        contextUsed: null,
        contextWindow: null,
      })
      expect(await readCodexRolloutContext(home, undefined)).toEqual({
        contextUsed: null,
        contextWindow: null,
      })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('subtracts cached input and exposes cache counts for Codex chat', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-codex-chat-cache-'))
    try {
      overrideBunSpawn(
        installMockSpawn(
          jsonl({
            type: 'turn.completed',
            usage: { input_tokens: 20500, cached_input_tokens: 20000, output_tokens: 10 },
          }),
        ),
      )
      const result = await runCodexChat(root, 'system', 'hello', 5000)
      expect(result.inputTokens).toBe(500)
      expect(result.cacheReadTokens).toBe(20000)
      expect(result.cacheWriteTokens).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('happy path: JSONL con turn.completed → outcome con costo computado vía calcCost()', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-happy', 'main', root)
    trackWorktree(wt)

    writeFileSync(join(wt.path, 'out.txt'), 'hello from codex\n')

    const stdout = jsonl(
      { type: 'thread.started', thread_id: 'abc' },
      { type: 'turn.started' },
      {
        type: 'item.completed',
        item: { id: 'item_0', type: 'agent_message', text: 'voy a escribir el archivo' },
      },
      {
        type: 'item.completed',
        item: { id: 'item_1', type: 'file_change', changes: [{ path: 'out.txt', kind: 'add' }] },
      },
      turnCompleted(1000, 200),
    )
    const proc = installMockSpawn(stdout)
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask({ engine: 'codex' }))
    ctx.cliEffort = 'medium'
    const outcome = await codexEngine.run(ctx, {
      maxTokens: 8192,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0]!.cwd).toBe(wt.path)
    expect(spawnCalls[0]!.cmd[0]).toBe('/usr/local/bin/codex') // WIN.6: arranca el binario resuelto por Bun.which
    expect(spawnCalls[0]!.cmd).toContain('exec')
    expect(spawnCalls[0]!.cmd).toContain('--json')
    expect(spawnCalls[0]!.cmd).not.toContain('--sandbox')
    expect(spawnCalls[0]!.cmd).toContain('default_permissions="orchestos"')
    expect(spawnCalls[0]!.cmd).toContain('-m')
    expect(spawnCalls[0]!.cmd).toContain('gpt-5.4') // prefijo openai/ pelado
    expect(spawnCalls[0]!.cmd).toContain('-c')
    expect(spawnCalls[0]!.cmd).toContain('model_reasoning_effort=medium')
    expect(outcome.cliSessionId).toBe('abc')
    expect(ctx.task.cli_effort).toBeUndefined()

    expect(outcome.files).toEqual([{ path: 'out.txt', content: 'hello from codex\n' }])
    expect(outcome.inputTokens).toBe(1000)
    expect(outcome.outputTokens).toBe(200)
    // calcCost: (1000/1e6)*2 + (200/1e6)*10 = 0.002 + 0.002 = 0.004
    expect(outcome.usd).toBeCloseTo(0.004, 6)
    expect(outcome.iterations).toBe(1)
    expect(outcome.costByIteration[0]!.label).toBe('codex (exec)')
    expect(outcome.costByIteration[0]!.binary).toBe('codex')
    expect(outcome.costByIteration[0]!.args).toContain('-c')
    expect(outcome.costByIteration[0]!.args).toContain('model_reasoning_effort=medium')
    expect(outcome.log[0]).toContain('1 file(s) changed')
  })

  it('acepta id nativo de Codex y lo tarifa con el id openai del catálogo', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-native-id', 'main', root)
    trackWorktree(wt)
    overrideBunSpawn(installMockSpawn(jsonl(turnCompleted(1000, 200))))

    const ctx = buildCtx(wt, baseTask(), 'gpt-6-luna')
    const outcome = await codexEngine.run(ctx, {
      maxTokens: 1024,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0]!.cmd).toContain('gpt-6-luna')
    expect(outcome.usd).toBeCloseTo(0.004, 6)
  })

  // BB.6 (2026-08-18) — este test afirmaba antes que un modelo no-OpenAI "omite
  // -m y codex usa su default". Ese era exactamente el bug: codex corría con un
  // modelo desconocido y el costo se tarifaba igual con `ctx.model`, produciendo
  // un número falso con apariencia de real (el $0.00924 de BB.4). Ahora el run
  // se rechaza ANTES del spawn.
  it('modelo no-OpenAI: falla ANTES de spawnear, sin fabricar un costo (BB.6)', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-nonopenai', 'main', root)
    trackWorktree(wt)

    const proc = installMockSpawn(jsonl(turnCompleted(10, 1)))
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask(), 'anthropic/claude-sonnet-5')
    let caught: Error | null = null
    try {
      await codexEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
    } catch (e: any) {
      caught = e
    }

    // No se gastó un solo token: el guard corre antes de lanzar el proceso.
    expect(spawnCalls.length).toBe(0)
    expect(caught).toBeInstanceOf(ExecutorCodexError)
    expect(caught!.message).toContain('refuses to fabricate')
    // El mensaje dice qué hacer, no solo qué falló.
    expect(caught!.message).toContain('anthropic/claude-sonnet-5')
    expect(caught!.message).toMatch(/--engine external|--engine opencode/)
  })

  it('ejecuta un modelo fuera del catálogo y avisa que su costo es desconocido', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('bb6-openai-uncatalogued', 'main', root)
    trackWorktree(wt)

    const proc = installMockSpawn(jsonl(turnCompleted(10, 1)))
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask(), 'openai/gpt-not-in-catalog')
    const outcome = await codexEngine.run(ctx, {
      maxTokens: 1024,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(spawnCalls).toHaveLength(1)
    expect(spawnCalls[0]?.cmd).toContain('gpt-not-in-catalog')
    expect(outcome).toMatchObject({ inputTokens: 10, outputTokens: 1, usd: 0, usdUnknown: true })
    expect(outcome.log).toContain(
      'cost unknown: model openai/gpt-not-in-catalog not in pricing catalog',
    )
    expect(outcome.costByIteration[0]?.source).toBe('unknown')
  })

  it('binario ausente: throw con mensaje accionable ANTES de crear worktree o spawn', async () => {
    const originalW = Bun.which
    ;(Bun as any).which = (_bin: string) => null
    try {
      const root = makeGitRepo()
      const wt = createWorktree('g42b-no-binary', 'main', root)
      trackWorktree(wt)

      const proc = installMockSpawn(jsonl(turnCompleted(1, 1)))
      overrideBunSpawn(proc)

      const ctx = buildCtx(wt, baseTask())
      let caught: Error | null = null
      try {
        await codexEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
      } catch (e: any) {
        caught = e
      }

      expect(caught).toBeInstanceOf(ExecutorCodexError)
      expect(caught!.message).toContain('"codex"')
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
      await codexEngine.run(ctx as any, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
    } catch (e: any) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ExecutorCodexError)
    expect(caught!.message).toContain('worktree sandbox mode')
  })

  it.each(['task', 'chat'] as const)('NORTE.2.6b.1: Codex %s recovery', async (surface) => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-idle', 'main', root)
    trackWorktree(wt)
    const model = 'openai/gpt-5.4'
    for (const mode of ['resume', 'restart', 'pause', 'cancel', 'expired']) {
      const clock = idleTestClock()
      const controller = new AbortController()
      const thread = { type: 'thread.started', thread_id: 'codex-thread' }
      const completed = {
        type: 'turn.completed',
        usage: {
          input_tokens: 22,
          cached_input_tokens: 7,
          cache_write_input_tokens: 3,
          output_tokens: 5,
        },
      }
      const draft = { type: 'item.completed', item: { type: 'agent_message', text: 'draft' } }
      const finished = { type: 'item.completed', item: { type: 'agent_message', text: 'finished' } }
      const first = cliRecoveryProcess(
        mode === 'restart'
          ? ''
          : jsonl(thread, draft, ...(['resume', 'pause'].includes(mode) ? [completed] : [])),
        true,
      )
      // Un `exec resume` informa el acumulado de la sesión, no lo de su turno.
      const total = {
        type: 'turn.completed',
        usage: {
          input_tokens: 44,
          cached_input_tokens: 14,
          cache_write_input_tokens: 6,
          output_tokens: 10,
        },
      }
      const success = cliRecoveryProcess(
        jsonl(thread, finished, mode === 'resume' ? total : completed),
      )
      const second =
        mode === 'pause'
          ? cliRecoveryProcess(jsonl(thread), true)
          : mode === 'expired'
            ? cliRecoveryProcess(jsonl({ type: 'error', message: 'no rollout found for thread' }))
            : success
      const calls = spawnRecoveryProcesses(
        first,
        ...(mode === 'cancel' ? [] : [second]),
        ...(mode === 'expired' ? [success] : []),
      )
      let liveText = ''
      const steps: string[] = []
      const onStep = (step: import('../run/executors/step-event.ts').ExecutorStepEvent) => {
        if (step.type === 'text' && step.detail) {
          steps.push(step.detail)
          liveText += step.detail
        }
      }
      const turn =
        surface === 'task'
          ? codexEngine.run(buildCtx(wt, baseTask()), {
              maxTokens: 1024,
              maxIterations: 1,
              signal: controller.signal,
              idleOptions: clock.idleOptions,
              onStep,
            })
          : runCodexChat(
              wt.path,
              'system',
              'hello',
              undefined,
              model,
              undefined,
              onStep,
              undefined,
              undefined,
              undefined,
              root,
              [],
              undefined,
              controller.signal,
              false,
              false,
              undefined,
              {
                idleOptions: clock.idleOptions,
                resetText: () => {
                  liveText = ''
                },
              },
            )
      const settled = turn.catch((error: unknown) => error)
      await first.ready
      clock.expire()
      if (mode === 'cancel') {
        controller.abort()
        expect(await settled).toBeInstanceOf(Error)
        expect(calls).toHaveLength(1)
        expect(first.signals).toEqual(['SIGTERM'])
        continue
      }
      await second.ready
      if (mode === 'pause') clock.expire()
      const value = await settled
      expect(first.signals).toEqual(['SIGTERM'])
      expect(calls).toHaveLength(mode === 'expired' ? 3 : 2)
      if (mode === 'restart') {
        expect(calls[1]?.args).toEqual(calls[0]?.args)
        expect(await calls[1]?.input?.text()).toBe(await calls[0]?.input?.text())
      } else {
        expect(calls[1]?.args.slice(0, 5)).toEqual([
          'exec',
          'resume',
          'codex-thread',
          '-',
          '--json',
        ])
        expect(await calls[1]?.input?.text()).toBe('Continúa donde quedaste.')
        if (surface === 'chat') expect(calls[1]?.args).toContain('sandbox_mode="read-only"')
        expect(steps).toContain('draft')
      }
      if (mode === 'expired') {
        expect(calls[2]?.args).toEqual(calls[0]?.args)
        expect(await calls[2]?.input?.text()).toBe(await calls[0]?.input?.text())
      }
      const measured = { inputTokens: 15, outputTokens: 5, cacheReadTokens: 7, cacheWriteTokens: 3 }
      if (mode === 'pause') {
        const reason = 'No agent activity for 5 min (2 attempts)'
        expect(second.signals).toEqual(['SIGTERM'])
        if (surface === 'chat') {
          expect(value).toMatchObject({
            notice: { message: reason },
            usage: { ...measured, usagePartial: true },
          })
        } else {
          expect(value).toMatchObject({
            ...measured,
            pauseReason: reason,
            cliSessionId: 'codex-thread',
          })
        }
      } else if (surface === 'chat') {
        const totals =
          mode === 'resume'
            ? { inputTokens: 30, outputTokens: 10, cacheReadTokens: 14, cacheWriteTokens: 6 }
            : { ...measured, usagePartial: true }
        expect(value).toMatchObject({ ...totals, text: 'finished' })
        expect(liveText).toBe('finished')
        if (mode === 'resume') expect((value as { usd: number }).usd).toBeCloseTo(0.0002, 10)
      } else {
        const totals =
          mode === 'resume'
            ? { inputTokens: 30, outputTokens: 10, cacheReadTokens: 14, cacheWriteTokens: 6 }
            : measured
        expect(value).toMatchObject({ ...totals, finalText: 'finished' })
        expect(
          (value as import('../run/executors/types.ts').ExecutorOutcome).costByIteration[0]?.label,
        ).toBe(mode === 'resume' ? 'codex (exec)' : 'codex (exec) (partial)')
      }
    }
  })

  it('sin turn.completed en el stream: error explícito, nunca usd=0 silencioso', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-no-cost', 'main', root)
    trackWorktree(wt)

    const proc = installMockSpawn(
      jsonl({ type: 'thread.started', thread_id: 'x' }, { type: 'turn.started' }),
    )
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask())
    let caught: Error | null = null
    try {
      await codexEngine.run(ctx, { maxTokens: 1024, maxIterations: 1, timeoutMs: 5000 })
    } catch (e: any) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ExecutorCodexError)
    expect(caught!.message).toContain('turn.completed')
  })

  it('líneas JSONL corruptas o de log (warnings de rmcp) se ignoran sin abortar el parseo', async () => {
    const root = makeGitRepo()
    const wt = createWorktree('g42b-partial', 'main', root)
    trackWorktree(wt)

    const stdout =
      'Reading additional input from stdin...\n' +
      '2026-07-27T16:36:14Z ERROR rmcp::transport::worker: worker quit with fatal\n' +
      jsonl(turnCompleted(50, 5))
    const proc = installMockSpawn(stdout)
    overrideBunSpawn(proc)

    const ctx = buildCtx(wt, baseTask())
    const outcome = await codexEngine.run(ctx, {
      maxTokens: 1024,
      maxIterations: 1,
      timeoutMs: 5000,
    })

    expect(outcome.inputTokens).toBe(50)
    expect(outcome.outputTokens).toBe(5)
  })

  it('orchestosModelToCodexModel: pela el prefijo openai/, undefined para todo lo demás', () => {
    expect(orchestosModelToCodexModel('openai/gpt-5.4')).toBe('gpt-5.4')
    expect(orchestosModelToCodexModel('anthropic/claude-sonnet-5')).toBeUndefined()
    expect(orchestosModelToCodexModel(undefined)).toBeUndefined()
  })
})

describe('ERP.4.8 — parseCodexStream.finalText', () => {
  const turn = JSON.stringify({
    type: 'turn.completed',
    usage: { input_tokens: 1, output_tokens: 1 },
  })
  const msg = (text: string) =>
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } })

  it('devuelve el texto del último agent_message', () => {
    const out = parseCodexStream([msg('primero'), msg('segundo'), turn].join('\n'))
    expect(out.finalText).toBe('segundo')
  })

  it('sin agent_message → undefined', () => {
    expect(parseCodexStream(turn).finalText).toBeUndefined()
  })
})

describe('USO.61-B — codex resume arguments', () => {
  it('uses stdin and config sandbox, preserving model, effort and native plugins', () => {
    const args = buildCodexResumeArgs('session-61', 'gpt-6-luna', 'medium')
    expect(args.slice(0, 5)).toEqual(['exec', 'resume', 'session-61', '-', '--json'])
    expect(args).toContain('default_permissions="orchestos"')
    expect(args).not.toContain('features.plugins=false')
    expect(args).not.toContain('features.remote_plugin=false')
    expect(args).toContain('model_reasoning_effort=medium')
    expect(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2)).toEqual(['-m', 'gpt-6-luna'])
    expect(args).not.toContain('--sandbox')
    expect(args).not.toContain('--color')
    expect(buildCodexResumeArgs('session-61')).not.toContain('-m')
  })
})

it('VER.5.6: a resumed exec session is charged only for what the retry added', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-usage-'))
  const line = (input: number, output: number) =>
    JSON.stringify({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: {
            input_tokens: input,
            cached_input_tokens: 40,
            output_tokens: output,
          },
        },
      },
    })
  try {
    const dir = join(home, 'sessions', '2026', '12', '23')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'rollout-x-thread-1.jsonl'),
      `${line(50, 5)}\nnot json\n${line(100, 416)}\n`,
    )
    const before = codexSessionUsage(home, 'thread-1')
    expect(before).toEqual({
      inputTokens: 60,
      cacheReadTokens: 40,
      cacheWriteTokens: 0,
      outputTokens: 416,
    })
    const cumulative = {
      inputTokens: 90,
      cacheReadTokens: 70,
      cacheWriteTokens: 0,
      outputTokens: 579,
    }
    expect(sinceSessionStart(cumulative, before)).toEqual({
      inputTokens: 30,
      cacheReadTokens: 30,
      cacheWriteTokens: 0,
      outputTokens: 163,
    })
    expect(codexSessionUsage(home, 'missing')).toBeNull()
    expect(sinceSessionStart(cumulative, null)).toEqual(cumulative)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
