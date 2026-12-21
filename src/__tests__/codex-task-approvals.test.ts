import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { runMigrations } from '../db/migrate.ts'
import { db } from '../db/sqlite.ts'
import {
  createApprovalRun,
  finishApprovalRun,
  pendingApprovals,
  resolveApproval,
} from '../run/approvals.ts'
import type { AgentIdleOptions } from '../run/executors/agent-idle.ts'
import { CodexAppServer } from '../run/executors/codex-app-server.ts'
import { codexTaskPermissionArgs } from '../run/executors/task-secret-paths.ts'

const ids: string[] = []
beforeAll(() => runMigrations())
afterAll(() => {
  for (const id of ids) db.run('DELETE FROM approval_runs WHERE id = ?', [id])
})
function fixture(
  die = false,
  requestBeforeStarted = false,
  mode: 'auto-edit' | 'supervised' = 'auto-edit',
  completeImmediately = false,
  idleOptions: AgentIdleOptions = { recoverMs: 2000 },
) {
  const id = randomUUID()
  ids.push(id)
  const adapter = createApprovalRun(id, 'task', null, mode)
  const child = new EventEmitter() as any
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => {
    child.emit('exit', 0, null)
    return true
  }
  const calls: any[] = []
  const responses: any[] = []
  const emit = (msg: unknown) => child.stdout.write(`${JSON.stringify(msg)}\n`)
  let buffer = ''
  child.stdin.on('data', (data: Buffer) => {
    buffer += String(data)
    for (;;) {
      const nl = buffer.indexOf('\n')
      if (nl < 0) break
      const req = JSON.parse(buffer.slice(0, nl))
      buffer = buffer.slice(nl + 1)
      calls.push(req)
      const reply = (result: unknown) => emit({ id: req.id, result })
      if (req.method === 'initialize') reply({})
      if (req.method === 'thread/start') reply({ thread: { id: 'thread' }, model: 'gpt-6-sol' })
      if (req.method === 'turn/start') {
        reply({ turn: { id: 'turn' } })
        if (completeImmediately) {
          queueMicrotask(() => {
            emit({
              method: 'thread/tokenUsage/updated',
              params: {
                threadId: 'thread',
                turnId: 'turn',
                tokenUsage: { last: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 2 } },
              },
            })
            emit({
              method: 'turn/completed',
              params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } },
            })
          })
          continue
        }
        queueMicrotask(() => {
          const itemStarted = {
            method: 'item/started',
            params: {
              threadId: 'thread',
              turnId: 'turn',
              item: {
                id: 'patch',
                type: 'fileChange',
                changes: [
                  {
                    path: '/tmp/edit.txt',
                    kind: { type: 'update', move_path: null },
                    diff: '-before\n+after',
                  },
                ],
              },
            },
          }
          const approvalRequest = {
            method: 'item/fileChange/requestApproval',
            id: 900,
            params: {
              threadId: 'thread',
              turnId: 'turn',
              itemId: 'patch',
              startedAtMs: 1,
              reason: null,
              grantRoot: null,
            },
          }
          if (requestBeforeStarted) emit(approvalRequest)
          if (requestBeforeStarted) emit(itemStarted)
          else {
            emit(itemStarted)
            emit(approvalRequest)
          }
        })
      }
      if (req.id === 900 && req.result) {
        responses.push(req)
        if (requestBeforeStarted) {
          emit({
            method: 'thread/tokenUsage/updated',
            params: {
              threadId: 'thread',
              turnId: 'turn',
              tokenUsage: { last: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 2 } },
            },
          })
          emit({
            method: 'turn/completed',
            params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } },
          })
          continue
        }
        emit({
          method: 'item/commandExecution/requestApproval',
          id: 901,
          params: {
            threadId: 'thread',
            turnId: 'turn',
            itemId: 'cmd',
            startedAtMs: 2,
            command: "/bin/zsh -lc 'git push origin main'",
            cwd: '/tmp',
            commandActions: [{ type: 'unknown', command: 'git push origin main' }],
            availableDecisions: ['accept', 'decline'],
          },
        })
        if (die) queueMicrotask(() => child.emit('exit', 1, null))
      }
      if (req.id === 901 && req.result) {
        responses.push(req)
        emit({
          method: 'thread/tokenUsage/updated',
          params: {
            threadId: 'thread',
            turnId: 'turn',
            tokenUsage: { last: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 2 } },
          },
        })
        emit({
          method: 'turn/completed',
          params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } },
        })
      }
    }
  })
  let serverArgs: string[] = []
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: { get: () => ({ threadId: null, contextHash: null }), set: () => {} },
    permissionArgs: codexTaskPermissionArgs(true),
    spawnProcess: (_binary, args) => {
      serverArgs = args
      return child
    },
  })
  const run = server
    .taskTurn({
      cwd: '/tmp',
      prompt: 'edit and mkdir',
      model: 'gpt-6-sol',
      idleOptions,
      approvals: adapter,
    })
    .finally(() => finishApprovalRun(id))
  return {
    id,
    run,
    calls,
    responses,
    get serverArgs() {
      return serverArgs
    },
  }
}

test('NORTE.2.6: Codex task survives five minutes waiting for approval', async () => {
  let now = 0
  let scheduledTimers = 0
  const scheduled = new Map<() => void, number>()
  const f = fixture(false, true, 'supervised', false, {
    clock: {
      now: () => now,
      schedule(callback, delay) {
        scheduledTimers++
        scheduled.set(callback, now + delay)
        return () => scheduled.delete(callback)
      },
    },
  })
  try {
    for (let i = 0; i < 100 && !pendingApprovals(f.id).length; i++) await Bun.sleep(5)
    const [pending] = pendingApprovals(f.id)
    expect(pending).toBeDefined()
    expect(scheduledTimers).toBeGreaterThan(0)
    expect(scheduled.size).toBe(0)
    now = 360_000
    for (const [callback, due] of scheduled) {
      if (due <= now && scheduled.delete(callback)) callback()
    }
    expect(resolveApproval(f.id, pending!.approvalId, 'approve')).toBeTruthy()
    await expect(f.run).resolves.toMatchObject({ inputTokens: 8 })
    expect(f.calls.some((request) => request.method === 'turn/interrupt')).toBe(false)
  } finally {
    finishApprovalRun(f.id)
    await f.run.catch(() => {})
  }
})

test('logs a file approval request that arrives before item/started', async () => {
  const f = fixture(false, true)
  const log = spyOn(console, 'error').mockImplementation(() => {})
  try {
    for (let i = 0; i < 800 && !pendingApprovals(f.id).length; i++)
      await new Promise((r) => setTimeout(r, 5))
    const requestLine = log.mock.calls
      .map(([line]) => String(line))
      .find((line) => line.startsWith('[codex-approval] {"event":"request"'))
    expect(requestLine).toBeDefined()
    expect(JSON.parse(requestLine!.replace('[codex-approval] ', ''))).toMatchObject({
      event: 'request',
      method: 'item/fileChange/requestApproval',
      itemId: 'patch',
      itemFound: false,
      kind: 'edit',
      files: [],
      withinProject: false,
      readOnly: false,
      changesInParams: false,
    })
    const pending = pendingApprovals(f.id)[0]!
    resolveApproval(f.id, pending.approvalId, 'reject')
    await f.run
  } finally {
    log.mockRestore()
  }
}, 8000)
for (const decision of ['approve', 'reject'] as const)
  test(`task app-server: automatic patch, command ${decision}, verified JSON-RPC reply`, async () => {
    const f = fixture()
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let i = 0; i < 800 && !pendingApprovals(f.id).length; i++)
        await new Promise((r) => setTimeout(r, 5))
      const pending = pendingApprovals(f.id)
      expect(pending).toHaveLength(1)
      expect(pending[0]!.kind).toBe('command')
      expect(pending[0]!.detail.command).toContain('git push origin main')
      const requestLine = log.mock.calls
        .map(([line]) => String(line))
        .find(
          (line) =>
            line.startsWith('[codex-approval] {"event":"request"') &&
            line.includes('item/commandExecution/requestApproval'),
        )
      expect(JSON.parse(requestLine!.replace('[codex-approval] ', ''))).toMatchObject({
        command: "/bin/zsh -lc 'git push origin main'",
        commandActions: ['unknown'],
        availableDecisions: ['accept', 'decline'],
      })
      resolveApproval(f.id, pending[0]!.approvalId, decision)
      const outcome = await f.run
      expect(outcome.inputTokens).toBe(8)
      expect(f.responses.map((r) => r.result.decision)).toEqual([
        'accept',
        decision === 'approve' ? 'accept' : 'decline',
      ])
      expect(f.calls.find((r) => r.method === 'thread/start').params).toMatchObject({
        approvalPolicy: 'on-request',
      })
      expect(f.calls.find((r) => r.method === 'turn/start').params.approvalPolicy).toBe(
        'on-request',
      )
      expect(pendingApprovals(f.id)).toEqual([])
    } finally {
      log.mockRestore()
    }
  }, 8000)
for (const mode of ['auto-edit', 'supervised'] as const) {
  test(`task app-server sends ${mode} approval policy to thread/start and turn/start`, async () => {
    const f = fixture(false, false, mode, true)
    await f.run
    const policy = mode === 'auto-edit' ? 'on-request' : 'untrusted'
    expect(f.calls.find((r) => r.method === 'thread/start').params.approvalPolicy).toBe(policy)
    expect(f.calls.find((r) => r.method === 'turn/start').params.approvalPolicy).toBe(policy)
    expect(f.serverArgs[0]).toBe('app-server')
    expect(f.serverArgs).toContain('default_permissions="orchestos"')
    expect(f.serverArgs.find((arg) => arg.startsWith('permissions.orchestos='))).toContain(
      '"~/.codex/auth.json"="deny"',
    )
    expect(f.calls.find((r) => r.method === 'thread/start').params).not.toHaveProperty('sandbox')
    expect(f.calls.find((r) => r.method === 'turn/start').params).not.toHaveProperty(
      'sandboxPolicy',
    )
  })
}

test('CLI exits with a pending action: turn rejects and pending resolves reject', async () => {
  const f = fixture(true)
  await expect(f.run).rejects.toThrow('app-server exited')
  expect(pendingApprovals(f.id)).toEqual([])
  expect(
    db
      .query<{ decision: string }, [string]>(
        "SELECT decision FROM action_approvals WHERE run_id = ? AND decision = 'reject'",
      )
      .all(f.id),
  ).toHaveLength(1)
})
