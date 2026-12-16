import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The isolated child may have a cold Bun transpilation cache in CI.
const ISOLATED_TIMEOUT_MS = 30_000

test(
  'USO.96: a resumed Claude turn resends only what changed, with the new commits',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'chat-context-delta-'))
    try {
      const child = Bun.spawn(
        [
          process.execPath,
          '-e',
          `
        const { runMigrations } = await import('./src/db/migrate.ts')
        runMigrations()
        const sessions = await import('./src/db/chat-sessions.ts')
        const { db } = await import('./src/db/sqlite.ts')
        const { cliChatAdapterFor } = await import('./src/run/executors/chat-adapters.ts')
        const { ClaudeSessionNotFoundError } = await import('./src/run/executors/external.ts')
        const session = sessions.createChatSession({ agent: 'claude' })
        const adapter = cliChatAdapterFor('claude')
        const system = (status) => ['Assistant.', '', 'Important: read files.', '', 'Project state:', 'Tasks (1 total):', '  - T1 [' + status + ']: a', '', 'Memory (1 entries):', '  - [project] stack: bun'].join('\\n')
        let head = 'h1'
        let worktree = {}
        const modified = (stamp) => ['.M', '', stamp].join(String.fromCharCode(0))
        let expire = false
        let cancel
        const calls = []
        const base = { cwd: '/current', projectRoot: '/project', message: 'question', timeout: 1000, model: 'fake', hasProjectContext: true, sessionId: session.id, transcript: '', imagePaths: [], onStep() {}, onText() {}, deps: {
          git: { head: (cwd) => cwd === '/project' ? head : null, commitsSince: (cwd, from) => from === 'h1' && cwd === '/project' ? ['h2 fix: tasks'] : [], worktree: () => worktree, recentCommits: () => [] },
          claude: async (...args) => {
            calls.push(args[2])
            if (expire) {
              expire = false
              throw new ClaudeSessionNotFoundError('expired')
            }
            if (cancel) cancel.abort()
            return { text: 'answer', sessionId: 'native', inputTokens: 0, outputTokens: 0, model: 'fake' }
          },
        } }
        const first = await adapter.runTurn({ ...base, system: system('pending'), historyLength: 0 })
        first.afterSuccess()
        head = 'h2'
        worktree = { 'one.txt': modified('1:1') }
        const second = await adapter.runTurn({ ...base, system: system('done'), historyLength: 2 })
        second.afterSuccess()
        const saved = sessions.getChatContextState(session.id)
        worktree = { 'one.txt': modified('2:2') }
        cancel = new AbortController()
        const stopped = await adapter.runTurn({ ...base, signal: cancel.signal, system: system('done'), historyLength: 4 })
        stopped.afterSuccess()
        const afterStop = sessions.getChatContextState(session.id)
        cancel = undefined
        const retry = await adapter.runTurn({ ...base, transcript: 'Earlier turns\\n', system: system('done'), historyLength: 4 })
        retry.afterSuccess()
        const identical = await adapter.runTurn({ ...base, system: system('done'), historyLength: 6 })
        identical.afterSuccess()
        worktree = { 'one.txt': modified('3:3') }
        expire = true
        const expired = await adapter.runTurn({ ...base, system: system('done'), historyLength: 8 })
        expired.afterSuccess()
        db.run('UPDATE chat_sessions SET last_context_worktree = ? WHERE id = ?', ['{bad JSON', session.id])
        const invalid = sessions.getChatContextState(session.id)
        sessions.setChatContextState(session.id, { ...invalid, worktree: { ['__proto__']: modified('4:4') } })
        const specialName = Object.keys(sessions.getChatContextState(session.id).worktree)
        console.log(JSON.stringify({ calls, saved, afterStop, invalid, specialName }))
        db.close()
      `,
        ],
        { env: { ...process.env, ORCHESTOS_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
      )
      const [code, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(code, err).toBe(0)
      const result = JSON.parse(out)
      expect(result.calls[0]).toBe('question')
      const update = result.calls[1] as string
      expect(update).toStartWith('<orchestos-context-update>\nLast turn: under 1 min ago\n')
      expect(update).toContain('Git since last turn:\n  h2 fix: tasks')
      expect(update).toContain('Uncommitted changes since last turn:\n  modified: one.txt')
      expect(update).toContain('Tasks (1 total):\n  - T1 [done]: a')
      expect(update).not.toContain('Important: read files.')
      expect(update).not.toContain('Memory (')
      expect(update).toEndWith('</orchestos-context-update>\n\nquestion')
      expect(result.saved).toMatchObject({ head: 'h2' })
      expect(result.saved.system).toContain('T1 [done]')
      expect(result.afterStop).toEqual(result.saved)
      expect(result.calls[2]).toContain(
        'Last turn: under 1 min ago\nUncommitted changes since last turn:\n  changed again: one.txt',
      )
      expect(result.calls[3]).toBe(
        '<orchestos-context-update>\nUncommitted changes since last turn:\n  changed again: one.txt\n</orchestos-context-update>\n\nEarlier turns\nquestion',
      )
      expect(result.calls[4]).toBe('question')
      expect(result.calls[6]).toBe(
        '<orchestos-context-update>\nUncommitted changes since last turn:\n  changed again: one.txt\n</orchestos-context-update>\n\nquestion',
      )
      expect(result.invalid.worktree).toBeNull()
      expect(result.specialName).toEqual(['__proto__'])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
  ISOLATED_TIMEOUT_MS,
)

test(
  'USO.96: chat memory leaves out task/* entries',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'chat-memory-'))
    try {
      const child = Bun.spawn(
        [
          process.execPath,
          '-e',
          `
        const { runMigrations } = await import('./src/db/migrate.ts')
        runMigrations()
        const { db } = await import('./src/db/sqlite.ts')
        const { upsertMemory } = await import('./src/db/memory.ts')
        const { chatMemoryRows } = await import('./src/dashboard/handlers/chat.ts')
        db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', ['p', '/p', '{}', '', 'now'])
        upsertMemory('p', 'task/T-1', 'run failed', 'project')
        upsertMemory('p', 'stack', 'bun', 'project')
        console.log(JSON.stringify({ project: chatMemoryRows('p').map((r) => r.topic_key), all: chatMemoryRows(null).map((r) => r.topic_key) }))
        db.close()
      `,
        ],
        { env: { ...process.env, ORCHESTOS_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
      )
      const [code, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(code, err).toBe(0)
      expect(JSON.parse(out.trim().split('\n').at(-1)!)).toEqual({
        project: ['stack'],
        all: ['stack'],
      })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
  ISOLATED_TIMEOUT_MS,
)
