import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatSession, updateChatSession } from '../../db/chat-sessions.ts'
import { beginTurn } from '../../db/chat-turns.ts'
import { listProjects, upsertProject } from '../../db/projects.ts'
import { db } from '../../db/sqlite.ts'
import { grantVerification, handleApiVerification, offersVerification } from './verification.ts'

const root = mkdtempSync(join(tmpdir(), 'orchestos-verification-api-'))
writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'echo ok' } }))
afterAll(() => rmSync(root, { recursive: true, force: true }))

upsertProject(
  root,
  {
    manifest: {},
    languages: [],
    conventions: {},
    commands: [],
  } as unknown as Parameters<typeof upsertProject>[1],
  '',
)
const project = { id: listProjects().find((row) => row.path.endsWith(root))?.id as string, root }
const noSandbox = { sandboxAvailable: () => false }

function turn(mode: 'code' | 'chat' = 'code') {
  const session = createChatSession({ projectId: project.id, agent: 'claude', mode })
  const claim = beginTurn({
    sessionId: session.id,
    projectId: project.id,
    requestKey: 'one',
    inputFingerprint: 'one',
    owner: 'test',
    userContent: 'verify',
  })
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  return { sessionId: session.id, turnId: claim.turn.id }
}

async function call(body: unknown, scope = project, options = noSandbox) {
  const response = await handleApiVerification(
    new Request('http://127.0.0.1/api/verification', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    scope,
    options,
  )
  return { status: response.status, text: await response.text() }
}

const grant = (ids: { sessionId: string; turnId: string }, signal = new AbortController().signal) =>
  grantVerification({ ...ids, projectId: project.id, root, signal })

test('solo el turno Dev concedido, en su proyecto, llega al aislamiento', async () => {
  const ids = turn()
  const body = { check: 'test', sessionId: ids.sessionId }
  expect(await call(body)).toMatchObject({ status: 403 })
  const revoke = grant(ids)
  // Autorizado: lo que falla ya es el aislamiento inyectado.
  expect(await call(body)).toMatchObject({ status: 422 })
  const other = await call(body, { id: 'other-project', root })
  expect(other.text).toContain('another project')
  expect((await call(body, { id: project.id, root: tmpdir() })).status).toBe(403)
  revoke()
  expect((await call(body)).status).toBe(403)
})

test('una sesión fuera de Dev o un turno detenido se deniegan', async () => {
  const chat = turn('chat')
  grant(chat)
  expect((await call({ check: 'test', sessionId: chat.sessionId })).text).toContain('not in Dev')
  const stopped = turn()
  const controller = new AbortController()
  grant(stopped, controller.signal)
  controller.abort()
  expect((await call({ check: 'test', sessionId: stopped.sessionId })).text).toContain('ended')
})

test('la petición no admite órdenes, rutas ni flags', async () => {
  const ids = turn()
  grant(ids)
  for (const body of [
    { check: 'echo pwned', sessionId: ids.sessionId },
    { check: 'test', sessionId: ids.sessionId, command: 'echo pwned' },
    { check: 'test', sessionId: ids.sessionId, root: '/' },
  ])
    expect((await call(body)).status).toBe(400)
})

test('se ofrece solo en Dev con canEdit; Chat queda fuera', () => {
  const dev = {
    sessionMode: 'code',
    canEdit: true,
    cliAdapter: true,
    previewOffered: true,
    turnId: 't',
  }
  expect(offersVerification(dev)).toBe(true)
  expect(offersVerification({ ...dev, canEdit: false })).toBe(false)
  expect(offersVerification({ ...dev, sessionMode: 'chat' })).toBe(false)
  expect(offersVerification({ ...dev, turnId: undefined })).toBe(false)
})

test('un turno vencido aunque siga pendiente se deniega', async () => {
  const ids = turn()
  grant(ids)
  db.run('UPDATE chat_turns SET owner_expires_at = ? WHERE id = ?', [
    new Date(Date.now() - 1000).toISOString(),
    ids.turnId,
  ])
  const out = await call({ check: 'test', sessionId: ids.sessionId })
  expect(out.status).toBe(403)
  expect(out.text).toContain('ended')
})

test('pasar a Chat durante la verificación la invalida', async () => {
  const ids = turn()
  grant(ids)
  const switchToChat = {
    sandboxAvailable: () => {
      updateChatSession(ids.sessionId, { mode: 'chat' })
      return false
    },
  }
  const out = await call({ check: 'test', sessionId: ids.sessionId }, project, switchToChat)
  expect(out.status).toBe(403)
  expect(out.text).toContain('not in Dev')
})

test('un turno pendiente sin vencimiento válido se deniega', async () => {
  for (const value of [null, 'not-a-date']) {
    const ids = turn()
    grant(ids)
    db.run('UPDATE chat_turns SET owner_expires_at = ? WHERE id = ?', [value, ids.turnId])
    expect((await call({ check: 'test', sessionId: ids.sessionId })).status).toBe(403)
  }
})
