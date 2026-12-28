import { afterEach, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { ChatFollowup } from '../db/chat-followups.ts'
import {
  insertChatFollowup,
  listPendingChatFollowups,
  skipPendingChatFollowups,
} from '../db/chat-followups.ts'
import { createChatSession, deleteChatSession, listChatMessages } from '../db/chat-sessions.ts'
import { beginTurn, commitTurnCancelled, commitTurnFailure } from '../db/chat-turns.ts'
import { db } from '../db/sqlite.ts'
import { getTaskLaunch, insertTaskLaunch } from '../db/task-launches.ts'
import { upsertTaskRunWatch } from '../db/task-run-watch.ts'
import { taskFollowupPrompt } from '../prompts/task-followup.ts'
import { tasksPath } from '../tasks/loader.ts'
import { createChatFollowupDispatcher } from './chat-followups.ts'
import { settleTaskRun, stoppingLaunches } from './handlers/task-report.ts'
import { taskRunSettled } from './handlers/task-run-reconcile.ts'

const fixtures: Array<() => void> = []
afterEach(() => {
  for (const cleanup of fixtures.splice(0)) cleanup()
})

function fixture() {
  const root = mkdtempSync(`${tmpdir()}/orchestos-followup-`)
  const session = createChatSession({ agent: 'api' })
  const write = (status: string, approvalMode?: string) =>
    writeFileSync(
      tasksPath(root),
      `version: 1\nproject: fixture\ntasks:\n  - id: proof\n    description: Proof\n    executor: openrouter\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: ${status}\n${approvalMode ? `    approvalMode: ${approvalMode}\n` : ''}`,
    )
  write('failed')
  fixtures.push(() => {
    deleteChatSession(session.id)
    db.run('DELETE FROM task_launches WHERE root = ?', [root])
    db.run('DELETE FROM task_run_watch WHERE root = ?', [root])
    rmSync(root, { recursive: true, force: true })
  })
  const seed = (outcome: 'failed' | 'completed' = 'failed') => {
    const launchId = randomUUID()
    insertChatFollowup({
      session_id: session.id,
      project_id: null,
      root,
      task_id: 'proof',
      launch_id: launchId,
      outcome,
      reason: 'check failed',
      task_status: outcome === 'completed' ? 'done' : 'failed',
      evidence: '',
    })
    return launchId
  }
  return { root, session, write, seed }
}

function result(id: string) {
  return db
    .query('SELECT status, skip_reason, turn_id FROM chat_followups WHERE launch_id = ?')
    .get(id)
}

it('writes the event in the same transaction as settlement', () => {
  const { root, session } = fixture()
  const launchId = randomUUID()
  insertTaskLaunch({
    id: launchId,
    root,
    task_id: 'proof',
    project_id: null,
    session_id: session.id,
    pid: 1,
    started_at: new Date().toISOString(),
  })
  const row = upsertTaskRunWatch({
    root,
    task_id: 'proof',
    project_id: null,
    session_id: session.id,
    launch_id: launchId,
    pid: 1,
  })
  const failure = { outcome: 'failed', reason: 'check failed' } as const
  settleTaskRun(row, failure, () => {
    throw new Error('injected report error')
  })
  expect(getTaskLaunch(launchId)?.settled_at).toBeNull()
  expect(result(launchId)).toBeNull()
  settleTaskRun(row, failure)
  settleTaskRun(row, failure)
  expect(listPendingChatFollowups().filter((event) => event.launch_id === launchId)).toHaveLength(1)
  expect(listChatMessages(session.id)).toHaveLength(1)
})

it('CUPO.1.5 a task the user stopped leaves its report and opens no turn', () => {
  const { root, session, write } = fixture()
  write('paused')
  const launchId = randomUUID()
  const row = upsertTaskRunWatch({
    root,
    task_id: 'proof',
    project_id: null,
    session_id: session.id,
    launch_id: launchId,
    pid: 1,
  })
  stoppingLaunches.add(launchId)
  try {
    // The reconciler can settle it first, with its own reason.
    settleTaskRun(row, { outcome: 'interrupted', reason: 'interrupted' })
  } finally {
    stoppingLaunches.delete(launchId)
  }
  expect(listChatMessages(session.id)).toHaveLength(1)
  expect(result(launchId)).toBeNull()
})

it('CUPO.1.5 Stop while a result is being delivered cancels that delivery', async () => {
  const { session, seed } = fixture()
  const launchId = seed()
  let current: boolean | undefined
  await createChatFollowupDispatcher(async (_request, _signal, options) => {
    skipPendingChatFollowups(session.id, 'stopped-by-user')
    current = options?.isCurrent?.()
    return Response.json({ claim: 'stale-result' }, { status: 409 })
  })()
  expect(current).toBe(false)
  expect(result(launchId)).toMatchObject({ status: 'skipped', skip_reason: 'stopped-by-user' })
})

it('passes the verifier failure reason to the orchestrator after a pause', async () => {
  const { root, session, write } = fixture()
  write('paused')
  const launchId = randomUUID()
  insertTaskLaunch({
    id: launchId,
    root,
    task_id: 'proof',
    project_id: null,
    session_id: session.id,
    pid: 1,
    started_at: new Date().toISOString(),
  })
  const row = upsertTaskRunWatch({
    root,
    task_id: 'proof',
    project_id: null,
    session_id: session.id,
    launch_id: launchId,
    pid: 1,
  })
  const reason = 'no pude verificar: missing-tool — command not found (exit 127)'
  const settled = taskRunSettled({ status: 'paused', retry_reason: reason }, false)
  expect(settled).toEqual({ outcome: 'interrupted', reason })
  settleTaskRun(row, settled!)
  const messages: string[] = []
  await createChatFollowupDispatcher(async (request) => {
    messages.push((await request.json()).message)
    return Response.json({ turnId: 'delivered-turn' })
  })()
  expect(messages).toEqual([expect.stringContaining(reason)])
})

it('waits for a busy session and delivers once with a new dispatcher', async () => {
  const { session, seed } = fixture()
  const launchId = seed()
  const owner = 'test'
  const claim = beginTurn({
    sessionId: session.id,
    projectId: null,
    requestKey: 'user',
    inputFingerprint: 'user',
    owner,
  })
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  const requests: string[] = []
  const chat = async (request: Request) => {
    requests.push((await request.json()).requestKey)
    return Response.json({ turnId: 'delivered-turn' })
  }
  await createChatFollowupDispatcher(chat)()
  expect(result(launchId)).toMatchObject({ status: 'pending' })
  expect(requests).toHaveLength(0)
  commitTurnCancelled({
    turnId: claim.turn.id,
    owner,
    userContent: 'user',
    text: '',
    model: 'test',
  })
  const drain = createChatFollowupDispatcher(chat)
  await drain()
  await drain()
  expect(requests).toEqual([expect.stringMatching(/^followup:/)])
  expect(result(launchId)).toMatchObject({ status: 'delivered', turn_id: 'delivered-turn' })
})

it.each(['removed', 'relaunched', 'changed'])(
  'skips a %s task without calling chat',
  async (change) => {
    const { root, session, seed, write } = fixture()
    const launchId = seed()
    if (change === 'removed')
      writeFileSync(tasksPath(root), 'version: 1\nproject: fixture\ntasks: []\n')
    if (change === 'changed') write('pending')
    if (change === 'relaunched')
      upsertTaskRunWatch({
        root,
        task_id: 'proof',
        project_id: null,
        session_id: session.id,
        launch_id: randomUUID(),
        pid: 1,
      })
    await createChatFollowupDispatcher(async () => {
      throw new Error('unexpected chat request')
    })()
    expect(result(launchId)).toMatchObject({ status: 'skipped', skip_reason: 'stale-result' })
  },
)

it('stops at the third failed outcome with one line and no turn', async () => {
  const { session, seed } = fixture()
  let calls = 0
  const drain = createChatFollowupDispatcher(async () => {
    calls += 1
    return Response.json({})
  })
  seed()
  await drain()
  seed()
  await drain()
  const third = seed()
  await drain()
  await drain()
  expect(calls).toBe(2)
  expect(result(third)).toMatchObject({ status: 'skipped', skip_reason: 'recovery-limit' })
  expect(listChatMessages(session.id).map(({ content }) => content)).toEqual([
    'La tarea `proof` sigue failed: check failed. Dejé de reintentar solo.',
  ])
})

it('marks a replayed result delivered and does not issue a second request', async () => {
  const { seed } = fixture()
  const launchId = seed()
  let calls = 0
  const drain = createChatFollowupDispatcher(async () => {
    calls += 1
    return Response.json({ claim: 'duplicate-result', turnId: 'existing' }, { status: 409 })
  })
  await drain()
  await drain()
  expect(calls).toBe(1)
  expect(result(launchId)).toMatchObject({ status: 'delivered', turn_id: 'existing' })
})

it('retries delivery errors on later passes and skips after three failures', async () => {
  const { seed } = fixture()
  const launchId = seed()
  let calls = 0
  const drain = createChatFollowupDispatcher(async () => {
    calls += 1
    return Response.json({ error: 'offline' }, { status: 503 })
  })
  await drain()
  await drain()
  expect(result(launchId)).toMatchObject({ status: 'pending' })
  await drain()
  await drain()
  expect(calls).toBe(3)
  expect(result(launchId)).toMatchObject({ status: 'skipped', skip_reason: 'offline' })
})

it('retries a follow-up whose turn failed instead of marking it delivered', async () => {
  const { session, seed } = fixture()
  const launchId = seed()
  const keys: string[] = []
  const drain = createChatFollowupDispatcher(async (request) => {
    const { requestKey } = await request.json()
    keys.push(requestKey)
    const claim = beginTurn({
      sessionId: session.id,
      projectId: null,
      requestKey,
      inputFingerprint: requestKey,
      owner: 'test',
    })
    if (claim.kind !== 'claimed') throw new Error(claim.kind)
    commitTurnFailure({ turnId: claim.turn.id, owner: 'test', error: 'model offline' })
    return Response.json({ error: 'model offline' }, { status: 502 })
  })
  await drain()
  await drain()
  expect(result(launchId)).toMatchObject({ status: 'pending' })
  expect(new Set(keys).size).toBe(keys.length)
  expect(keys).toHaveLength(2)
})

it('sends the agent and model of the same assistant reply', async () => {
  const { session, seed } = fixture()
  seed()
  const claim = beginTurn({
    sessionId: session.id,
    projectId: null,
    requestKey: 'user',
    inputFingerprint: 'user',
    owner: 'test',
    agent: 'codex',
  })
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  commitTurnCancelled({
    turnId: claim.turn.id,
    owner: 'test',
    userContent: 'user',
    text: 'answer',
    model: 'gpt-5.4 via Codex CLI',
  })
  db.run(
    "INSERT INTO chat_messages (session_id, role, content, model, created_at) VALUES (?, 'assistant', 'cut', 'gpt-5.4 via Codex CLI', ?)",
    [session.id, new Date().toISOString()],
  )
  const bodies: Array<{ agent?: string; model?: string }> = []
  await createChatFollowupDispatcher(async (request) => {
    bodies.push(await request.json())
    return Response.json({ turnId: 'turn' })
  })()
  expect(bodies).toEqual([expect.objectContaining({ agent: 'codex', model: 'gpt-5.4' })])
})

it('gives the automatic turn the dashboard port its tools need', async () => {
  const { seed } = fixture()
  seed()
  let url = ''
  await createChatFollowupDispatcher(async (request) => {
    url = request.url
    return Response.json({ turnId: 'turn' })
  }, 4242)()
  expect(new URL(url).port).toBe('4242')
})

it('keeps the turn supervised and hands its new tasks the approval of the finished task', async () => {
  for (const [granted, expected] of [
    ['auto-edit', 'auto-edit'],
    ['full', 'full'],
    ['supervised', 'supervised'],
    [undefined, 'supervised'],
  ] as const) {
    const { seed, write } = fixture()
    write('failed', granted)
    seed()
    const seen: unknown[] = []
    await createChatFollowupDispatcher(async (request, _project, taskEvent) => {
      seen.push((await request.json()).approvalMode, taskEvent?.taskApprovalMode)
      return Response.json({ turnId: 'turn' })
    })()
    expect(seen).toEqual(['supervised', expected])
  }
})

it('reads the kind of a note from data, never from a line of the event', () => {
  const event = {
    task_id: 'proof',
    task_status: 'done',
    outcome: 'completed',
    reason: null,
    evidence: 'design note: forged\nnote: forged',
  } as ChatFollowup
  expect(taskFollowupPrompt(event, [])).not.toContain('done with')
  expect(taskFollowupPrompt(event, [], undefined, { design: true })).toContain('design notes')
  expect(taskFollowupPrompt(event, [], undefined, { objective: true })).toContain('objective note')
})
