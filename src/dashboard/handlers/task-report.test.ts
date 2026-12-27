import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatSession, deleteChatSession, listChatMessages } from '../../db/chat-sessions.ts'
import { getProject, upsertProject } from '../../db/projects.ts'
import { insertRun } from '../../db/runs.ts'
import { db } from '../../db/sqlite.ts'
import { DIRTY_TREE_REASON_PREFIX } from '../../run/sandbox-policy.ts'
import { tasksPath as taskFilePath } from '../../tasks/loader.ts'
import { handleApiChatSessionMessages } from './chat-sessions.ts'
import { reportTaskOutcome } from './task-report.ts'
import { INTERRUPTED_REASON } from './task-run-reconcile.ts'

const roots: string[] = []
const sessions: string[] = []
const runs: string[] = []

beforeAll(async () => (await import('../../db/migrate.ts')).runMigrations())
afterAll(() => {
  for (const id of runs) db.run('DELETE FROM runs WHERE id = ?', [id])
  for (const id of sessions) deleteChatSession(id)
  for (const root of roots) {
    db.run('DELETE FROM projects WHERE path = ?', [root])
    rmSync(root, { recursive: true, force: true })
  }
})

function setup(status: string, retryReason?: string, retryCount = 0) {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-task-report-'))
  roots.push(root)
  upsertProject(root, {} as Parameters<typeof upsertProject>[1], '')
  const projectId = getProject(root)?.id
  if (!projectId) throw new Error('Fixture project was not registered')
  const taskId = `report-${randomUUID()}`
  writeFileSync(
    taskFilePath(root),
    `version: 1\nproject: report-test\ntasks:\n  - id: ${taskId}\n    description: Report test\n    executor: openrouter\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: ${status}\n    retry_count: ${retryCount}\n${retryReason ? `    retry_reason: ${JSON.stringify(retryReason)}\n` : ''}`,
  )
  const session = createChatSession({ agent: 'api' })
  sessions.push(session.id)
  return { root, session, taskId, projectId }
}

function addRun(
  taskId: string,
  result: string,
  projectId: string | null,
  status: 'done' | 'failed' | 'blocked' = 'done',
  provider = 'unit-provider',
  extra: {
    roles_json?: string
    qa_verdict?: string
    qa_criteria_json?: string
    qa_reason?: string
  } = {},
) {
  const id = insertRun({
    project_id: projectId,
    prompt: 'test',
    task_class: 'test',
    model: 'unit-model',
    provider,
    skill_id: null,
    task_id: taskId,
    allowed_outputs: null,
    files_attempted: null,
    files_authorized: null,
    files_blocked: null,
    files_read: null,
    read_audit_json: null,
    snapshot_before: null,
    snapshot_after: null,
    qa_verdict: null,
    qa_reason: null,
    checks_json: null,
    context_source: null,
    context_tokens: null,
    embed_hits: null,
    context_warnings_json: null,
    cost_breakdown_json: null,
    file_diffs: null,
    skill_gates_json: null,
    status,
    input_tokens: 0,
    output_tokens: 0,
    usd_cost: 0,
    elapsed_ms: 0,
    result,
    ...extra,
  })
  runs.push(id)
  return id
}

describe('reportTaskOutcome', () => {
  it('marks a done task as unreviewed only when no reviewer and no proven criterion backs it', () => {
    const proven = [{ text: 'File exists', pass: true }]
    const unproven = [{ text: 'Looks right', pass: true, unverified: true }]
    for (const [verdict, criteria, expected] of [
      ['skipped', null, true],
      [null, null, true],
      ['skipped', unproven, true],
      ['skipped', proven, undefined],
      ['pass', null, undefined],
    ] as const) {
      const { root, session, taskId, projectId } = setup('done')
      const runId = addRun(taskId, 'Built', projectId)
      db.run('UPDATE runs SET qa_verdict = ?, qa_criteria_json = ? WHERE id = ?', [
        verdict,
        criteria && JSON.stringify(criteria),
        runId,
      ])
      reportTaskOutcome(root, session.id, taskId, projectId)
      expect(listChatMessages(session.id)[0]?.taskReport?.unreviewed).toBe(expected)
    }
  })

  it('a report saved before the flag existed takes its review state from the run', async () => {
    for (const [verdict, expected] of [
      ['skipped', true],
      ['pass', undefined],
    ] as const) {
      const { root, session, taskId, projectId } = setup('done')
      addRun(taskId, 'Built', projectId, 'done', 'unit-provider', { qa_verdict: verdict })
      reportTaskOutcome(root, session.id, taskId, projectId)
      db.run(
        "UPDATE chat_messages SET task_report = json_remove(task_report, '$.unreviewed') WHERE session_id = ?",
        [session.id],
      )
      expect(listChatMessages(session.id)[0]?.taskReport?.unreviewed).toBeUndefined()
      const response = await handleApiChatSessionMessages(
        new URL(`http://localhost/api/chat/sessions/${session.id}/messages`),
      )
      const body = await response.json()
      const rows = Array.isArray(body) ? body : body.messages
      expect(rows[0].taskReport.unreviewed).toBe(expected)
    }
  })

  it('adds the unverified criterion count to a verified done headline', () => {
    const { root, session, taskId, projectId } = setup('done')
    const runId = addRun(taskId, 'External facts documented', projectId)
    db.run('UPDATE runs SET qa_verdict = ?, qa_criteria_json = ? WHERE id = ?', [
      'pass',
      JSON.stringify([
        {
          text: 'Current price',
          pass: true,
          unverified: true,
          evidence: { file: 'report.md', excerpt: 'Price unverified: website unavailable' },
        },
        { text: 'Report in English', pass: true },
      ]),
      runId,
    ])
    reportTaskOutcome(root, session.id, taskId, projectId)
    expect(listChatMessages(session.id)[0]?.content.split('\n')[0]).toBe(
      `✓ Task \`${taskId}\` done · unit-provider/unit-model · 1 unverified`,
    )
  })

  it('shows what the judge objected to on a done task', () => {
    const failed = (text: string) => ({ text, pass: false, reason: 'missing' })
    for (const [criteria, expected, notes] of [
      [[failed('A'), failed('B')], '2 notes', ['missing', 'missing']],
      [[{ text: 'A', pass: true }], '1 note', ['secret in code']],
    ] as const) {
      const { root, session, taskId, projectId } = setup('done')
      addRun(taskId, 'Built', projectId, 'done', 'unit-provider', {
        qa_verdict: 'fail',
        qa_reason: 'secret in code',
        qa_criteria_json: JSON.stringify(criteria),
      })
      reportTaskOutcome(root, session.id, taskId, projectId)
      expect(listChatMessages(session.id)[0]?.content.split('\n')[0]).toEndWith(` · ${expected}`)
      expect(listChatMessages(session.id)[0]?.taskReport?.notes).toEqual(notes as never)
    }
  })

  it('persists diagnosis.kind and restores it in chat history', () => {
    const { root, session, taskId, projectId } = setup('failed', 'check failed')
    const runId = addRun(taskId, 'check failed', projectId, 'failed')
    db.run('UPDATE runs SET failure_kind = ? WHERE id = ?', ['check', runId])
    reportTaskOutcome(root, session.id, taskId, projectId)
    expect(listChatMessages(session.id)[0]?.taskReport?.diagnosis?.kind).toBe('check')
    db.run('UPDATE chat_messages SET task_report = ? WHERE session_id = ?', [
      JSON.stringify({ outcome: 'failed', diagnosis: { kind: 'retrying', cause: 'still here' } }),
      session.id,
    ])
    expect(listChatMessages(session.id)[0]?.taskReport?.diagnosis).toEqual({ cause: 'still here' })
  })

  it('persiste done con proveedor/modelo y recorta el resumen a 300 caracteres', () => {
    const { root, session, taskId, projectId } = setup('done')
    addRun(taskId, 'x'.repeat(350), projectId)
    reportTaskOutcome(root, session.id, taskId, projectId)
    const content = listChatMessages(session.id)[0]?.content ?? ''
    expect(content).toContain(`✓ Task \`${taskId}\` done · unit-provider/unit-model`)
    expect(content.split('\n\n> ')[1]).toHaveLength(300)
    expect(content.endsWith('…')).toBe(true)
  })

  it('usa retry_reason para failed y reporta ausencia de run', () => {
    const failed = setup('failed', 'retry this task')
    reportTaskOutcome(failed.root, failed.session.id, failed.taskId)
    expect(listChatMessages(failed.session.id)[0]?.content).toContain(`\`${failed.taskId}\` failed`)
    expect(listChatMessages(failed.session.id)[0]?.content).toContain('> retry this task')

    const missing = setup('failed')
    reportTaskOutcome(missing.root, missing.session.id, missing.taskId)
    expect(listChatMessages(missing.session.id)[0]?.content).toContain('> No run was recorded.')
  })

  it('pending con intento fallido reporta failed · attempt N/3 y el motivo', () => {
    const { root, session, taskId, projectId } = setup(
      'pending',
      'missing declared output(s): out.txt',
      2,
    )
    reportTaskOutcome(root, session.id, taskId, projectId)
    const content = listChatMessages(session.id)[0]?.content ?? ''
    expect(content).toContain(`✗ Task \`${taskId}\` failed · attempt 2/3`)
    expect(content).toContain('> missing declared output(s): out.txt')
    expect(content).not.toContain('retry scheduled')
    expect(listChatMessages(session.id)[0]?.taskReport).toEqual({
      outcome: 'pending',
      attempt: 2,
      maxAttempts: 3,
      dirtyFiles: expect.any(Array),
      summary: 'missing declared output(s): out.txt',
      diagnosis: { cause: 'missing declared output(s): out.txt' },
    })
  })

  it('failed_permanent conserva diagnóstico, proveedor/modelo e intento 3/3', () => {
    const { root, session, taskId, projectId } = setup('failed_permanent', 'check failed', 3)
    const runId = addRun(taskId, 'check failed', projectId, 'failed')
    db.run('UPDATE runs SET failure_kind = ? WHERE id = ?', ['check', runId])
    reportTaskOutcome(root, session.id, taskId, projectId)
    const message = listChatMessages(session.id)[0]
    expect(message?.content).toContain(
      `✗ Task \`${taskId}\` failed · attempt 3/3 · unit-provider/unit-model`,
    )
    expect(message?.taskReport).toMatchObject({
      outcome: 'failed_permanent',
      attempt: 3,
      maxAttempts: 3,
      diagnosis: { kind: 'check', cause: 'check failed', runId },
    })
  })

  it('done sin run del proyecto no afirma éxito ni adjunta un run ajeno', () => {
    const { root, session, taskId, projectId } = setup('done')
    const other = setup('done')
    addRun(taskId, 'foreign evidence', other.projectId)
    reportTaskOutcome(root, session.id, taskId, projectId)
    const message = listChatMessages(session.id)[0]
    if (!message) throw new Error('Task report was not persisted')
    expect(message.content).not.toContain('✓')
    expect(message.content).toContain('marked done in tasks.yaml · no matching run recorded')
    expect(message.taskReport).toEqual({ outcome: 'pending', summary: 'No run was recorded.' })
  })

  it('done sin projectId no usa ni siquiera un run sin proyecto', () => {
    const { root, session, taskId } = setup('done')
    addRun(taskId, 'unscoped evidence', null)
    reportTaskOutcome(root, session.id, taskId)
    const message = listChatMessages(session.id)[0]
    if (!message) throw new Error('Task report was not persisted')
    expect(message.content).not.toContain('✓')
    expect(message.taskReport?.runId).toBeUndefined()
    expect(message.taskReport?.outcome).toBe('pending')
  })

  for (const status of ['failed', 'blocked'] as const) {
    it(`yaml done con último run ${status} no afirma éxito`, () => {
      const { root, session, taskId, projectId } = setup('done')
      const old = addRun(taskId, 'old success', projectId)
      db.run('UPDATE runs SET created_at = ? WHERE id = ?', ['2000-01-01T00:00:00Z', old])
      const runId = addRun(taskId, 'measured failure', projectId, status)
      const other = setup('done')
      const foreign = addRun(taskId, 'foreign success', other.projectId)
      db.run('UPDATE runs SET created_at = ? WHERE id = ?', ['2099-01-01T00:00:00Z', foreign])
      reportTaskOutcome(root, session.id, taskId, projectId)
      const message = listChatMessages(session.id)[0]
      if (!message) throw new Error('Task report was not persisted')
      expect(message.content).not.toContain('✓')
      expect(message.content).toContain(`marked done in tasks.yaml · latest run ${status}`)
      expect(message.taskReport).toMatchObject({
        outcome: status,
        runId,
        summary: 'measured failure',
      })
    })
  }

  it('guarda el outcome estructurado en todo reporte', () => {
    const done = setup('done')
    reportTaskOutcome(done.root, done.session.id, done.taskId, done.projectId)
    expect(listChatMessages(done.session.id)[0]?.content).not.toContain('✓')
    expect(listChatMessages(done.session.id)[0]?.taskReport).toEqual({
      outcome: 'pending',
      summary: 'No run was recorded.',
    })

    const failed = setup('failed', 'boom')
    reportTaskOutcome(failed.root, failed.session.id, failed.taskId)
    expect(listChatMessages(failed.session.id)[0]?.taskReport).toEqual({
      outcome: 'failed',
      summary: 'boom',
      diagnosis: { cause: 'boom' },
    })
  })

  it('pending por árbol sucio: texto exacto y dirtyFiles leído en vivo', () => {
    const { root, session, taskId, projectId } = setup(
      'pending',
      `${DIRTY_TREE_REASON_PREFIX}viejo.txt`,
    )
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], {
        cwd: root,
        env: { PATH: process.env.PATH ?? '', HOME: root },
      })
    git('init', '-b', 'master')
    git('commit', '--allow-empty', '-m', 'base')
    writeFileSync(join(root, 'sucio.txt'), 'x')
    reportTaskOutcome(root, session.id, taskId, projectId)
    const message = listChatMessages(session.id)[0]
    expect(message?.content).toBe(
      `✗ Task \`${taskId}\` not started · uncommitted changes in the project`,
    )
    expect(message?.taskReport).toEqual({ outcome: 'pending', dirtyFiles: ['sucio.txt'] })
  })
})

it('task reports persist requested and effective approval modes with registry CLI names', () => {
  for (const [provider, effective, label] of [
    ['claude', 'auto-edit', 'Claude Code'],
    ['codex', 'auto-edit', 'Codex'],
    ['opencode', 'auto-edit', 'opencode'],
  ]) {
    const { root, session, taskId, projectId } = setup('done')
    const path = taskFilePath(root)
    writeFileSync(path, `${readFileSync(path, 'utf8')}    approvalMode: auto-edit\n`)
    addRun(taskId, 'done', projectId, 'done', provider)
    reportTaskOutcome(root, session.id, taskId, projectId)
    expect(listChatMessages(session.id)[0]?.taskReport).toMatchObject({
      approvalMode: effective,
      requestedApprovalMode: 'auto-edit',
      approvalCli: label,
    })
  }
})

it('a run that failed before routing names no executor and infers no approval notice', () => {
  const { root, session, taskId, projectId } = setup('failed', 'boom')
  const path = taskFilePath(root)
  writeFileSync(path, `${readFileSync(path, 'utf8')}    approvalMode: supervised\n`)
  addRun(taskId, 'boom', projectId, 'failed', 'unknown')
  reportTaskOutcome(root, session.id, taskId, projectId)
  const message = listChatMessages(session.id)[0]
  expect(message?.content).not.toContain('unknown')
  expect(message?.taskReport).not.toHaveProperty('provider')
  expect(message?.taskReport).not.toHaveProperty('approvalCli')
  expect(message?.taskReport).toHaveProperty('runId')
})

function reportData(fixture: ReturnType<typeof setup>) {
  reportTaskOutcome(fixture.root, fixture.session.id, fixture.taskId, fixture.projectId)
  return listChatMessages(fixture.session.id)[0]?.taskReport
}

it('diagnosis uses the first failed deterministic check and the same evidence as Runs', () => {
  const fixture = setup('failed', 'check failed: typecheck')
  const runId = addRun(fixture.taskId, 'run failure', fixture.projectId, 'failed')
  db.run('UPDATE runs SET checks_json = ?, executor_reply = ? WHERE id = ?', [
    JSON.stringify([
      { cmd: 'lint', exitCode: 0, elapsedMs: 1, stdout: 'ok' },
      { cmd: 'typecheck', exitCode: 1, elapsedMs: 1, stderr: 'type error', stdout: 'details' },
      { cmd: 'other', exitCode: 1, elapsedMs: 1, stderr: 'later failure' },
    ]),
    'executor claimed success',
    runId,
  ])
  expect(reportData(fixture)?.diagnosis).toEqual({
    cause: 'check failed: typecheck',
    failedCheck: { command: 'typecheck', output: 'type error\ndetails' },
    executorReport: 'executor claimed success',
    runId,
  })
})

it('diagnosis includes QA reasons and treats a timed-out check as failed', () => {
  const fixture = setup('pending', 'QA rejected the result', 1)
  const runId = addRun(fixture.taskId, 'QA rejected the result', fixture.projectId, 'failed')
  db.run('UPDATE runs SET qa_verdict = ?, qa_reason = ?, checks_json = ? WHERE id = ?', [
    'fail',
    'Missing acceptance evidence',
    JSON.stringify([{ cmd: 'slow check', exitCode: 0, elapsedMs: 500, timedOut: true }]),
    runId,
  ])
  expect(reportData(fixture)?.diagnosis).toEqual({
    cause: 'QA rejected the result',
    qaReasons: ['Missing acceptance evidence'],
    failedCheck: { command: 'slow check' },
    runId,
  })
})

it('diagnosis without a matching run omits unavailable evidence', () => {
  const fixture = setup('failed', 'local failure')
  const other = setup('failed')
  addRun(fixture.taskId, 'foreign cause', other.projectId, 'failed')
  expect(reportData(fixture)?.diagnosis).toEqual({ cause: 'local failure' })
  expect(reportData(setup('failed'))?.diagnosis).toBeUndefined()
  expect(reportData(setup('pending'))?.diagnosis).toBeUndefined()
})

it('diagnosis bounds UTF-8 byte sizes and keeps the tail of failed check output', () => {
  const fixture = setup('failed', 'é'.repeat(2000))
  const runId = addRun(fixture.taskId, 'failure', fixture.projectId, 'failed')
  db.run('UPDATE runs SET checks_json = ?, executor_reply = ?, qa_reason = ? WHERE id = ?', [
    JSON.stringify([
      {
        cmd: 'check',
        exitCode: 1,
        elapsedMs: 1,
        stdout: `${'discard'.repeat(1000)}${'é'.repeat(1100)}TAIL`,
      },
    ]),
    'é'.repeat(1000),
    'ø'.repeat(2000),
    runId,
  ])
  const diagnosis = reportData(fixture)?.diagnosis
  expect(Buffer.byteLength(diagnosis?.cause ?? '')).toBe(2048)
  expect(Buffer.byteLength(diagnosis?.failedCheck?.output ?? '')).toBe(2048)
  expect(diagnosis?.failedCheck?.output?.endsWith('TAIL')).toBe(true)
  expect(Buffer.byteLength(diagnosis?.executorReport ?? '')).toBe(1024)
  expect(Buffer.byteLength(diagnosis?.qaReasons?.[0] ?? '')).toBe(2048)
})

it('diagnosis removes worktree prefixes wherever paths occur without changing other paths', () => {
  const worktree = `/tmp/project/.orchestos/worktrees/chat-${randomUUID()}-123/`
  const fixture = setup('failed', `check failed: typecheck\nError in ${worktree}src/nota.ts`)
  const runId = addRun(fixture.taskId, 'failure', fixture.projectId, 'failed')
  db.run('UPDATE runs SET checks_json = ?, executor_reply = ? WHERE id = ?', [
    JSON.stringify([
      {
        cmd: 'typecheck',
        exitCode: 2,
        elapsedMs: 1,
        stderr: `Error: ${worktree}src/nota.ts\nSee "${worktree}other.ts" and /tmp/keep.ts`,
        stdout: `Checked ${worktree}nota.ts`,
      },
    ]),
    `Edited \`${worktree}nota.ts\` and ${worktree}src/other.ts.\nKept /tmp/keep.ts.`,
    runId,
  ])
  expect(reportData(fixture)?.diagnosis).toEqual({
    cause: 'check failed: typecheck\nError in src/nota.ts',
    failedCheck: {
      command: 'typecheck',
      output: 'Error: src/nota.ts\nSee "other.ts" and /tmp/keep.ts\nChecked nota.ts',
    },
    executorReport: 'Edited `nota.ts` and src/other.ts.\nKept /tmp/keep.ts.',
    runId,
  })
})

it('diagnosis omits QA reasons equal to or contained in the complete cause after whitespace normalization', () => {
  for (const reason of [
    ' check failed: typecheck\n type error at nota.ts ',
    'type error\n at nota.ts',
  ]) {
    const fixture = setup('failed', 'check failed: typecheck\n\ntype error at nota.ts')
    const runId = addRun(fixture.taskId, 'failure', fixture.projectId, 'failed')
    db.run('UPDATE runs SET qa_reason = ? WHERE id = ?', [reason, runId])
    expect(reportData(fixture)?.diagnosis).toEqual({
      cause: 'check failed: typecheck\n\ntype error at nota.ts',
      runId,
    })
  }
})

it('interruptions remain failed and carry only the resume marker, without diagnosis', () => {
  const fixture = setup('failed', INTERRUPTED_REASON)
  addRun(fixture.taskId, 'old failure', fixture.projectId, 'failed')
  const report = reportData(fixture)
  expect(report?.outcome).toBe('failed')
  expect(report?.interrupted).toBe(true)
  expect(report?.diagnosis).toBeUndefined()
  expect(reportData(setup('failed', 'Interrupted: another failure'))?.interrupted).toBeUndefined()
})

describe('run roles in the task report', () => {
  it.each(['done', 'failed', 'paused'])(
    'reports the chat-agent fallback for %s tasks, including an empty CLI model',
    (status) => {
      const fixture = setup(status)
      addRun(
        fixture.taskId,
        'result',
        fixture.projectId,
        status === 'done' ? 'done' : 'failed',
        'codex',
        {
          roles_json: JSON.stringify({
            executor: { agent: 'codex', model: '', source: 'chat-agent' },
          }),
        },
      )
      expect(reportData(fixture)?.executor).toEqual({ ran: 'Codex', reason: 'no-executor-role' })
    },
  )

  // Sin rol Executor manda ese aviso: el del nivel supone que el Executor existe.
  it.each([
    ['config', 'no-judgment-level'],
    ['task', 'no-judgment-level'],
    ['chat-agent', 'no-executor-role'],
  ] as const)('reports an unconfigured judgment level (%s)', (source, reason) => {
    const fixture = setup('done')
    addRun(fixture.taskId, 'ok', fixture.projectId, 'done', 'codex', {
      roles_json: JSON.stringify({
        executor: {
          agent: 'codex',
          model: 'luna',
          source,
          level: 'judgment',
          levelFallback: true,
        },
      }),
    })
    expect(reportData(fixture)?.executor).toEqual({ ran: 'codex/luna', reason })
  })

  it.each([
    [
      { agent: 'api', model: 'requested' },
      { agent: 'api', model: 'actual' },
    ],
    [
      { agent: 'codex', model: 'same' },
      { agent: 'claude', model: 'same' },
    ],
  ])('reports a configured/actual mismatch', (configured, executor) => {
    const fixture = setup('done')
    addRun(fixture.taskId, 'ok', fixture.projectId, 'done', executor.agent, {
      roles_json: JSON.stringify({ executor: { ...executor, source: 'override' }, configured }),
    })
    expect(reportData(fixture)?.executor).toEqual({
      ran: `${executor.agent}/${executor.model}`,
      configured: `${configured.agent}/${configured.model}`,
      reason: 'mismatch',
    })
  })

  it.each([
    {
      executor: { agent: 'codex', model: 'm', source: 'config' },
      configured: { agent: 'codex', model: 'm' },
    },
    {
      executor: { agent: 'codex', model: 'task-model', source: 'task' },
      configured: { agent: 'claude', model: 'configured-model' },
    },
    { executor: { agent: 'codex', model: 'old-model' } },
  ])('omits executor notices for matching, task-specific and old runs', (roles) => {
    const fixture = setup('done')
    addRun(fixture.taskId, 'ok', fixture.projectId, 'done', 'codex', {
      roles_json: JSON.stringify(roles),
    })
    expect(reportData(fixture)?.executor).toBeUndefined()
  })

  const roles = (executor: [string, string], reviewer: [string, string], excluded?: string[]) =>
    JSON.stringify({
      executor: { agent: executor[0], model: executor[1] },
      reviewer: { agent: reviewer[0], model: reviewer[1] },
      ...(excluded ? { excluded } : {}),
    })

  it('revisión: "mismo modelo" solo si Ejecutor y Revisor efectivos coinciden', () => {
    const same = setup('done')
    addRun(same.taskId, 'ok', same.projectId, 'done', 'claude', {
      qa_verdict: 'pass',
      roles_json: roles(['claude', ''], ['claude', '']),
    })
    reportTaskOutcome(same.root, same.session.id, same.taskId, same.projectId)
    expect(listChatMessages(same.session.id)[0]?.taskReport?.review?.sameModel).toBe(true)

    const other = setup('done')
    addRun(other.taskId, 'ok', other.projectId, 'done', 'claude', {
      qa_verdict: 'pass',
      roles_json: roles(['claude', ''], ['codex', '']),
    })
    reportTaskOutcome(other.root, other.session.id, other.taskId, other.projectId)
    expect(listChatMessages(other.session.id)[0]?.taskReport?.review).toMatchObject({
      sameModel: false,
      reviewer: expect.stringMatching(/codex/i),
    })

    // QA de otro proveedor: Opus escribe y Sonnet revisa = mismo proveedor, se dice.
    const provider = setup('done')
    addRun(provider.taskId, 'ok', provider.projectId, 'done', 'claude', {
      qa_verdict: 'pass',
      roles_json: roles(['claude', 'claude-opus-5-5'], ['claude', 'claude-sonnet-5-5']),
    })
    reportTaskOutcome(provider.root, provider.session.id, provider.taskId, provider.projectId)
    expect(listChatMessages(provider.session.id)[0]?.taskReport?.review).toMatchObject({
      sameModel: false,
      sameProvider: true,
    })
    expect(listChatMessages(other.session.id)[0]?.taskReport?.review?.sameProvider).toBeUndefined()

    const none = setup('done')
    addRun(none.taskId, 'ok', none.projectId, 'done', 'claude', {
      qa_verdict: 'skipped',
      roles_json: roles(['claude', ''], ['claude', '']),
    })
    reportTaskOutcome(none.root, none.session.id, none.taskId, none.projectId)
    expect(listChatMessages(none.session.id)[0]?.taskReport?.review).toBeUndefined()
  })

  it('archivos sin commit excluidos del run se informan mientras sigan sucios', () => {
    const { root, session, taskId, projectId } = setup('done')
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], {
        cwd: root,
        env: { PATH: process.env.PATH ?? '', HOME: root },
      })
    git('init', '-b', 'master')
    git('commit', '--allow-empty', '-m', 'base')
    writeFileSync(join(root, 'a.txt'), 'x')
    writeFileSync(join(root, 'b.txt'), 'x')
    addRun(taskId, 'ok', projectId, 'done', 'claude', {
      roles_json: roles(['claude', ''], ['claude', ''], ['a.txt', 'b.txt', 'ya-limpio.txt']),
    })
    reportTaskOutcome(root, session.id, taskId, projectId)
    expect(listChatMessages(session.id)[0]?.taskReport?.excludedFiles).toBe(2)
  })
})
