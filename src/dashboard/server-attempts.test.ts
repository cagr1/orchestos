import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as chatTurns from '../db/chat-turns.ts'
import * as projects from '../db/projects.ts'
import * as attempts from '../run/attempts.ts'
import * as taskRuns from './handlers/task-run-reconcile.ts'
import { startServer } from './server.ts'

test('startup reconciles before pruning and isolates each project cleanup failure', () => {
  const home = mkdtempSync(join(tmpdir(), 'uso703-startup-'))
  const previousHome = process.env.ORCHESTOS_HOME
  const previousUsage = process.env.ORCHESTOS_CLAUDE_USAGE_LIVE
  process.env.ORCHESTOS_HOME = home
  process.env.ORCHESTOS_CLAUDE_USAGE_LIVE = '0'
  const calls: string[] = []
  const chat = spyOn(chatTurns, 'reconcileChatTurns').mockImplementation(() => {
    calls.push('chat')
    return 0
  })
  const runs = spyOn(taskRuns, 'reconcileTaskRuns').mockImplementation(() => {
    calls.push('runs')
    return { stop() {} }
  })
  const list = spyOn(projects, 'listProjects').mockReturnValue([
    { id: 'first', path: join(home, 'first') },
    { id: 'second', path: join(home, 'second') },
  ] as ReturnType<typeof projects.listProjects>)
  const prune = spyOn(attempts, 'pruneAttempts').mockImplementation((root) => {
    calls.push(root)
    if (root === join(home, 'first')) throw new Error('cleanup failed')
  })
  const error = spyOn(console, 'error').mockImplementation(() => {})
  let server: ReturnType<typeof startServer>['server']
  try {
    server = startServer(0).server
    expect(calls).toEqual(['chat', 'runs', join(home, 'first'), join(home, 'second')])
    expect(error).toHaveBeenCalledWith(
      `[dashboard] Could not prune attempts for ${join(home, 'first')}`,
      expect.any(Error),
    )
  } finally {
    server?.stop(true)
    chat.mockRestore()
    runs.mockRestore()
    list.mockRestore()
    prune.mockRestore()
    error.mockRestore()
    if (previousHome === undefined) delete process.env.ORCHESTOS_HOME
    else process.env.ORCHESTOS_HOME = previousHome
    if (previousUsage === undefined) delete process.env.ORCHESTOS_CLAUDE_USAGE_LIVE
    else process.env.ORCHESTOS_CLAUDE_USAGE_LIVE = previousUsage
    rmSync(home, { recursive: true, force: true })
  }
})
