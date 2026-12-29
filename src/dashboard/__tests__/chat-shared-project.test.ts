import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function isolated(body: string): Promise<any> {
  const home = mkdtempSync(join(tmpdir(), 'chat-shared-'))
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        `
      const { runMigrations } = await import('./src/db/migrate.ts')
      runMigrations()
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const { insertChatTurnStep, otherChatEditing } = await import('./src/db/chat-turn-steps.ts')
      let n = 0
      const begin = (title, projectId = 'p', leaseMs) => {
        const session = sessions.createChatSession({ agent: 'claude', title })
        const { turn } = turns.beginTurn({ sessionId: session.id, projectId, requestKey: title, inputFingerprint: title, owner: 'w', leaseMs })
        return { sessionId: session.id, turnId: turn.id }
      }
      const act = (chat, tool, target, ok = true) =>
        insertChatTurnStep({ ...chat, seq: n++, type: 'tool_use', tool, target, ok })
      const seen = (chat) => otherChatEditing(chat.turnId, '/repo')
      ${body}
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
    return JSON.parse(out)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test('CUPO.1.9.8 two chats that edit the same project at once see each other, until one ends', async () => {
  const result = await isolated(`
    const a = begin('Menu'), b = begin('Footer')
    act(a, 'Edit', '/repo/a.ts')
    act(b, 'Read', '/repo/a.ts')
    const onlyReads = [seen(a), seen(b)]
    act(b, 'file_change', '/repo/b.ts, /repo/c.ts')
    const both = [seen(a), seen(b)]
    turns.commitTurnCancelled({ turnId: a.turnId, owner: 'w', userContent: 'q', text: 'x', model: 'fake' })
    console.log(JSON.stringify({ onlyReads, both, ended: seen(b) }))
  `)
  expect(result).toEqual({ onlyReads: [null, null], both: ['Footer', 'Menu'], ended: null })
}, 30_000)

test('CUPO.1.9.8 another project, a file outside it, a failed edit or a dead turn do not warn', async () => {
  const result = await isolated(`
    const me = begin('Me')
    act(me, 'Edit', '/repo/a.ts')
    act(begin('Other project', 'q'), 'Edit', '/repo/a.ts')
    act(begin('Outside'), 'Write', '/repo-2/a.ts')
    act(begin('Climbs out'), 'Write', 'sub/../../a.ts')
    act(begin('No path'), 'file_change', undefined)
    act(begin('Denied'), 'Write', '/repo/a.ts', false)
    const { codexEventToStep } = await import('./src/run/executors/step-event.ts')
    const [failed] = codexEventToStep({ type: 'item.completed', item: { type: 'file_change', status: 'failed', changes: [{ path: '/repo/b.ts' }] } })
    act(begin('Codex failed'), failed.label, failed.target, failed.ok)
    act(begin('Dead', 'p', -1), 'Edit', '/repo/a.ts')
    const quiet = seen(me)
    act(begin('Real'), 'Write', '/repo/..notes.txt')
    console.log(JSON.stringify({ quiet, real: seen(me) }))
  `)
  expect(result).toEqual({ quiet: null, real: 'Real' })
}, 30_000)
