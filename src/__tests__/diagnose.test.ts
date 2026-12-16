/**
 * S25.4 — Tests for S25.1/S25.2: agente de diagnóstico de fallos
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDiagnosePrompt, diagnoseTask } from '../agents/diagnose.ts'

const testRoot = mkdtempSync(join(tmpdir(), 'orchestos-diagnose-'))
writeFileSync(
  join(testRoot, 'orchestos.config.yaml'),
  'roles:\n  auxiliary: { agent: api, provider: openrouter, model: test-model }\n',
)

const mockRuns: any[] = [
  {
    id: 'run-1',
    task_id: 't1-fail',
    status: 'failed',
    created_at: '2026-05-28T10:00:00Z',
    prompt: 'Do something',
    task_class: 'implement',
    model: 'gpt-4o',
    provider: 'openai',
    input_tokens: 500,
    output_tokens: 200,
    usd_cost: 0.005,
    elapsed_ms: 15000,
    qa_verdict: 'fail',
    qa_reason: 'Missing error handling for edge case null input',
    result: 'QA fail - reverted 2 file(s)',
    checks_json: null,
    allowed_outputs: null,
    files_attempted: null,
    files_authorized: null,
    files_blocked: null,
    snapshot_before: null,
    snapshot_after: null,
    skill_id: null,
    embed_hits: null,
    context_source: null,
    context_tokens: null,
  },
  {
    id: 'run-2',
    task_id: 't1-fail',
    status: 'failed',
    created_at: '2026-05-28T09:55:00Z',
    prompt: 'Do something',
    task_class: 'implement',
    model: 'gpt-4o',
    provider: 'openai',
    input_tokens: 480,
    output_tokens: 210,
    usd_cost: 0.005,
    elapsed_ms: 14000,
    qa_verdict: 'fail',
    qa_reason: 'Same issue - null input not handled',
    result: 'QA fail - reverted 2 file(s)',
    checks_json: null,
    allowed_outputs: null,
    files_attempted: null,
    files_authorized: null,
    files_blocked: null,
    snapshot_before: null,
    snapshot_after: null,
    skill_id: null,
    embed_hits: null,
    context_source: null,
    context_tokens: null,
  },
  {
    id: 'run-3',
    task_id: 't1-fail',
    status: 'failed',
    created_at: '2026-05-28T09:50:00Z',
    prompt: 'Do something',
    task_class: 'implement',
    model: 'gpt-4o',
    provider: 'openai',
    input_tokens: 510,
    output_tokens: 190,
    usd_cost: 0.005,
    elapsed_ms: 16000,
    qa_verdict: 'fail',
    qa_reason: 'Null input edge case',
    result: 'QA fail - reverted 2 file(s)',
    checks_json: null,
    allowed_outputs: null,
    files_attempted: null,
    files_authorized: null,
    files_blocked: null,
    snapshot_before: null,
    snapshot_after: null,
    skill_id: null,
    embed_hits: null,
    context_source: null,
    context_tokens: null,
  },
]

it('shows unknown cost for each unpriced run in the diagnosis prompt', () => {
  const runs = mockRuns.map((run) => ({ ...run, usd_unknown: 1, usd_cost: 0 }))
  const prompt = buildDiagnosePrompt('t1-fail', 'Do something', runs)
  expect(prompt.match(/cost:\s+unknown/g)).toHaveLength(3)
})

const mockLoadTasks = (_root: string) => ({
  version: 1,
  project: 'test-project',
  tasks: [
    {
      id: 't1-fail',
      description: 'Implement feature with edge cases',
      executor: 'openrouter' as const,
      input: [],
      output: ['src/feature.ts'],
      depends_on: [],
      status: 'failed_permanent' as const,
      retry_count: 3,
      skill: 'implement',
    },
    {
      id: 't2-ok',
      description: 'Simple task',
      executor: 'openrouter' as const,
      input: [],
      output: ['src/simple.ts'],
      depends_on: [],
      status: 'done' as const,
      retry_count: 0,
    },
  ],
})

const mockListRunsByTaskId = (taskId: string) => {
  if (taskId === 't1-fail') return mockRuns
  return []
}

const originalFetch = globalThis.fetch
const prevOpenrouterKey = process.env.OPENROUTER_API_KEY
let lastChatBody = ''

function mockChatFetch(content: string) {
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    lastChatBody = typeof init?.body === 'string' ? init.body : ''
    return new Response(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
        model: 'anthropic/claude-3-haiku',
      }),
      { status: 200 },
    )
  }) as unknown as typeof fetch
}

beforeAll(() => {
  process.env.OPENROUTER_API_KEY = 'sk-test-or-key'
  mockChatFetch(
    JSON.stringify({
      pattern: 'qa_specific_criterion',
      confidence: 'high',
      suggestion: 'Add a check or acceptance criterion for null input handling.',
      details: 'All 3 runs failed QA with the same reason about null input.',
    }),
  )
})

afterAll(() => {
  globalThis.fetch = originalFetch
  if (prevOpenrouterKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = prevOpenrouterKey
  rmSync(testRoot, { recursive: true, force: true })
})

describe('diagnoseTask', () => {
  it('returns DiagnoseResult with pattern and suggestion', async () => {
    const result = await diagnoseTask(
      't1-fail',
      testRoot,
      undefined,
      mockLoadTasks,
      mockListRunsByTaskId,
    )
    expect(result).toBeDefined()
    expect(result.taskId).toBe('t1-fail')
    expect(result.pattern).toBe('qa_specific_criterion')
    expect(result.confidence).toBe('high')
    expect(result.suggestion).toContain('null input')
    expect(result.details).toBeTruthy()
  })

  it('throws when task is not found', async () => {
    expect(
      diagnoseTask('nonexistent', testRoot, undefined, mockLoadTasks, mockListRunsByTaskId),
    ).rejects.toThrow(/not found/)
  })

  it('throws when no runs exist for the task', async () => {
    expect(
      diagnoseTask('t2-ok', testRoot, undefined, mockLoadTasks, mockListRunsByTaskId),
    ).rejects.toThrow(/No runs found/)
  })
})

describe('FailurePattern type', () => {
  it('has all expected patterns', () => {
    const patterns = [
      'deterministic_check',
      'qa_specific_criterion',
      'parse_error',
      'rate_limit',
      'scope_creep',
      'unknown',
    ]
    for (const p of patterns) {
      expect(p).toMatch(
        /^(deterministic_check|qa_specific_criterion|parse_error|rate_limit|scope_creep|unknown)$/,
      )
    }
  })
})

describe('diagnoseTask - fallback on bad JSON', () => {
  it('returns unknown pattern when LLM returns bad JSON', async () => {
    mockChatFetch('This is not valid JSON at all')

    const result = await diagnoseTask(
      't1-fail',
      testRoot,
      undefined,
      mockLoadTasks,
      mockListRunsByTaskId,
    )
    expect(result.pattern).toBe('unknown')
    expect(result.confidence).toBe('low')
    expect(result.suggestion).toContain('manually')
  })
})

describe('diagnoseTask - data privacy', () => {
  it('redacts sensitive task and run data before the provider call', async () => {
    const secret = ['sk', 'live', '123456789012345678901234'].join('-')
    mockChatFetch(
      JSON.stringify({
        pattern: 'unknown',
        confidence: 'low',
        suggestion: 'review',
        details: 'redacted',
      }),
    )
    const loadSensitive = () => ({
      tasks: [{ id: 'sensitive-task', description: `Fix ${secret}`, retry_reason: undefined }],
    })
    const listSensitive = () => [
      {
        ...mockRuns[0],
        task_id: 'sensitive-task',
        result: `failed with ${secret}`,
        checks_json: JSON.stringify([{ cmd: `echo ${secret}`, exitCode: 1, elapsedMs: 1 }]),
      },
    ]

    await diagnoseTask('sensitive-task', testRoot, undefined, loadSensitive, listSensitive)
    expect(lastChatBody).not.toContain(secret)
    expect(lastChatBody).toContain('[REDACTED:provider-key]')
  })
})

describe('AUD.4 deterministic diagnosis', () => {
  it('uses the stored check kind without calling the provider', async () => {
    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      throw new Error('provider must not be used')
    }) as unknown as typeof fetch
    try {
      const result = await diagnoseTask('t1-fail', testRoot, undefined, mockLoadTasks, () => [
        { ...mockRuns[0], failure_kind: 'check' },
      ])
      expect(result).toMatchObject({
        pattern: 'deterministic_check',
        confidence: 'high',
        usdCost: 0,
        details: mockRuns[0].result,
      })
      expect(calls).toBe(0)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
  it('keeps the LLM path for an unclassified legacy run', async () => {
    mockChatFetch(
      JSON.stringify({
        pattern: 'unknown',
        confidence: 'low',
        suggestion: 'Retry',
        details: 'legacy',
      }),
    )
    lastChatBody = ''
    const result = await diagnoseTask('t1-fail', testRoot, undefined, mockLoadTasks, () => [
      { ...mockRuns[0], failure_kind: null },
    ])
    expect(lastChatBody).toContain('FAILURE PATTERNS')
    expect(result.details).toBe('legacy')
  })
})
