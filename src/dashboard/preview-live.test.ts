import { describe, expect, test } from 'bun:test'
import { createChatSession } from '../db/chat-sessions.ts'
import { db } from '../db/sqlite.ts'
import { loadOrCreateDashboardToken } from './auth-token.ts'
import { type LiveSocket, MAX_LIVE_FRAME_BYTES, PreviewLiveRegistry } from './preview-live.ts'
import { startServer } from './server.ts'

function socket() {
  const sent: (string | number[])[] = []
  let closed = false
  return {
    sent,
    get closed() {
      return closed
    },
    send(data: string | Uint8Array) {
      sent.push(typeof data === 'string' ? data : [...data])
    },
    close() {
      closed = true
    },
  } satisfies LiveSocket & { sent: unknown[]; closed: boolean }
}

const watching = (value: boolean) => JSON.stringify({ watching: value })

describe('PreviewLiveRegistry', () => {
  test('turns watching on with the first viewer and off with the last', () => {
    const registry = new PreviewLiveRegistry()
    const [source, first, second] = [socket(), socket(), socket()]
    registry.join('p', 's', 'source', source)
    expect(source.sent).toEqual([])
    registry.join('p', 's', 'viewer', first)
    registry.join('p', 's', 'viewer', second)
    registry.leave('p', 's', first)
    expect(source.sent).toEqual([watching(true)])
    registry.leave('p', 's', second)
    expect(source.sent).toEqual([watching(true), watching(false)])
  })

  test('gives a late viewer the address and only the last frame, and nothing to others', () => {
    const registry = new PreviewLiveRegistry()
    const [source, first, late, otherSession, otherProject] = [
      socket(),
      socket(),
      socket(),
      socket(),
      socket(),
    ]
    registry.join('p', 's', 'viewer', first)
    registry.join('p', 'other', 'viewer', otherSession)
    registry.join('other', 's', 'viewer', otherProject)
    registry.join('p', 's', 'source', source)
    expect(source.sent).toEqual([watching(true)])
    const url = JSON.stringify({ url: 'http://localhost:3000/' })
    registry.publish('p', 's', source, url)
    registry.publish('p', 's', source, new Uint8Array([1]))
    registry.publish('p', 's', source, new Uint8Array([2]))
    registry.publish('p', 's', source, new Uint8Array(MAX_LIVE_FRAME_BYTES + 1))
    registry.publish('p', 's', first, new Uint8Array([9]))
    registry.join('p', 's', 'viewer', late)
    expect(late.sent).toEqual([url, [2]])
    expect(first.sent).toEqual([url, [1], [2]])
    expect(otherSession.sent).toEqual([])
    expect(otherProject.sent).toEqual([])
  })

  test('replaces the source and reports when it drops', () => {
    const registry = new PreviewLiveRegistry()
    const [old, next, viewer] = [socket(), socket(), socket()]
    registry.join('p', 's', 'source', old)
    registry.join('p', 's', 'viewer', viewer)
    registry.join('p', 's', 'source', next)
    expect(old.closed).toBe(true)
    expect(next.sent).toEqual([watching(true)])
    registry.publish('p', 's', old, new Uint8Array([1]))
    registry.leave('p', 's', old)
    registry.publish('p', 's', next, new Uint8Array([2]))
    registry.leave('p', 's', next)
    const gone = JSON.stringify({ live: false })
    expect(viewer.sent).toEqual([gone, [2], gone])
  })
})

test('preview-live refuses a missing token, a foreign session and a page posing as source', async () => {
  const now = new Date().toISOString()
  db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', [
    'uso66',
    '/tmp/uso66',
    '{}',
    '',
    now,
  ])
  const { id } = createChatSession({ projectId: 'uso66', agent: 'claude' })
  const { server } = startServer(0)
  try {
    const host = `127.0.0.1:${server.port}`
    const origin = `http://${host}`
    const dashboardAuth = loadOrCreateDashboardToken()
    const status = async (query: string, headers: Record<string, string> = {}) =>
      (await fetch(`${origin}/api/preview-live?${query}`, { headers })).status
    const source = `role=source&session=${id}`
    const viewer = `role=viewer&session=${id}&project=uso66`
    const project = { 'x-orchestos-project-id': 'uso66' }
    expect(await status(source, project)).toBe(401)
    expect(await status(viewer, { origin })).toBe(401)
    expect(await status(viewer, { 'x-orchestos-token': dashboardAuth })).toBe(403)
    expect(await status(source, { ...project, 'x-orchestos-token': dashboardAuth, origin })).toBe(
      403,
    )
    expect(await status(`${source}&t=${dashboardAuth}`, project)).toBe(401)
    expect(
      await status(source, {
        'x-orchestos-token': dashboardAuth,
        'x-orchestos-project-id': 'other',
      }),
    ).toBe(404)
  } finally {
    server.stop(true)
    db.run('DELETE FROM chat_sessions WHERE id = ?', [id])
    db.run('DELETE FROM projects WHERE id = ?', ['uso66'])
  }
})
