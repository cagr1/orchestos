import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'
import { runGraph } from '../run/graph-runner.ts'
import { tasksPath as taskFilePath } from '../tasks/loader.ts'

// ── Stub runTask/diagnoseTask/loadTasks/updateTaskStatus via runGraph's injection seam
// (GraphRunOpts.*Fn), NOT mock.module() — Bun's mock.module() replaces a module for the
// rest of the `bun test` process (every file that imports run/harness.ts,
// agents/diagnose.ts or tasks/loader.ts after this one runs would get the mock too —
// confirmed: diagnose.test.ts and graph-summary.test.ts both mock tasks/loader.ts and
// broke this file's real-file-based task state when run together in the shared suite).
// loadTasksFn/updateTaskStatusFn below are a small local reimplementation against the
// real tasks.yaml on disk — deliberately NOT importing '../tasks/loader.ts' at all, so
// this file can never be corrupted by another file's mock of that module.
const runTaskMock = mock()
const diagnoseTaskMock = mock()

function fakeLoadTasks(root: string): { version: 1; project: string; tasks: any[] } {
  return yamlParse(readFileSync(taskFilePath(root), 'utf-8'))
}

function fakeUpdateTaskStatus(root: string, taskId: string, patch: Record<string, unknown>): void {
  const file = fakeLoadTasks(root)
  const task = file.tasks.find((t: any) => t.id === taskId)
  if (!task) throw new Error(`Task "${taskId}" not found in tasks.yaml`)
  Object.assign(task, patch)
  writeFileSync(taskFilePath(root), yamlStringify(file, { lineWidth: 120 }), 'utf-8')
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeTask(id: string, deps: string[] = []): Record<string, unknown> {
  return {
    id,
    description: `Task ${id}`,
    executor: 'openrouter',
    input: [],
    output: [`${id}.txt`],
    depends_on: deps,
    status: 'pending',
    retry_count: 0,
  }
}

function writeTasks(root: string, tasks: Record<string, unknown>[]): void {
  writeFileSync(
    taskFilePath(root),
    yamlStringify({ version: 1, project: 'test-project', tasks }, { lineWidth: 120 }),
    'utf-8',
  )
}

function doneResult(taskId: string): ReturnType<typeof runTaskMock> {
  return {
    status: 'done' as const,
    runId: `run-${taskId}`,
    qaVerdict: 'pass' as const,
    qaReason: undefined,
    retryReason: undefined,
    filesWritten: [`${taskId}.txt`],
    filesBlocked: [],
    cost: { inputTokens: 10, outputTokens: 5, usd: 0.05 },
    elapsedMs: 10,
    contextWarnings: [],
  }
}

function highCostResult(taskId: string): ReturnType<typeof runTaskMock> {
  return {
    status: 'done' as const,
    runId: `run-${taskId}`,
    qaVerdict: 'pass' as const,
    qaReason: undefined,
    retryReason: undefined,
    filesWritten: [`${taskId}.txt`],
    filesBlocked: [],
    cost: { inputTokens: 20, outputTokens: 10, usd: 0.1 },
    elapsedMs: 10,
    contextWarnings: [],
  }
}

function failedResult(taskId: string): ReturnType<typeof runTaskMock> {
  return {
    status: 'failed' as const,
    runId: `run-${taskId}`,
    qaVerdict: 'fail' as const,
    qaReason: 'mock failure',
    retryReason: 'mock failure in harness',
    filesWritten: [],
    filesBlocked: [],
    cost: { inputTokens: 5, outputTokens: 2, usd: 0.01 },
    elapsedMs: 5,
    contextWarnings: [],
  }
}

function retryResult(taskId: string): ReturnType<typeof runTaskMock> {
  return {
    status: 'retry' as const,
    runId: `run-${taskId}`,
    qaVerdict: 'fail' as const,
    qaReason: 'mock retry',
    retryReason: 'retry once',
    filesWritten: [],
    filesBlocked: [],
    cost: { inputTokens: 7, outputTokens: 3, usd: 0.02 },
    elapsedMs: 5,
    contextWarnings: [],
  }
}

function pendingResult(taskId: string): ReturnType<typeof runTaskMock> {
  return {
    status: 'pending' as const,
    runId: `run-${taskId}`,
    qaVerdict: undefined,
    qaReason: undefined,
    retryReason: 'context insufficient',
    filesWritten: [],
    filesBlocked: [],
    cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
    elapsedMs: 0,
    contextWarnings: ['context_warning'],
  }
}

function makeOpts(root: string, overrides: Record<string, unknown> = {}) {
  return {
    projectRoot: root,
    contextText: 'test context for graph runner unit tests',
    sandboxMode: 'cwd' as const,
    runTaskFn: runTaskMock as any,
    diagnoseFn: diagnoseTaskMock as any,
    loadTasksFn: fakeLoadTasks as any,
    updateTaskStatusFn: fakeUpdateTaskStatus as any,
    ...overrides,
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('runGraph (D1)', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'graph-runner-d1-'))
    runTaskMock.mockReset()
    diagnoseTaskMock.mockReset()
  })

  afterEach(() => {
    if (tmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        /* ok */
      }
    }
  })

  it('AUD.21 resolves a branch for explicit worktree sandbox', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    for (const args of [
      ['init'],
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'fixture'],
    ]) {
      expect(Bun.spawnSync(['git', ...args], { cwd: tmpDir }).exitCode).toBe(0)
    }
    runTaskMock.mockImplementation(async () => doneResult('a'))
    await runGraph(makeOpts(tmpDir, { sandboxMode: 'worktree' }))
    expect(runTaskMock).toHaveBeenCalledTimes(1)
    expect(runTaskMock.mock.calls[0]?.[0].sandboxMode).toBe('worktree')
    expect(runTaskMock.mock.calls[0]?.[0].sandboxBranch).toBeTruthy()
  })

  it('AUD.21 checks accumulated cost before each retry', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async () => ({
      ...retryResult('a'),
      cost: { inputTokens: 7, outputTokens: 3, usd: 1 },
    }))
    const result = await runGraph(makeOpts(tmpDir, { maxCost: 1.5 }))
    expect(runTaskMock).toHaveBeenCalledTimes(2)
    expect(diagnoseTaskMock).not.toHaveBeenCalled()
    expect(result.aggregated_cost).toBe(2)
    expect(result.circuit_break_reason).toBe('cost limit reached ($1.5000)')
    expect(result.tasks[0]?.outcome).toBe('skipped_circuit_breaker')
    expect(fakeLoadTasks(tmpDir).tasks[0].status).toBe('pending')
  })

  it('warns after an unknown attempt and continues until measured spend reaches the cap', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b'), makeTask('c')])
    runTaskMock
      .mockResolvedValueOnce({
        ...retryResult('a'),
        cost: { inputTokens: 7, outputTokens: 3, usd: 0, usdUnknown: true },
      })
      .mockResolvedValueOnce(doneResult('a'))
      .mockResolvedValueOnce(highCostResult('b'))
    const warn = spyOn(console, 'error')
    try {
      const result = await runGraph(makeOpts(tmpDir, { maxCost: 0.14 }))

      expect(runTaskMock).toHaveBeenCalledTimes(3)
      expect(result.tasks[0]).toMatchObject({ id: 'a', outcome: 'completed', usd_unknown: true })
      expect(result.tasks[2]?.outcome).toBe('skipped_circuit_breaker')
      expect(result.aggregated_cost).toBeCloseTo(0.15)
      expect(result.aggregated_cost_unknown).toBe(true)
      expect(
        warn.mock.calls.filter(([message]) => String(message).includes('costo desconocido')),
      ).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('AUD.21 checks wall-clock before the next ready task', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b')])
    let now = Date.now()
    const clock = spyOn(Date, 'now').mockImplementation(() => now)
    try {
      runTaskMock.mockImplementation(async () => {
        now += 60_001
        return doneResult('a')
      })
      const result = await runGraph(makeOpts(tmpDir, { maxMinutes: 1 }))
      expect(runTaskMock).toHaveBeenCalledTimes(1)
      expect(result.circuit_break_reason).toBe('wall-clock limit reached (1 min)')
      expect(fakeLoadTasks(tmpDir).tasks[1].status).toBe('pending')
      expect(result.tasks.find((t) => t.id === 'b')?.outcome).toBe('skipped_circuit_breaker')
    } finally {
      clock.mockRestore()
    }
  })

  it('AUD.21 preserves blocked without retries or diagnosis', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async () => ({ ...pendingResult('a'), status: 'blocked' }))
    const result = await runGraph(makeOpts(tmpDir))
    expect(runTaskMock).toHaveBeenCalledTimes(1)
    expect(diagnoseTaskMock).not.toHaveBeenCalled()
    expect(result.tasks[0]).toMatchObject({ outcome: 'blocked', error: 'context insufficient' })
    expect(fakeLoadTasks(tmpDir).tasks[0]).toMatchObject({ status: 'blocked', retry_count: 0 })
  })

  // ── Happy path ─────────────────────────────────────────────────────────────

  it('happy path: linear chain A→B→C completes all tasks', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a']), makeTask('c', ['b'])])
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks).toHaveLength(3)
    expect(result.tasks.every((t) => t.outcome === 'completed')).toBe(true)
    expect(result.autonomy_metric).toBe(1)
    expect(result.circuit_break_reason).toBeUndefined()
    expect(result.aggregated_cost).toBeCloseTo(0.15, 5)
  })

  it('persists the real skipped verdict for a completed task', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async () => ({ ...doneResult('a'), qaVerdict: 'skipped' }))
    const result = await runGraph(makeOpts(tmpDir))
    expect(result.tasks[0]?.outcome).toBe('completed')
    expect(fakeLoadTasks(tmpDir).tasks[0]).toMatchObject({
      status: 'done',
      qa_verdict: 'skipped',
      run_id: 'run-a',
    })
  })

  it('happy path: parallel tasks (no deps) all complete', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b'), makeTask('c')])
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks).toHaveLength(3)
    expect(result.tasks.every((t) => t.outcome === 'completed')).toBe(true)
    expect(result.autonomy_metric).toBe(1)
  })

  it('happy path: single task completes', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks).toHaveLength(1)
    expect(result.tasks[0]!.outcome).toBe('completed')
    expect(result.autonomy_metric).toBe(1)
  })

  // ── Branch isolation ──────────────────────────────────────────────────────

  it('branch isolation: A pauses → B stays pending, C→D complete independently', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a']), makeTask('c'), makeTask('d', ['c'])])

    diagnoseTaskMock.mockResolvedValue({
      taskId: 'a',
      pattern: 'unknown',
      confidence: 'low',
      suggestion: 'review the task manually',
      details: '',
      usdCost: 0.005,
    })

    let aCalls = 0
    runTaskMock.mockImplementation(async (opts: any) => {
      if (opts.task.id === 'a') {
        aCalls++
        return failedResult('a') // A always fails → permanent after MAX_RETRIES attempts
      }
      return doneResult(opts.task.id) // C, D succeed
    })

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks.find((t) => t.id === 'a')!.outcome).toBe('paused')
    expect(result.tasks.find((t) => t.id === 'b')!.outcome).toBe('pending')
    expect(fakeLoadTasks(tmpDir).tasks.find((task) => task.id === 'b').status).toBe('pending')
    expect(result.tasks.find((t) => t.id === 'c')!.outcome).toBe('completed')
    expect(result.tasks.find((t) => t.id === 'd')!.outcome).toBe('completed')
    // 2/4 autonomous (C, D)
    expect(result.autonomy_metric).toBeCloseTo(0.5, 2)
    expect(result.circuit_break_reason).toBeUndefined()
  })

  it('branch isolation: first task fails in a 3-task linear chain', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a']), makeTask('c', ['b'])])

    diagnoseTaskMock.mockResolvedValue({
      taskId: 'a',
      pattern: 'unknown',
      confidence: 'low',
      suggestion: '',
      details: '',
      usdCost: 0.005,
    })

    runTaskMock.mockImplementation(async (opts: any) => {
      if (opts.task.id === 'a') return failedResult('a')
      return doneResult(opts.task.id)
    })

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks.find((t) => t.id === 'a')!.outcome).toBe('paused')
    expect(result.tasks.find((t) => t.id === 'b')!.outcome).toBe('pending')
    expect(result.tasks.find((t) => t.id === 'c')!.outcome).toBe('pending')
    expect(result.autonomy_metric).toBe(0)
  })

  // ── Circuit breaker ───────────────────────────────────────────────────────

  it('circuit breaker: cost limit stops graph', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b'), makeTask('c')])
    runTaskMock.mockImplementation(async (opts: any) => highCostResult(opts.task.id))

    // Each task costs 0.10. A + B = 0.20 ≥ 0.15 → break after B.
    const result = await runGraph(makeOpts(tmpDir, { maxCost: 0.15 }))

    const a = result.tasks.find((t) => t.id === 'a')!
    const b = result.tasks.find((t) => t.id === 'b')!
    const c = result.tasks.find((t) => t.id === 'c')!
    expect(a.outcome).toBe('completed')
    expect(b.outcome).toBe('completed')
    expect(c.outcome).toBe('skipped_circuit_breaker')
    expect(result.circuit_break_reason).toContain('cost limit')
  })

  it('circuit breaker: maxCost=0 stops immediately (no tasks run)', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a'])])
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir, { maxCost: 0 }))

    expect(result.tasks.every((t) => t.outcome === 'skipped_circuit_breaker')).toBe(true)
    expect(result.circuit_break_reason).toContain('cost limit')
    expect(result.aggregated_cost).toBe(0)
  })

  it('circuit breaker: maxMinutes=0 stops immediately (no tasks run)', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir, { maxMinutes: 0 }))

    expect(result.tasks[0]?.outcome).toBe('skipped_circuit_breaker')
    expect(result.circuit_break_reason).toContain('wall-clock limit')
    expect(result.aggregated_cost).toBe(0)
  })

  it('circuit breaker: wide wall-clock limit does not stop a fast graph early', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a'])])
    let calls = 0
    runTaskMock.mockImplementation(async (opts: any) => {
      calls++
      await new Promise((resolve) => setTimeout(resolve, 5))
      return doneResult(opts.task.id)
    })

    const result = await runGraph(makeOpts(tmpDir, { maxMinutes: 0.1 }))

    expect(calls).toBe(2)
    expect(result.tasks.find((t) => t.id === 'a')?.outcome).toBe('completed')
    expect(result.tasks.find((t) => t.id === 'b')?.outcome).toBe('completed')
    expect(result.circuit_break_reason).toBeUndefined()
  })

  it('stops at the maximum graph iterations and reports remaining tasks as skipped', async () => {
    const state = Array.from({ length: 202 }, (_, i) =>
      makeTask(`chain-${i}`, i === 0 ? [] : [`chain-${i - 1}`]),
    )
    const loadTasks = () => ({ version: 1 as const, project: 'test-project', tasks: state })
    const updateTaskStatus = (_root: string, taskId: string, patch: Record<string, unknown>) => {
      const task = state.find((t) => t.id === taskId)!
      Object.assign(task, patch)
    }
    runTaskMock.mockImplementation(async (opts: any) => doneResult(opts.task.id))

    const result = await runGraph(
      makeOpts(tmpDir, { loadTasksFn: loadTasks, updateTaskStatusFn: updateTaskStatus }),
    )

    expect(result.tasks.filter((t) => t.outcome === 'completed')).toHaveLength(200)
    expect(result.tasks.filter((t) => t.outcome === 'skipped_circuit_breaker')).toHaveLength(2)
    // CI.33: medido 2026-10-22, ~4.95 s de 4.97 s son `new RunLogger` por intento (200 ×
    // `git rev-parse` de excludeRuntimeArtifacts, ~25 ms c/u); loadTasks, update, runTask y
    // console.error suman <20 ms. Costo legítimo y por tarea, no por iteración: se sube el límite.
  }, 20_000)

  it('stops a graph with an unmet dependency and reports the stuck task', async () => {
    writeTasks(tmpDir, [makeTask('blocked', ['missing'])])

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks[0]).toMatchObject({ id: 'blocked', outcome: 'skipped_circuit_breaker' })
    expect(result.circuit_break_reason).toContain('no executable tasks')
    expect(result.circuit_break_reason).toContain('blocked (waiting on: missing)')
  })

  it('converts a context-pending task into a blocked outcome without retrying', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    runTaskMock.mockImplementation(async (opts: any) => pendingResult(opts.task.id))

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks[0]).toMatchObject({
      id: 'a',
      outcome: 'blocked',
      error: 'context insufficient',
    })
    expect(fakeLoadTasks(tmpDir).tasks[0]?.status).toBe('blocked')
  })

  it('retries a task and accumulates retry tokens and cost before completion', async () => {
    writeTasks(tmpDir, [makeTask('a')])
    let calls = 0
    const updates: Array<{ status?: string; retry_count?: number }> = []
    runTaskMock.mockImplementation(async (opts: any) => {
      calls++
      return calls === 1 ? retryResult(opts.task.id) : doneResult(opts.task.id)
    })
    const updateTaskStatus = (root: string, taskId: string, patch: Record<string, unknown>) => {
      updates.push(patch as { status?: string; retry_count?: number })
      fakeUpdateTaskStatus(root, taskId, patch)
    }

    const result = await runGraph(makeOpts(tmpDir, { updateTaskStatusFn: updateTaskStatus }))

    expect(calls).toBe(2)
    expect(result.tasks[0]?.outcome).toBe('completed')
    expect(result.tasks[0]?.usd_cost).toBeCloseTo(0.07, 5)
    expect(result.tasks[0]?.tokens).toEqual({ input: 17, output: 8 })
    expect(result.aggregated_tokens).toEqual({ input: 17, output: 8 })
    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'running' }),
        expect.objectContaining({ status: 'pending', retry_count: 1 }),
        expect.objectContaining({ status: 'done' }),
      ]),
    )
  })

  it('reports a task that disappears before execution instead of crashing the graph', async () => {
    writeTasks(tmpDir, [makeTask('vanishing')])
    let loads = 0
    const loadTasks = (root: string) => {
      loads++
      return loads === 1
        ? fakeLoadTasks(root)
        : { version: 1 as const, project: 'test-project', tasks: [] }
    }

    const result = await runGraph(makeOpts(tmpDir, { loadTasksFn: loadTasks }))

    expect(result.tasks[0]).toMatchObject({
      id: 'vanishing',
      outcome: 'failed_permanent',
      error: 'task no longer exists in tasks.yaml',
    })
  })

  it('treats a task marked done externally before execution as completed without running it', async () => {
    writeTasks(tmpDir, [makeTask('already-done')])
    let loads = 0
    const loadTasks = (root: string) => {
      loads++
      if (loads === 1) return fakeLoadTasks(root)
      const file = fakeLoadTasks(root)
      file.tasks[0]!.status = 'done'
      return file
    }

    runTaskMock.mockImplementation(async () => {
      throw new Error('must not run')
    })
    const result = await runGraph(makeOpts(tmpDir, { loadTasksFn: loadTasks }))

    expect(result.tasks[0]).toMatchObject({ id: 'already-done', outcome: 'completed' })
  })

  it('allows only one rate-limit requeue before pausing', async () => {
    writeTasks(tmpDir, [makeTask('rate-limited')])
    runTaskMock.mockImplementation(async (opts: any) => failedResult(opts.task.id))
    diagnoseTaskMock.mockResolvedValue({
      taskId: 'rate-limited',
      pattern: 'rate_limit',
      confidence: 'high',
      suggestion: 'wait and retry',
      details: '',
      usdCost: 0.005,
    })

    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((fn: any, _ms: number, ...args: any[]) =>
      realSetTimeout(fn, 1, ...args)) as typeof globalThis.setTimeout
    try {
      const result = await runGraph(makeOpts(tmpDir))
      expect(result.tasks[0]?.outcome).toBe('paused')
      expect(result.tasks[0]?.error).toBe('mock failure in harness')
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
  })

  it('falls back to an unknown diagnosis when the diagnosis provider throws', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a'])])
    runTaskMock.mockImplementation(async (opts: any) => failedResult(opts.task.id))
    diagnoseTaskMock.mockRejectedValue(new Error('diagnosis unavailable'))

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks.find((t) => t.id === 'a')?.outcome).toBe('paused')
    expect(result.tasks.find((t) => t.id === 'b')?.outcome).toBe('pending')
  })

  // ── Diagnose-guided retry ─────────────────────────────────────────────────

  it('diagnose rate_limit → task is requeued and completes as rate_limited_then_completed', async () => {
    writeTasks(tmpDir, [makeTask('a')])

    let aCalls = 0
    runTaskMock.mockImplementation(async (opts: any) => {
      if (opts.task.id === 'a') {
        aCalls++
        // First 3 calls: fail (needs MAX_RETRIES=3 attempts to hit permanent)
        if (aCalls <= 3) return failedResult('a')
        // 4th call (after rate_limit requeue): succeed
        return doneResult('a')
      }
      return doneResult(opts.task.id)
    })

    diagnoseTaskMock.mockResolvedValue({
      taskId: 'a',
      pattern: 'rate_limit',
      confidence: 'high',
      suggestion: 'wait 10s and retry',
      details: 'provider rate limited',
      usdCost: 0.005,
    })

    // Speed up the graph-runner's internal sleep (RATE_LIMIT_REQUEUE_DELAY_MS = 10s → 1ms)
    const realSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((fn: any, _ms: number, ...args: any[]) =>
      realSetTimeout(fn, 1, ...args)) as typeof globalThis.setTimeout
    try {
      const result = await runGraph(makeOpts(tmpDir))

      const a = result.tasks.find((t) => t.id === 'a')!
      expect(a.outcome).toBe('rate_limited_then_completed')
      // Cost should include failed attempts + diagnose + successful attempt
      expect(a.usd_cost).toBeGreaterThan(0)
      expect(result.autonomy_metric).toBe(1)
      expect(result.circuit_break_reason).toBeUndefined()
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
  })

  it('diagnose non-rate_limit (unknown) → task stays paused, no requeue', async () => {
    writeTasks(tmpDir, [makeTask('a'), makeTask('b', ['a'])])

    diagnoseTaskMock.mockResolvedValue({
      taskId: 'a',
      pattern: 'unknown',
      confidence: 'low',
      suggestion: 'investigate manually',
      details: 'could not determine failure pattern',
      usdCost: 0.005,
    })

    runTaskMock.mockImplementation(async (opts: any) => {
      if (opts.task.id === 'a') return failedResult('a')
      return doneResult(opts.task.id)
    })

    const result = await runGraph(makeOpts(tmpDir))

    // A failed permanently (no rate_limit requeue)
    expect(result.tasks.find((t) => t.id === 'a')!.outcome).toBe('paused')
    expect(result.tasks.find((t) => t.id === 'b')!.outcome).toBe('pending')
    expect(result.circuit_break_reason).toBeUndefined()
  })

  // ── Edge cases ────────────────────────────────────────────────────────────

  it('paused parent is never retried and descendants remain pending, even at retry_count 2', async () => {
    writeTasks(tmpDir, [
      { ...makeTask('a'), retry_count: 2 },
      makeTask('b', ['a']),
      makeTask('c', ['b']),
    ])
    runTaskMock.mockImplementation(async () => ({
      ...pendingResult('a'),
      status: 'paused',
      retryReason: 'QA no pudo revisar',
      resume: { worktree: '/kept', branch: 'kept' },
    }))
    const result = await runGraph(makeOpts(tmpDir))
    expect(runTaskMock).toHaveBeenCalledTimes(1)
    expect(diagnoseTaskMock).not.toHaveBeenCalled()
    expect(result.tasks.map((task) => task.outcome)).toEqual(['paused', 'pending', 'pending'])
    expect(fakeLoadTasks(tmpDir).tasks[0]).toMatchObject({
      status: 'paused',
      retry_count: 2,
      resume: { worktree: '/kept', branch: 'kept' },
    })
    await runGraph(makeOpts(tmpDir))
    expect(runTaskMock).toHaveBeenCalledTimes(1)
  })

  it('empty tasks list returns empty result with autonomy=1', async () => {
    writeTasks(tmpDir, [])

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks).toHaveLength(0)
    expect(result.autonomy_metric).toBe(1)
    expect(result.circuit_break_reason).toBeUndefined()
  })

  it('all tasks already done → nothing to run', async () => {
    const task = makeTask('a')
    task.status = 'done'
    writeTasks(tmpDir, [task])

    const result = await runGraph(makeOpts(tmpDir))

    expect(result.tasks).toHaveLength(0)
    expect(result.autonomy_metric).toBe(1)
  })
})
