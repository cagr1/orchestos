import { describe, expect, it } from 'bun:test'
import { createDashboardBuildHandler } from '../handlers/dashboard-build.ts'

const FETCH = 'git fetch --quiet origin master'
const PULL = 'git pull --ff-only origin master'
const INSTALL = `${process.execPath} install`
const BUILD = `${process.execPath} run build:app`

function fixture() {
  const state = {
    head: 'current' as string | null,
    branch: 'master',
    behind: '2' as string | null,
    ahead: '0',
    log: 'def5678\tNewer commit\nabc1234\tOlder commit',
    lock: 'old lock',
    chat: false,
    task: false,
    now: Date.parse('2026-12-16T00:00:00Z'),
  }
  const operations: string[] = []
  const stopped = Promise.withResolvers<void>()
  const run = new Map<string, () => void | Promise<void>>()
  const handler = createDashboardBuildHandler('/fake/orchestos', {
    now: () => state.now,
    hasActiveChatTurns: () => state.chat,
    hasActiveTaskRuns: () => state.task,
    async launchRestart() {
      operations.push('restart')
      await run.get('restart')?.()
      return { log: '/fake/.orchestos/dashboard.log', cancel: () => operations.push('cancel') }
    },
    shutdown() {
      operations.push('shutdown')
      stopped.resolve()
    },
    probe: {
      readGit(root, args) {
        expect(root).toBe('/fake/orchestos')
        switch (args.join(' ')) {
          case 'rev-parse HEAD':
            return state.head
          case 'rev-parse --abbrev-ref HEAD':
            return state.branch
          case 'rev-parse --verify HEAD:bun.lock':
            return state.lock
          case 'rev-list --count HEAD..origin/master':
            return state.behind
          case 'rev-list --count origin/master..HEAD':
            return state.ahead
          case 'log -10 --format=%h%x09%s HEAD..origin/master':
            return state.log
          default:
            throw new Error(`Unexpected git command: ${args.join(' ')}`)
        }
      },
      async run(root, args, timeout) {
        expect(root).toBe('/fake/orchestos')
        const command = args.join(' ')
        // Ningún subproceso corre sin límite: uno colgado bloquearía los reintentos.
        expect(timeout).toBe(command === FETCH ? 20_000 : command === PULL ? 60_000 : 300_000)
        operations.push(command)
        await run.get(command)?.()
      },
    },
  })
  return { state, handler, run, operations, stopped: stopped.promise }
}

describe('dashboard build metadata', () => {
  it('preserves the start commit and time and returns the newest upstream commits first', async () => {
    const { handler, state } = fixture()
    const initial = await (await handler.get()).json()
    expect(initial).toEqual({
      startedAt: new Date(state.now).toISOString(),
      startCommit: 'current',
      headCommit: 'current',
      behind: 2,
      commits: [
        { hash: 'def5678', subject: 'Newer commit' },
        { hash: 'abc1234', subject: 'Older commit' },
      ],
      update: { safe: true },
    })
    state.head = 'new'
    state.behind = '0'
    expect(await (await handler.get()).json()).toEqual({
      ...initial,
      headCommit: 'new',
      behind: 0,
      commits: [],
    })
  })

  it('throttles concurrent and failed fetches and preserves the last comparison on failure', async () => {
    const { handler, state, operations, run } = fixture()
    const startup = handler.start()
    const [initial] = await Promise.all([handler.get(), handler.get(), startup])
    const data = await initial.json()
    expect(operations).toEqual([FETCH])
    state.now += 599_999
    await handler.get()
    expect(operations).toEqual([FETCH])
    state.now++
    run.set(FETCH, () => {
      throw new Error('origin unreachable')
    })
    state.behind = null
    expect(await (await handler.get()).json()).toEqual({
      ...data,
      fetchError: 'origin unreachable',
    })
    await handler.get()
    expect(operations).toEqual([FETCH, FETCH])
    run.delete(FETCH)
    state.behind = '0'
    state.now += 600_000
    expect(await (await handler.get()).json()).toEqual({ ...data, behind: 0, commits: [] })
    expect(operations).toEqual([FETCH, FETCH, FETCH])
  })

  it('returns null commits and blocks the update without a git checkout', async () => {
    const handler = createDashboardBuildHandler('/fake/orchestos', {
      hasActiveChatTurns: () => false,
      hasActiveTaskRuns: () => false,
      launchRestart: async () => ({ log: '/unused.log', cancel: () => {} }),
      shutdown: () => {},
      probe: { readGit: () => null, run: async () => {} },
    })
    expect(await (await handler.get()).json()).toEqual({
      startedAt: expect.any(String),
      startCommit: null,
      headCommit: null,
      behind: 0,
      commits: [],
      update: { safe: false, reason: 'Switch to master to update.' },
    })
  })

  it.each([
    [{ branch: 'feature' }, 'Switch to master to update.'],
    [{ ahead: '1' }, 'Local commits are absent from origin/master.'],
    [{ chat: true }, 'A chat turn is active.'],
    [{ task: true }, 'A task run is active.'],
    [{ behind: null }, 'Could not compare with origin/master.'],
  ] as const)('reports and enforces the unsafe state %j', async (change, reason) => {
    const { handler, operations, state } = fixture()
    Object.assign(state, change)
    const response = await handler.get()
    expect((await response.json()).update).toEqual({ safe: false, reason })
    const attempt = await handler.post()
    expect(attempt.status).toBe(409)
    expect(await attempt.json()).toEqual({ error: reason })
    expect(operations).toEqual([FETCH])
  })

  it('localizes the update reason', async () => {
    const { handler, state } = fixture()
    state.chat = true
    expect((await (await handler.get('es')).json()).update.reason).toBe(
      'Hay un turno de chat activo.',
    )
  })
})

describe('POST dashboard update', () => {
  it('rejects parallel POSTs and launches the restart after pull, install and build', async () => {
    const { handler, operations, run, state, stopped } = fixture()
    const entered = Promise.withResolvers<void>()
    const build = Promise.withResolvers<void>()
    run.set(PULL, () => {
      state.lock = 'new lock'
      state.behind = '0'
    })
    run.set(BUILD, () => {
      entered.resolve()
      return build.promise
    })
    const first = handler.post()
    await entered.promise
    expect((await handler.post()).status).toBe(409)
    expect(operations).toEqual([FETCH, PULL, INSTALL, BUILD])
    build.resolve()
    const accepted = await first
    expect(accepted.status).toBe(202)
    expect(await accepted.json()).toEqual({
      startedAt: new Date(state.now).toISOString(),
      log: '/fake/.orchestos/dashboard.log',
    })
    expect((await handler.post()).status).toBe(409)
    await stopped
    expect(operations).toEqual([FETCH, PULL, INSTALL, BUILD, 'restart', 'shutdown'])
  })

  it('skips install when the pull leaves bun.lock unchanged', async () => {
    const { handler, operations } = fixture()
    expect((await handler.post()).status).toBe(202)
    expect(operations).toEqual([FETCH, PULL, BUILD, 'restart'])
  })

  it('builds and restarts an old in-memory build without a pull', async () => {
    const { handler, operations, state } = fixture()
    state.behind = '0'
    state.head = 'new'
    expect((await handler.post()).status).toBe(202)
    expect(operations).toEqual([FETCH, BUILD, 'restart'])
  })

  it('does not rebuild an up-to-date dashboard', async () => {
    const { handler, operations, state } = fixture()
    state.behind = '0'
    expect((await handler.post()).status).toBe(409)
    expect(operations).toEqual([FETCH])
  })

  it.each([PULL, BUILD])('returns the error from %s and allows retry', async (command) => {
    const { handler, operations, run } = fixture()
    const error = 'error: local changes would be overwritten\nAborting\n'
    run.set(command, () => {
      throw new Error(error)
    })
    const result = await handler.post()
    expect(result.status).toBe(500)
    expect(await result.json()).toEqual({ error: error.trim() })
    expect(operations.at(-1)).toBe(command)
    expect(operations).not.toContain('restart')
    run.delete(command)
    expect((await handler.post()).status).toBe(202)
  })

  it('does not restart while work that began during the build is active', async () => {
    const { handler, operations, run, state } = fixture()
    run.set(BUILD, () => {
      state.task = true
    })
    expect((await handler.post()).status).toBe(409)
    expect(operations).toEqual([FETCH, PULL, BUILD])
  })

  it('USO.108 qa: a retry after a failed install installs again', async () => {
    const { handler, operations, run, state } = fixture()
    run.set(PULL, () => {
      state.lock = 'new lock'
      state.behind = '0'
      state.head = 'pulled'
    })
    run.set(INSTALL, () => {
      throw new Error('install failed')
    })
    expect((await handler.post()).status).toBe(500)
    run.delete(INSTALL)
    expect((await handler.post()).status).toBe(202)
    expect(operations.filter((operation) => operation === INSTALL)).toHaveLength(2)
  })

  it('USO.108 qa: a chat turn that starts while the replacement launches cancels the restart', async () => {
    const { handler, operations, run, state } = fixture()
    run.set('restart', () => {
      state.chat = true
    })
    expect((await handler.post()).status).toBe(409)
    expect(operations).toContain('cancel')
    expect(operations).not.toContain('shutdown')
  })

  it('USO.108 qa: credentials in remote URLs never reach the UI', async () => {
    const { handler, run } = fixture()
    const secret = 'https://user:fake-password@repo.invalid/a'
    run.set(FETCH, () => {
      throw new Error(`fatal: unable to access '${secret}'`)
    })
    expect(JSON.stringify(await (await handler.get()).json())).not.toContain('fake-password')
    run.set(PULL, () => {
      throw new Error(`fatal: unable to access '${secret}'`)
    })
    expect(JSON.stringify(await (await handler.post()).json())).not.toContain('fake-password')
  })
})
