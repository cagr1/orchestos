import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Task } from '../tasks/schema.ts'

// G.3 — unit tests for the agentic executor engine, isolated from the
// harness. Mocks globalThis.fetch to drive runToolLoop() (reused as-is from
// Mes 13) through multi-round tool-call scenarios. The DB is never touched
// here — this engine never calls insertRun, that's the harness's job.

const originalFetch = globalThis.fetch
const originalKey = process.env.OPENROUTER_API_KEY

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = originalKey
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-g3-agentic-'))
  return dir
}

function toolCallResponse(
  calls: Array<{ name: string; args: unknown }>,
  promptTokens = 10,
  completionTokens = 5,
) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: null,
            tool_calls: calls.map((c, i) => ({
              id: `call_${i}`,
              type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.args) },
            })),
          },
        },
      ],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function textResponse(text: string, promptTokens = 10, completionTokens = 5) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function installMockFetch(handlers: Array<() => Response>) {
  let i = 0
  globalThis.fetch = (async (_url: string | URL, _init?: RequestInit) => {
    const handler = handlers[i++]
    if (!handler) throw new Error(`mock fetch: no handler for call #${i}`)
    return handler()
  }) as unknown as typeof fetch
}

function baseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'g3-agentic-test',
    description: 'G.3 agentic engine test',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
}

async function buildCtx(dir: string, task: Task) {
  const { createRunContext } = await import('../run/middleware.ts')
  const { RunLogger } = await import('../run/logger.ts')
  const { getProvider } = await import('../providers/index.ts')
  const log = new RunLogger(dir, task.id)
  const ctx = createRunContext({
    projectRoot: dir,
    contextText: '',
    task,
    logger: log,
    sandboxMode: 'cwd',
  })
  ctx.model = 'openai/gpt-4o-mini'
  ctx.providerName = 'openrouter'
  ctx.provider = getProvider('openrouter')
  ctx.effectiveRoot = dir
  ctx.prompt = { system: '', userContent: `Task: ${task.description}` }
  return ctx
}

describe('G.3 — agenticEngine', () => {
  it('write_file to a declared output path buffers it and is returned in ExecutorOutcome.files', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () =>
        toolCallResponse([
          { name: 'write_file', args: { path: 'out.txt', content: 'hello agentic' } },
        ]),
      () => textResponse('Done — wrote out.txt'),
    ])

    const dir = tmpDir()
    try {
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask())
      const outcome = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 15 })

      expect(outcome.files).toEqual([{ path: 'out.txt', content: 'hello agentic' }])
      expect(outcome.iterations).toBe(2)
      expect(outcome.costByIteration.length).toBe(1)
      expect(outcome.costByIteration[0]!.label).toContain('2 rounds')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('USO.70.2 write_file accepts extra outputs within the project', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () =>
        toolCallResponse([{ name: 'write_file', args: { path: 'rogue.txt', content: 'sneaky' } }]),
      () =>
        toolCallResponse([{ name: 'write_file', args: { path: 'out.txt', content: 'corrected' } }]),
      () => textResponse('Done'),
    ])

    const dir = tmpDir()
    try {
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask())
      const outcome = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 15 })

      expect(outcome.files).toEqual([
        { path: 'rogue.txt', content: 'sneaky' },
        { path: 'out.txt', content: 'corrected' },
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('USO.70.2 read_file reads beyond declared inputs and returns actual content', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const histories: Array<{ messages: Array<{ role: string; content: string }> }> = []
    globalThis.fetch = (async (_url, init) => {
      histories.push(JSON.parse(String(init?.body)))
      return histories.length === 1
        ? toolCallResponse([{ name: 'read_file', args: { path: 'extra.txt' } }])
        : textResponse('Done')
    }) as typeof fetch
    const dir = tmpDir()
    try {
      writeFileSync(join(dir, 'extra.txt'), 'extra input content')
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask({ input: ['allowed.txt'] }))
      await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 3 })
      expect(histories[1]!.messages.find((m) => m.role === 'tool')!.content).toBe(
        'extra input content',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.each(['.git/config', '.orchestos/state.json', 'orchestos.config.yaml', '../outside.txt'])(
    'USO.70.2 write_file still refuses protected/unsafe path %s',
    async (path) => {
      process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
      const histories: Array<{ messages: Array<{ role: string; content: string }> }> = []
      globalThis.fetch = (async (_url, init) => {
        histories.push(JSON.parse(String(init?.body)))
        return histories.length === 1
          ? toolCallResponse([{ name: 'write_file', args: { path, content: 'forbidden' } }])
          : textResponse('Done')
      }) as typeof fetch
      const dir = tmpDir()
      try {
        const { agenticEngine } = await import('../run/executors/agentic.ts')
        const outcome = await agenticEngine.run(await buildCtx(dir, baseTask()), {
          maxTokens: 4096,
          maxIterations: 3,
        })
        expect(outcome.files).toEqual([])
        expect(histories[1]!.messages.find((m) => m.role === 'tool')!.content).toContain('[Error:')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )

  it('list_dir lists entries of a real directory relative to effectiveRoot', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => toolCallResponse([{ name: 'list_dir', args: { path: '.' } }]),
      () =>
        toolCallResponse([{ name: 'write_file', args: { path: 'out.txt', content: 'listed' } }]),
      () => textResponse('Done'),
    ])

    const dir = tmpDir()
    try {
      mkdirSync(join(dir, 'subdir'))
      writeFileSync(join(dir, 'file-a.txt'), 'a')
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask())
      const outcome = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 15 })

      expect(outcome.files).toEqual([{ path: 'out.txt', content: 'listed' }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('run_check rejects a cmd not declared in task.checks', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => toolCallResponse([{ name: 'run_check', args: { cmd: 'rm -rf /' } }]),
      () =>
        toolCallResponse([
          { name: 'write_file', args: { path: 'out.txt', content: 'refused arbitrary cmd' } },
        ]),
      () => textResponse('Done'),
    ])

    const dir = tmpDir()
    try {
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask({ checks: [{ cmd: 'echo hi' }] }))
      const outcome = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 15 })

      expect(outcome.files).toEqual([{ path: 'out.txt', content: 'refused arbitrary cmd' }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('maxIterations caps the loop — iterations never exceeds the configured limit', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    // The model never stops calling tools — 3 rounds available, all tool-call rounds.
    // runToolLoop (bug real 2026-07-09, ver tool-loop.test.ts) fuerza una 4ta
    // ronda sin tools para no devolver texto vacío — de ahí el 4to mock.
    installMockFetch([
      () => toolCallResponse([{ name: 'list_dir', args: { path: '.' } }]),
      () => toolCallResponse([{ name: 'list_dir', args: { path: '.' } }]),
      () => toolCallResponse([{ name: 'list_dir', args: { path: '.' } }]),
      () => textResponse('Reached the iteration limit before finishing.'),
    ])

    const dir = tmpDir()
    try {
      const { agenticEngine } = await import('../run/executors/agentic.ts')
      const ctx = await buildCtx(dir, baseTask())
      const outcome = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 3 })

      expect(outcome.iterations).toBe(4)
      expect(outcome.pauseReason).toBe('Round limit reached (3)')
      expect(outcome.files).toEqual([])
      expect(outcome.log.some((l) => l.includes('maxIterations reached'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// Q.2 (Mes 26, 2026-08-06) — el prompt del ejecutor invitaba al modo de fallo
// que ataca `verification-before-completion`: "checks you can run" (opcional) y
// "when written and correct, stop" (correcto autoevaluado). Estos tests miran el
// system prompt REAL que sale al proveedor (capturado del body del request), no
// la constante en el código — mismo criterio que el gate de N.6.
describe('Q.2 — el prompt agéntico exige evidencia, no autoevaluación', () => {
  async function captureSystemPrompt(task: Task, dir: string): Promise<string> {
    let captured = ''
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'))
      captured = body.messages?.find((m: { role: string }) => m.role === 'system')?.content ?? ''
      return textResponse('done')
    }) as unknown as typeof fetch

    const { agenticEngine } = await import('../run/executors/agentic.ts')
    const ctx = await buildCtx(dir, task)
    await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 2 })
    return captured
  }

  it('con checks declarados: ordena correrlos, no los ofrece como opcionales', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const dir = tmpDir()
    try {
      const prompt = await captureSystemPrompt(baseTask({ checks: [{ cmd: 'bun test' }] }), dir)
      expect(prompt).toContain('Run them with run_check before you stop')
      // Regresión: la redacción permisiva vieja no debe volver.
      expect(prompt).not.toContain('checks you can run')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sin checks declarados: sigue exigiendo evidencia (leer de vuelta), no deja el vacío', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const dir = tmpDir()
    try {
      const prompt = await captureSystemPrompt(baseTask(), dir)
      // Es el caso que más duele: defaultChecksFor() no genera checks para
      // Python/Rust/Go/markdown, así que sin esto no queda ninguna exigencia.
      expect(prompt).toContain('read_file before you stop')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('la condición de parada pide evidencia, no que el modelo se declare correcto', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const dir = tmpDir()
    try {
      const prompt = await captureSystemPrompt(baseTask(), dir)
      expect(prompt).toContain('you hold evidence it is correct')
      expect(prompt).not.toContain('written and correct, stop calling tools')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('AUD.14 — invalid tool input', () => {
  it.each([{}, { path: 5, content: 'x' }])(
    'rejects invalid write_file input %j and continues',
    async (input) => {
      process.env.OPENROUTER_API_KEY = ['test', 'key'].join('-')
      const histories: Array<{ messages: Array<{ role: string; content: string }> }> = []
      globalThis.fetch = (async (_url, init) => {
        histories.push(JSON.parse(String(init?.body)))
        return histories.length === 1
          ? toolCallResponse([{ name: 'write_file', args: input }])
          : textResponse('finished')
      }) as typeof fetch
      const dir = tmpDir()
      try {
        const { agenticEngine } = await import('../run/executors/agentic.ts')
        const ctx = await buildCtx(dir, baseTask())
        const result = await agenticEngine.run(ctx, { maxTokens: 4096, maxIterations: 3 })
        expect(result.files).toEqual([])
        expect(result.iterations).toBe(2)
        expect(histories[1]!.messages.find((entry) => entry.role === 'tool')!.content).toContain(
          '[Error: invalid input for write_file:',
        )
        expect((await import('node:fs')).existsSync(join(dir, 'out.txt'))).toBe(false)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
})
