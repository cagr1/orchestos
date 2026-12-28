import { Database } from 'bun:sqlite'
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beginTurnCheckpoint, sessionTurnChanges } from '../../chat/turn-checkpoints.ts'
import { createChatSession } from '../../db/chat-sessions.ts'
import { beginTurn } from '../../db/chat-turns.ts'
import { FUTURE_MIGRATIONS } from '../../db/migrate.ts'
import { getProject, purgeProject, upsertProject } from '../../db/projects.ts'
import {
  chatApprovalTaskId,
  createApprovalRun,
  pendingApprovals,
  resolveApproval,
} from '../../run/approvals.ts'
import { handleApiCheckResult } from './check-result.ts'
import { grantVerification, handleApiVerification, offersCheckResult } from './verification.ts'

// Cada foto son varios procesos git.
setDefaultTimeout(60_000)

const roots: string[] = []
afterAll(() => {
  for (const root of roots) {
    const project = getProject(root)
    if (project) purgeProject(project.id)
    rmSync(root, { recursive: true, force: true })
  }
})

const FILES = {
  'ok.js': 'process.exit(0)\n',
  'fail.js': 'console.error("boom"); process.exit(3)\n',
  'cache.js': 'require("node:fs").writeFileSync("cache.pyc", "x")\n',
  'mark.js': 'require("node:fs").writeFileSync("ran.txt", "x")\n',
  'slow.js':
    'require("node:fs").writeFileSync("pid.txt", String(process.pid)); setTimeout(() => {}, 60000)\n',
}

async function turn(approval?: 'auto-edit', offered = true) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orchestos-check-')))
  roots.push(root)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd: root, stdio: 'pipe' },
    )
  git('init', '-q')
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(root, name), text)
  git('add', '-A')
  git('commit', '-qm', 'base')
  upsertProject(
    root,
    { manifest: {}, languages: [], conventions: {}, commands: [] } as unknown as Parameters<
      typeof upsertProject
    >[1],
    '',
  )
  const projectId = getProject(root)?.id as string
  const session = createChatSession({ projectId, agent: 'claude', mode: 'code' })
  const claim = beginTurn({
    sessionId: session.id,
    projectId,
    requestKey: randomUUID(),
    inputFingerprint: 'one',
    owner: 'test',
    userContent: 'check',
  })
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  const turnId = claim.turn.id
  const checkpoint = await beginTurnCheckpoint({ turnId, projectId, root, check: offered })
  writeFileSync(join(root, 'changed.txt'), 'by the reply\n')
  const stop = new AbortController()
  grantVerification({
    sessionId: session.id,
    projectId,
    root,
    turnId,
    signal: stop.signal,
    tool: 'check_result',
    approval,
  })
  const project = { id: projectId, root }
  const request = (body: unknown) =>
    new Request('http://127.0.0.1/api/check-result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return {
    root,
    stop,
    turnId,
    project,
    sessionId: session.id,
    async call(command: string, scope = project, options: { timeoutMs?: number } = {}) {
      const response = await handleApiCheckResult(
        request({ command, sessionId: session.id }),
        scope,
        options,
      )
      return { status: response.status, text: await response.text() }
    },
    verify: () => handleApiVerification(request({ check: 'test', sessionId: session.id }), project),
    async check() {
      await checkpoint?.finish()
      return sessionTurnChanges(session.id).get(turnId)?.check
    },
  }
}

test('código 0 es passed, otro es failed, y sin llamada queda unverified', async () => {
  const passed = await turn()
  expect((await passed.call('bun ok.js')).status).toBe(200)
  expect(await passed.check()).toMatchObject({ state: 'passed', command: 'bun ok.js' })

  const failed = await turn()
  expect((await failed.call('bun fail.js')).text).toContain('exited with code 3')
  expect(await failed.check()).toMatchObject({ state: 'failed', output: 'boom\n' })

  expect(await (await turn()).check()).toEqual({ state: 'unverified' })
  expect(await (await turn(undefined, false)).check()).toBeUndefined()
})

test('cambiar un archivo después de la prueba la invalida; generar en la prueba no', async () => {
  const edited = await turn()
  await edited.call('bun ok.js')
  writeFileSync(join(edited.root, 'changed.txt'), 'edited later\n')
  expect(await edited.check()).toMatchObject({ state: 'unverified', reason: 'changed afterwards' })

  const generated = await turn()
  await generated.call('bun cache.js')
  expect(await generated.check()).toMatchObject({ state: 'passed' })
})

test('programa ausente y tiempo agotado quedan unverified', async () => {
  const absent = await turn()
  await absent.call('orchestos-no-such-program')
  expect(await absent.check()).toMatchObject({
    state: 'unverified',
    reason: expect.stringContaining('orchestos-no-such-program'),
  })

  const slow = await turn()
  await slow.call('bun slow.js', slow.project, { timeoutMs: 1500 })
  expect(await slow.check()).toMatchObject({ state: 'unverified', reason: 'timed out' })
})

test('parar el turno mata el proceso', async () => {
  const slow = await turn()
  const running = slow.call('bun slow.js')
  const pidFile = join(slow.root, 'pid.txt')
  while (!existsSync(pidFile)) await Bun.sleep(20)
  await Bun.sleep(100)
  const pid = Number(await Bun.file(pidFile).text())
  slow.stop.abort()
  expect((await running).status).toBe(403)
  expect(() => process.kill(pid, 0)).toThrow()
})

test('sin turno vivo, con otro proyecto o con una tubería no se ejecuta nada', async () => {
  const t = await turn()
  const ran = () => existsSync(join(t.root, 'ran.txt'))
  expect((await t.call('bun mark.js', { id: 'other', root: t.root })).text).toContain(
    'another project',
  )
  for (const command of ['bun mark.js | cat', 'bun mark.js && bun ok.js'])
    expect((await t.call(command)).status).toBe(422)
  // La concesión de `check_result` no autoriza `verify_project`.
  expect((await t.verify()).status).toBe(403)
  t.stop.abort()
  expect((await t.call('bun mark.js')).status).toBe(403)
  expect(ran()).toBe(false)
})

test('con permiso pendiente solo se ejecuta lo aprobado', async () => {
  for (const decision of ['reject', 'approve'] as const) {
    const t = await turn('auto-edit')
    createApprovalRun(t.turnId, chatApprovalTaskId(t.turnId), t.project.id, 'auto-edit')
    // Auto-edit solo pregunta por lo irreversible: el texto `git push` basta para que lo sea.
    const running = t.call('bun mark.js git push')
    while (!pendingApprovals(t.turnId).length) await Bun.sleep(20)
    expect(existsSync(join(t.root, 'ran.txt'))).toBe(false)
    resolveApproval(t.turnId, pendingApprovals(t.turnId)[0]?.approvalId as string, decision)
    expect((await running).status).toBe(decision === 'approve' ? 200 : 403)
    expect(existsSync(join(t.root, 'ran.txt'))).toBe(decision === 'approve')
  }
})

test('la salida guardada conserva 4.000 caracteres', async () => {
  const t = await turn()
  writeFileSync(join(t.root, 'largo.js'), "process.stdout.write('4'.repeat(5000))")
  const { text } = await t.call('bun largo.js')
  expect(text.match(/4{100,}/)?.[0].length).toBe(4000)
})

test('se ofrece solo con edición y red, fuera de /cut', () => {
  const turnInput = {
    canEdit: true,
    cliAdapter: true,
    previewOffered: true,
    turnId: 't',
    isCut: false,
    commandNetwork: true,
  }
  expect(offersCheckResult(turnInput)).toBe(true)
  expect(offersCheckResult({ ...turnInput, commandNetwork: false })).toBe(false)
  expect(offersCheckResult({ ...turnInput, isCut: true })).toBe(false)
  expect(offersCheckResult({ ...turnInput, turnId: null })).toBe(false)
})

test('la migración 59 conserva las fotos guardadas en la 58', () => {
  const database = new Database(':memory:')
  database.exec(
    'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)',
  )
  database.exec(
    'CREATE TABLE chat_turn_checkpoints (turn_id TEXT PRIMARY KEY, tree_before TEXT NOT NULL)',
  )
  database.exec("INSERT INTO chat_turn_checkpoints VALUES ('t', 'tree')")
  const step = FUTURE_MIGRATIONS.find((migration) => migration.version === 59)
  step?.apply(database)
  step?.apply(database)
  step?.postcondition(database)
  expect(database.query('SELECT * FROM chat_turn_checkpoints').all()).toEqual([
    { turn_id: 't', tree_before: 'tree', check_json: null },
  ])
})
