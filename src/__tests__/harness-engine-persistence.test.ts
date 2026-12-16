/**
 * G.4 — el harness persiste `cost_breakdown_json` en cada `insertRun` del
 * success path, con un label canónico que el dashboard y `runs --detail`
 * pueden parsear para derivar `engine` + `iterations`:
 *   - single-shot → label "single-shot", iterations 1
 *   - agentic     → label "agentic (N rounds)", iterations N
 *
 * Misma estrategia que harness-evidence.test.ts: mock globalThis.fetch, leer
 * el runId retornado por runTask(), consultar getRun() para inspeccionar la fila
 * persistida. No mockeamos módulos.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import { db } from '../db/sqlite.ts'
import { _resetCatalog } from '../router/model-catalog.ts'
import type { Task } from '../tasks/schema.ts'

const tempDirs: string[] = []

// Seedea el catálogo de modelos en un ORCHESTOS_HOME temporal para que
// ensureCatalogLoaded() lo lea de disco y NO consuma un handler del mock fetch.
// OJO: model-catalog.ts:cacheFilePath() resuelve a ${ORCHESTOS_HOME}/.orchestos/cache/models.json
// (con `.orchestos/` interpuesto), no a ${ORCHESTOS_HOME}/cache/models.json.
function seedCatalog(): string {
  const home = mkdtempSync(join(tmpdir(), 'orchestos-test-cat-'))
  mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
  writeFileSync(
    join(home, '.orchestos', 'cache', 'models.json'),
    JSON.stringify({
      schemaVersion: 2,
      fetchedAt: Date.now(),
      models: {
        'anthropic/claude-haiku-4-5': {
          contextLength: 200000,
          priceIn: 0.8,
          priceOut: 4,
          supportsReasoning: false,
          maxOutputTokens: 8192,
        },
      },
    }),
  )
  return home
}

const _testOrchHome = seedCatalog()
const _prevOrchHome = process.env.ORCHESTOS_HOME
tempDirs.push(_testOrchHome)
const originalFetch = globalThis.fetch
const originalKey = process.env.OPENROUTER_API_KEY

beforeAll(async () => {
  process.env.ORCHESTOS_HOME = _testOrchHome
  // Limpia el catálogo en memoria de tests anteriores en el mismo proceso.
  _resetCatalog()
  const { runMigrations } = await import('../db/migrate.ts')
  runMigrations()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = originalKey
})

// docs/done/ideas-2026-07.md #20 (2026-07-05): cada test de este archivo llama runTask() de
// verdad, que persiste en ~/.orchestos/db.sqlite (la misma DB del dashboard).
//
// Restaurar ORCHESTOS_HOME acá es igual de crítico: sin esto, cualquier archivo
// de test que corra DESPUÉS de este en el mismo proceso de `bun test` y sea el
// PRIMERO en importar `db.ts` (el singleton se resuelve una sola vez, en su
// primer import) queda apuntando a este `_testOrchHome` — un directorio que
// nunca corrió `runMigrations()` fuera de este `beforeAll` — con fallos tipo
// "no such table: instincts". Hallazgo real de CI (2026-08-14), ver LEDGER.md.
afterAll(() => {
  db.run("DELETE FROM runs WHERE task_id = 'g4-persist-test'")
  if (_prevOrchHome === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = _prevOrchHome
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-g4-persist-'))
  tempDirs.push(dir)
  return dir
}

function openRouterResponse(content: string, promptTokens = 5, completionTokens = 3) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
      model: 'mock/model',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function toolCallResponse(calls: Array<{ name: string; args: unknown }>) {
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
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      model: 'mock/model',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function installMockFetch(handlers: Array<() => Response>) {
  let i = 0
  globalThis.fetch = (async () => {
    const handler = handlers[i++]
    if (!handler) throw new Error(`mock fetch: no handler for call #${i}`)
    return handler()
  }) as unknown as typeof fetch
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
    id: 'g4-persist-test',
    description: 'G.4 cost_breakdown_json persistence test',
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
  engine: 'single-shot' | 'agentic' = 'single-shot',
) {
  const { runTask } = await import('../run/harness.ts')
  const { RunLogger } = await import('../run/logger.ts')
  const log = new RunLogger(dir, task.id)
  // Para agentic, necesitamos un modelo que soporte tool-calling (anthropic/claude-haiku-4-5
  // sí, deepseek/deepseek-v4-flash no — engine-selection.test.ts ya verificó el fallback).
  return runTask({
    projectRoot: dir,
    contextText: '',
    task: { ...task, engine },
    logger: log,
    sandboxMode: 'cwd',
    modelOverride: 'anthropic/claude-haiku-4-5',
    orcheConfig: {
      ...DEFAULT_CONFIG,
      roles: {
        executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
        reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
      },
    },
  })
}

async function rowBreakdownFor(runId: string): Promise<
  Array<{
    label: string
    model: string
    inputTokens: number
    outputTokens: number
    costUsd: number
    source?: 'reported' | 'estimated' | 'unknown'
  }>
> {
  const { getRun } = await import('../db/runs.ts')
  const row = getRun(runId)
  expect(row).not.toBeNull()
  expect(row!.cost_breakdown_json).not.toBeNull()
  return JSON.parse(row!.cost_breakdown_json!)
}

describe('G.4 — cost_breakdown_json persistido en cada insertRun (gap de G.3)', () => {
  it('single-shot success: fila persistida tiene cost_breakdown_json con label "single-shot" y tokens reales', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 7, 4),
      () => openRouterResponse(qaJson('pass', 'ok'), 3, 2),
    ])

    const dir = tmpDir()
    try {
      const result = await callRunTask(
        baseTask({ acceptance_criteria: [QA_CRITERION] }),
        dir,
        'single-shot',
      )
      expect(result.status).toBe('done')
      const breakdown = await rowBreakdownFor(result.runId)
      expect(breakdown).toHaveLength(2)
      expect(breakdown[0]!.label).toBe('single-shot')
      // El modelo lo resuelve el router (con modelOverride='anthropic/claude-haiku-4-5'
      // en callRunTask), no el del response body. La costByIteration registra el modelo
      // que single-shot.ts vio en ctx.model, que es el override.
      expect(breakdown[0]!.model).toBe('anthropic/claude-haiku-4-5')
      expect(breakdown[0]!.inputTokens).toBe(7)
      expect(breakdown[0]!.outputTokens).toBe(4)
      expect(breakdown[0]!.costUsd).toBeGreaterThan(0)
      expect(breakdown[1]).toEqual({
        label: 'reviewer',
        model: 'mock/model',
        inputTokens: 3,
        outputTokens: 2,
        costUsd: 0,
        source: 'unknown',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('agentic success: persists cost breakdown and accepts outputs beyond the declared contract', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    // 2 rondas de tool-calling antes del summary final + QA = 3 fetches totales
    installMockFetch([
      () =>
        toolCallResponse([
          { name: 'write_file', args: { path: 'out.txt', content: 'agentic hi' } },
          { name: 'write_file', args: { path: 'extra.txt', content: 'needed extra output' } },
        ]),
      () => openRouterResponse('Done — wrote out.txt', 5, 3),
      () => openRouterResponse(qaJson('pass', 'ok'), 2, 1),
    ])

    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask(), dir, 'agentic')
      expect(result.status).toBe('done')
      expect(result.filesWritten).toContain('extra.txt')
      expect(readFileSync(join(dir, 'extra.txt'), 'utf8')).toBe('needed extra output')
      const breakdown = await rowBreakdownFor(result.runId)
      expect(breakdown).toHaveLength(1)
      // G.3 limitation honesta: runToolLoop agrega tokens en un total único, no
      // expone desglose por ronda — la etiqueta dice "agentic (N rounds)" con N
      // total del loop, no N entradas individuales.
      expect(breakdown[0]!.label).toMatch(/^agentic \(\d+ rounds?\)$/)
      expect(breakdown[0]!.label).toBe('agentic (2 rounds)')
      expect(breakdown[0]!.model).toBe('anthropic/claude-haiku-4-5')
      expect(breakdown[0]!.inputTokens).toBeGreaterThan(0)
      expect(breakdown[0]!.outputTokens).toBeGreaterThan(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('parse error (single-shot): cost_breakdown_json queda null — el engine tiró ExecutorParseError, no hay outcome', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('this has no file blocks', 2, 1)])

    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask(), dir, 'single-shot')
      expect(result.status).toBe('failed')
      const { getRun } = await import('../db/runs.ts')
      const row = getRun(result.runId)!
      expect(row.status).toBe('failed')
      expect(row.cost_breakdown_json).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('contract violation (single-shot): cost_breakdown_json se persiste con label "single-shot"', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:orchestos.config.yaml>>>\nx\n<<<ENDFILE>>>', 5, 3),
    ])

    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask({ output: ['out.txt'] }), dir, 'single-shot')
      expect(result.status).toBe('failed')
      const breakdown = await rowBreakdownFor(result.runId)
      expect(breakdown[0]!.label).toBe('single-shot')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('QA fail (single-shot): cost_breakdown_json se persiste con label "single-shot"', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 5, 3),
      () => openRouterResponse(qaJson('fail', 'no good'), 3, 2),
    ])

    const dir = tmpDir()
    try {
      const result = await callRunTask(
        baseTask({ acceptance_criteria: [QA_CRITERION] }),
        dir,
        'single-shot',
      )
      expect(['failed', 'retry']).toContain(result.status)
      const breakdown = await rowBreakdownFor(result.runId)
      expect(breakdown[0]!.label).toBe('single-shot')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

it('a task engine without action approval runs full without creating an approval run', async () => {
  process.env.OPENROUTER_API_KEY = ['test', 'key'].join('-')
  const { activeApprovalRun } = await import('../run/approvals.ts')
  const { singleShotEngine } = await import('../run/executors/single-shot.ts')
  const engineCall = spyOn(singleShotEngine, 'run')
  let checked = false
  installMockFetch([
    () => {
      checked = true
      expect(activeApprovalRun('g4-persist-test', null)).toBeNull()
      expect(
        db
          .query('SELECT COUNT(*) AS n FROM approval_runs WHERE task_id = ?')
          .get('g4-persist-test'),
      ).toEqual({ n: 0 })
      return openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>')
    },
  ])
  const dir = tmpDir()
  try {
    const result = await callRunTask(baseTask({ approvalMode: 'supervised' }), dir)
    expect(checked).toBe(true)
    expect(result.status).toBe('done')
    expect(engineCall.mock.calls[0]?.[0].task.approvalMode).toBe('full')
    expect(engineCall.mock.calls[0]?.[1].approvals).toBeUndefined()
  } finally {
    engineCall.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('RUN.2 logs a failed step insert and completes the run with later steps intact', async () => {
  process.env.OPENROUTER_API_KEY = ['test', 'key'].join('-')
  const { singleShotEngine } = await import('../run/executors/single-shot.ts')
  const { getRunSteps, clearRunSteps } = await import('../db/run-steps.ts')
  const originalRun = db.run.bind(db)
  const persistence = spyOn(db, 'run').mockImplementation((sql, ...args) => {
    if (sql.includes('INSERT INTO run_steps') && args[0]?.includes('notice'))
      throw new Error('injected step persistence failure')
    return originalRun(sql, ...args)
  })
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  const engineCall = spyOn(singleShotEngine, 'run').mockImplementation(async (_ctx, opts) => {
    opts.onStep?.({ type: 'notice', label: 'Retrying' })
    opts.onStep?.({ type: 'text', label: 'Recovered' })
    return {
      files: [{ path: 'out.txt', content: 'hello' }],
      inputTokens: 0,
      outputTokens: 0,
      usd: 0,
      iterations: 1,
      costByIteration: [],
      log: [],
    }
  })
  const dir = tmpDir()
  try {
    const result = await callRunTask(baseTask(), dir)
    expect(result.status).toBe('done')
    expect(getRunSteps('g4-persist-test').filter((step) => step.type !== 'phase')).toMatchObject([
      { type: 'text', label: 'Recovered' },
    ])
    expect(errors).toHaveBeenCalledWith('Failed to persist run step', {
      task_id: 'g4-persist-test',
      type: 'notice',
      error: expect.objectContaining({ message: 'injected step persistence failure' }),
    })
  } finally {
    persistence.mockRestore()
    errors.mockRestore()
    engineCall.mockRestore()
    clearRunSteps('g4-persist-test')
    rmSync(dir, { recursive: true, force: true })
  }
})

it('USO.70.2 missing toolchain reaches execution and QA as missing, never pass', async () => {
  process.env.OPENROUTER_API_KEY = ['test', 'key'].join('-')
  const roadmap = await import('../roadmaps/context.ts')
  const load = roadmap.loadRoadmapContext
  const probe = spyOn(roadmap, 'loadRoadmapContext').mockImplementation((root, output) =>
    load(root, output, { probe: () => null }),
  )
  const dir = tmpDir()
  let qaPrompt = ''
  let calls = 0
  writeFileSync(join(dir, 'out.rs'), 'fn main() {}')
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    if (++calls === 1) {
      expect(body.messages[0].content).toContain('cargo no disponible')
      return openRouterResponse('<<<FILE:out.rs>>>\nhello\n<<<ENDFILE>>>')
    }
    qaPrompt = body.messages.find((message: { role: string }) => message.role === 'user').content
    return openRouterResponse(
      JSON.stringify({
        verdict: 'pass',
        reason: 'content verified; toolchain missing',
        criteria: [
          { text: QA_CRITERION, pass: true, evidence: { file: 'out.rs', excerpt: 'hello' } },
        ],
      }),
    )
  }) as typeof fetch
  try {
    const result = await callRunTask(
      baseTask({
        output: ['out.rs'],
        checks: [{ cmd: 'true' }],
        acceptance_criteria: [QA_CRITERION],
      }),
      dir,
    )
    expect(result.status, JSON.stringify(result)).toBe('done')
    expect(calls).toBe(2)
    expect(qaPrompt).toContain('Roadmap checks missing (not pass):')
    expect(qaPrompt).toContain('toolchain Rust')
  } finally {
    probe.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('USO.70.4 carries unknown Codex cost through a failed recovery', async () => {
  const { recoverAgentTurn } = await import('../run/executors/agent-recovery.ts')
  const { codexEngine } = await import('../run/executors/codex.ts')
  const { getRun } = await import('../db/runs.ts')
  const { runTask } = await import('../run/harness.ts')
  const { RunLogger } = await import('../run/logger.ts')
  const model = 'openai/gpt-6-luna'
  const task = baseTask({ engine: 'codex', executor_model: model })
  const dir = tmpDir()
  let attempts = 0
  const engineCall = spyOn(codexEngine, 'run').mockImplementation(async () => {
    await recoverAgentTurn({
      initial: { prompt: task.description },
      freshPrompt: () => task.description,
      attempt: async () => {
        if (++attempts === 2) return { kind: 'failed', error: new Error('recovery failed') }
        return {
          kind: 'idle',
          sessionId: 'usage-recovery-fixture',
          usage: {
            inputTokens: 7,
            outputTokens: 3,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            usd: null,
          },
        }
      },
    })
    throw new Error('expected recovery to throw')
  })
  try {
    const result = await runTask({
      projectRoot: dir,
      contextText: '',
      task,
      logger: new RunLogger(dir, task.id),
      sandboxMode: 'cwd',
      orcheConfig: { ...DEFAULT_CONFIG, roles: { executor: { agent: 'codex', model } } },
    })
    expect(attempts).toBe(2)
    expect(result.status).toBe('failed')
    expect(await rowBreakdownFor(result.runId)).toMatchObject([{ source: 'unknown' }])
    expect(getRun(result.runId)?.usd_unknown).toBe(1)
    expect(result.cost).toEqual({ inputTokens: 7, outputTokens: 3, usd: 0, usdUnknown: true })
  } finally {
    engineCall.mockRestore()
  }
})

describe('USO.80 — pasos phase del harness', () => {
  async function phases(taskId: string) {
    const { getRunSteps } = await import('../db/run-steps.ts')
    return getRunSteps(taskId)
      .filter((step) => step.type === 'phase')
      .map((step) => JSON.parse(step.detail ?? '{}') as Record<string, unknown>)
  }

  it('emite executor, checks y reviewer en orden con agente y modelo', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([
      () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 5, 3),
      () => openRouterResponse(qaJson('pass', 'ok'), 3, 2),
    ])
    const dir = tmpDir()
    try {
      const result = await callRunTask(
        baseTask({
          acceptance_criteria: [QA_CRITERION],
          checks: [{ cmd: 'true', expect_exit: 0 }],
        } as Partial<Task>),
        dir,
      )
      expect(result.status).toBe('done')
      expect(await phases('g4-persist-test')).toEqual([
        { phase: 'executor', agent: 'api', model: 'anthropic/claude-haiku-4-5' },
        { phase: 'checks', agent: 'api', model: 'anthropic/claude-haiku-4-5' },
        { phase: 'reviewer', agent: 'api', model: 'mock/reviewer' },
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('un revisor omitido emite reviewer con skipped', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 5, 3)])
    const dir = tmpDir()
    try {
      const result = await callRunTask(baseTask(), dir)
      expect(result.status).toBe('done')
      const seen = await phases('g4-persist-test')
      expect(seen.at(-1)).toMatchObject({ phase: 'reviewer', skipped: true })
      expect(seen[0]).toMatchObject({ phase: 'executor' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('judgment sin rol executor_judgment no marca nivel: lo corre y lo colorea Executor', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    installMockFetch([() => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 5, 3)])
    const dir = tmpDir()
    try {
      await callRunTask(baseTask({ executor_level: 'judgment' } as Partial<Task>), dir)
      const executor = (await phases('g4-persist-test')).find((p) => p.phase === 'executor')
      expect(executor).toBeDefined()
      expect(executor?.level).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cada intento de un reintento vuelve a emitir executor', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
    const dir = tmpDir()
    const executors: number[] = []
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        installMockFetch([
          () => openRouterResponse('<<<FILE:out.txt>>>\nhello\n<<<ENDFILE>>>', 5, 3),
          () => openRouterResponse(qaJson('fail', 'no good'), 3, 2),
        ])
        await callRunTask(baseTask({ acceptance_criteria: [QA_CRITERION] }), dir)
        const seen = await phases('g4-persist-test')
        executors.push(seen.filter((p) => p.phase === 'executor').length)
      }
      expect(executors).toEqual([1, 1])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
