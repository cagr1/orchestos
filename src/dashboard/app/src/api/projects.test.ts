import { describe, expect, test } from 'bun:test'
import { parseDiffPatch } from '../components/dev/OrcaRightInspector'
import { listProjects, mapProjectRow, mapSessionToAgent, timeSince } from './projects'
import { mapRunRow } from './runs'

describe('projects API mappings', () => {
  test('maps the registered path to a project without inventing branch or files', () => {
    expect(
      mapProjectRow({ id: 'p1', path: '/work/alpha', stackProfile: 'ts', lastUpdated: 'now' }),
    ).toEqual({
      id: 'p1',
      name: 'alpha',
      path: '/work/alpha',
      filesCount: 0,
      agents: [],
    })
  })

  test('maps local settings and falls back to the basename when cleared', () => {
    const row = {
      id: 'p1',
      path: '/work/alpha',
      stackProfile: 'ts',
      lastUpdated: 'now',
      displayName: 'Renamed',
      icon: 'Rocket',
      baseBranch: 'develop',
      setupScript: 'echo ok',
    }
    expect(mapProjectRow(row)).toMatchObject({
      name: 'Renamed',
      displayName: 'Renamed',
      icon: 'Rocket',
      baseBranch: 'develop',
      setupScript: 'echo ok',
    })
    expect(mapProjectRow({ ...row, displayName: null }).name).toBe('alpha')
  })

  test('maps pending sessions to active agents and completed sessions to checks', () => {
    const session = {
      id: 's1',
      projectId: 'p1',
      agent: 'codex',
      mode: 'code' as const,
      title: 'Build',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:05:00Z',
    }
    expect(mapSessionToAgent(session, { kind: 'pending' }).status).toBe('active')
    expect(mapSessionToAgent(session, { kind: 'none' }).status).toBe('completed')
  })

  test('Dev preserves the last model and uses the routing effort', () => {
    const session = {
      id: 's1',
      projectId: 'p1',
      agent: 'codex',
      mode: 'code' as const,
      title: 'Build',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:05:00Z',
    }
    const role = { agent: 'codex', model: 'gpt-6-luna', effort: 'medium' }
    expect(mapSessionToAgent(session, { kind: 'none' }, role)).toMatchObject({
      model: 'gpt-6-luna',
      effort: 'medium',
    })
    expect(
      mapSessionToAgent(
        { ...session, lastModel: 'gpt-6.1-sol', lastEffort: 'high' },
        { kind: 'none' },
        role,
      ),
    ).toMatchObject({ model: 'gpt-6.1-sol', effort: 'medium' })
    expect(
      mapSessionToAgent({ ...session, lastModel: 'gpt-6.1-sol' }, { kind: 'none' }, role).effort,
    ).toBe('medium')
    expect(
      mapSessionToAgent(
        { ...session, agent: 'claude', lastModel: 'sonnet', lastEffort: 'high' },
        { kind: 'none' },
        role,
      ).effort,
    ).toBe('high')
    expect(
      mapSessionToAgent(
        { ...session, lastEffort: 'high' },
        { kind: 'none' },
        { ...role, effort: undefined },
      ).effort,
    ).toBe('high')
    expect(
      mapSessionToAgent(
        { ...session, lastModel: 'sonnet', agent: 'claude' },
        { kind: 'none' },
        role,
      ).model,
    ).toBe('sonnet')
  })

  test('lists projects and their sessions when project config cannot be loaded', async () => {
    const originalFetch = globalThis.fetch
    const paths: string[] = []
    globalThis.fetch = (async (input: string | URL | Request) => {
      const path = String(input)
      paths.push(path)
      if (path === '/api/projects')
        return Response.json([{ id: 'p1', path: '/work/alpha', lastUpdated: 'now' }])
      if (path === '/api/chat/sessions?project=p1')
        return Response.json([
          {
            id: 's1',
            projectId: 'p1',
            agent: 'codex',
            title: 'Build',
            updatedAt: '2026-01-01T00:05:00Z',
            lastModel: 'gpt-6.1-sol',
            lastEffort: 'high',
          },
          {
            id: 's2',
            projectId: 'p1',
            agent: 'codex',
            title: 'New',
            updatedAt: '2026-01-01T00:05:00Z',
          },
        ])
      if (path === '/api/config') return Response.json({ error: 'Unavailable' }, { status: 500 })
      if (path.endsWith('/turn-status')) return Response.json({ kind: 'none' })
      throw new Error(`Unexpected request: ${path}`)
    }) as typeof fetch
    try {
      const projects = await listProjects()
      expect(projects).toHaveLength(1)
      expect(projects[0]?.agents[0]).toMatchObject({
        id: 's1',
        model: 'gpt-6.1-sol',
        effort: 'high',
      })
      expect(projects[0]?.agents[1]).toMatchObject({ id: 's2', model: 'codex' })
      expect(paths).toContain('/api/config')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('maps API runs without inventing a diff', () => {
    const run = mapRunRow({
      id: 'r1',
      taskId: 'task-1',
      status: 'done',
      failureKind: null,
      qaVerdict: 'pass',
      model: 'codex',
      provider: 'codex',
      inputTokens: 2,
      outputTokens: 3,
      costUsd: null,
      elapsedMs: 20,
      engine: 'codex',
      iterations: 1,
      fileDiffs: [{ path: 'src/a.ts', status: 'modified', diff: '+x' }],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: '2026-01-01T00:00:00Z',
    })
    expect(run.fileDiffs).toHaveLength(1)
    expect(run.costUsd).toBeNull()
    expect(run.agentModel).toBe('codex')
  })

  test('labels generic CLI runs with their provider when using the default model', () => {
    const row = {
      id: 'r-cli',
      taskId: 'task-cli',
      status: 'done' as const,
      failureKind: null,
      qaVerdict: 'pass' as const,
      model: 'default',
      provider: 'claude-plain',
      inputTokens: 2,
      outputTokens: 3,
      costUsd: null,
      elapsedMs: 20,
      engine: 'cli:claude-plain' as const,
      iterations: 1,
      fileDiffs: [],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: '2026-01-01T00:00:00Z',
    }
    expect(mapRunRow(row).agentModel).toBe('claude-plain · default')
    expect(mapRunRow({ ...row, model: 'sonnet' }).agentModel).toBe('sonnet')
  })

  test('maps failed QA criteria without evidence and passed criteria with literal evidence', () => {
    const run = mapRunRow({
      id: 'r-qa',
      taskId: 'task-qa',
      status: 'failed',
      failureKind: null,
      qaVerdict: 'fail',
      qaReason: 'criterion mismatch',
      qaModel: 'judge-model',
      checks: [
        { cmd: 'test', exitCode: 1, elapsedMs: 20, stderr: 'TRUST1-MARKER', stdout: 'stdout' },
      ],
      qaCriteria: [
        { text: 'bad criterion', pass: false },
        { text: 'good criterion', pass: true, evidence: { file: 'ok.txt', excerpt: 'VERDE' } },
        {
          text: 'external price',
          pass: true,
          unverified: true,
          evidence: { file: 'report.md', excerpt: 'Price unverified: website unavailable' },
        },
        {
          text: 'FAQ layout',
          kind: 'visual',
          pass: true,
          unverified: true,
          reason: 'no screenshots: visual criterion not checked',
        },
      ],
      model: 'codex',
      provider: 'codex',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
      elapsedMs: 0,
      engine: 'codex',
      iterations: 1,
      fileDiffs: [],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: '2026-01-01T00:00:00Z',
    })
    expect(run.qaModel).toBe('judge-model')
    expect(run.qaEvaluation).toContainEqual({
      kind: 'criterion',
      criterion: 'external price',
      passed: true,
      rationale: 'Unverified — report.md: Price unverified: website unavailable',
    })
    expect(run.qaEvaluation).toContainEqual(
      expect.objectContaining({
        criterion: 'FAQ layout',
        criterionKind: 'visual',
        rationale: 'Unverified — no screenshots: visual criterion not checked',
      }),
    )
    expect(run.qaEvaluation[0]).toEqual({
      kind: 'judge',
      criterion: 'QA verdict: fail',
      passed: false,
      rationale: 'criterion mismatch',
    })
    expect(run.deterministicChecks[0]?.output).toBe('TRUST1-MARKER\nstdout')
    expect(run.qaEvaluation).toContainEqual({
      kind: 'criterion',
      criterion: 'bad criterion',
      passed: false,
      rationale: 'no evidence in written files',
    })
    expect(run.qaEvaluation).toContainEqual({
      kind: 'criterion',
      criterion: 'good criterion',
      passed: true,
      rationale: 'ok.txt: VERDE',
    })
  })

  test('does not invent a judge verdict when a deterministic check fails', () => {
    const run = mapRunRow({
      id: 'r-check',
      taskId: 'task-check',
      status: 'failed',
      failureKind: null,
      qaVerdict: 'fail',
      qaModel: null,
      qaReason: 'check failed',
      checks: [{ cmd: 'test', exitCode: 1, elapsedMs: 20, stderr: 'MARKER' }],
      model: 'codex',
      provider: 'codex',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
      elapsedMs: 20,
      engine: 'codex',
      iterations: 1,
      fileDiffs: [],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: 'now',
    })
    expect(run.qaModel).toBeNull()
    expect(run.qaEvaluation).toEqual([])
    expect(run.deterministicChecks[0]?.passed).toBe(false)
    expect(run.deterministicChecks[0]?.output).toBe('MARKER')
  })

  test('maps skipped QA as not run and never as passed', () => {
    const run = mapRunRow({
      id: 'r-skipped',
      taskId: 'task-skipped',
      status: 'done',
      failureKind: null,
      qaVerdict: 'skipped',
      qaReason: 'Sin revisión LLM y sin checks: nada verificó esta tarea',
      model: 'codex',
      provider: 'codex',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
      elapsedMs: 0,
      engine: 'codex',
      iterations: 1,
      fileDiffs: [],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: 'now',
    })
    expect(run.qaVerdict).toBe('skipped')
    expect(run.qaEvaluation).toEqual([
      {
        kind: 'skipped',
        criterion: 'QA: did not run',
        passed: false,
        rationale: 'Sin revisión LLM y sin checks: nada verificó esta tarea',
      },
    ])
  })

  test('maps unevaluated runs without turning them into failures', () => {
    const run = mapRunRow({
      id: 'chat-1',
      taskId: null,
      status: 'done',
      failureKind: null,
      qaVerdict: null,
      model: 'claude-model',
      provider: 'claude',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: null,
      elapsedMs: 0,
      engine: null,
      iterations: null,
      fileDiffs: [],
      costBreakdown: [],
      contextWarnings: [],
      createdAt: '2026-01-01T00:00:00Z',
    })
    expect(run.qaVerdict).toBeNull()
    expect(run.agentModel).toBe('claude-model')
  })

  test('parses additions and deletions with and without diff headers', () => {
    expect(
      parseDiffPatch(
        'Index: src/utils/helper.js\n==============================\n--- src/utils/helper.js\n+++ src/utils/helper.js\n@@ -1 +1,2 @@\n-old\n+new\n+extra',
      ),
    ).toEqual({
      lines: [
        '--- src/utils/helper.js',
        '+++ src/utils/helper.js',
        '@@ -1 +1,2 @@',
        '-old',
        '+new',
        '+extra',
      ],
      additions: 2,
      deletions: 1,
    })
    expect(parseDiffPatch('@@ -1 +1 @@\n-old\n+new')).toEqual({
      lines: ['@@ -1 +1 @@', '-old', '+new'],
      additions: 1,
      deletions: 1,
    })
  })
})

describe('timeSince', () => {
  test('measures time since last activity, not session lifetime', () => {
    const now = Date.parse('2026-09-22T12:00:00Z')
    expect(timeSince('2026-09-22T11:43:00Z', now)).toBe('17m')
    expect(timeSince('2026-09-22T10:30:00Z', now)).toBe('1h')
    expect(timeSince('2026-09-18T21:12:15Z', now)).toBe('3d')
  })
})
