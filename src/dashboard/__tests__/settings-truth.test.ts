import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatSession, getChatSession } from '../../db/chat-sessions.ts'
import { applyMigrationSteps, FUTURE_MIGRATIONS } from '../../db/migrate.ts'
import { getProject, purgeProject, upsertProject } from '../../db/projects.ts'
import { db } from '../../db/sqlite.ts'
import { resetSystem, usesApiExecutor } from '../app/src/api/settings.ts'
import {
  handleApiChatSessionPatch,
  handleApiChatSessionsCreate,
} from '../handlers/chat-sessions.ts'
import { dependencyStatus, handleApiHealth } from '../handlers/setup.ts'

const dirs: string[] = []
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-settings-truth-'))
  dirs.push(root)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content)
  return root
}
afterAll(() => {
  for (const dir of dirs) {
    const project = getProject(dir)
    if (project) purgeProject(project.id)
    rmSync(dir, { recursive: true, force: true })
  }
})

const manifest = JSON.stringify({ devDependencies: { vite: '7' } })

describe('dependencias', () => {
  test('npm con node_modules está instalado', () => {
    const root = project({ 'package.json': manifest, 'package-lock.json': '{}' })
    mkdirSync(join(root, 'node_modules'))
    expect(dependencyStatus(root)).toEqual({ ok: true, command: 'npm install' })
  })

  test.each([
    ['bun.lock', 'bun install'],
    ['pnpm-lock.yaml', 'pnpm install'],
    ['yarn.lock', 'yarn install'],
    ['package-lock.json', 'npm install'],
  ])('sin node_modules, %s pide %s', (lock, command) => {
    expect(dependencyStatus(project({ 'package.json': manifest, [lock]: '' }))).toEqual({
      ok: false,
      command,
    })
  })

  test('sin lockfile manda packageManager; optionalDependencies también cuenta', () => {
    const json = { optionalDependencies: { fsevents: '2' }, packageManager: 'pnpm@10.0.0' }
    expect(dependencyStatus(project({ 'package.json': JSON.stringify(json) }))).toEqual({
      ok: false,
      command: 'pnpm install',
    })
  })

  test('sin dependencias declaradas no hay fila', () => {
    expect(dependencyStatus(project({}))).toBeNull()
    expect(dependencyStatus(project({ 'package.json': '{}' }))).toBeNull()
  })
})

test('el costo de 7 días es el del proyecto', async () => {
  const mine = project({})
  const other = project({})
  for (const root of [mine, other]) upsertProject(root, {} as never, '')
  const insert = (root: string, cost: number) =>
    db.run(
      `INSERT INTO runs (id, project_id, prompt, task_class, model, provider, status, usd_cost, created_at)
       VALUES (?, ?, 'x', 'test', 'm', 'claude', 'done', ?, ?)`,
      [crypto.randomUUID(), getProject(root)?.id ?? null, cost, new Date().toISOString()],
    )
  insert(mine, 2)
  insert(other, 50)
  const body = await (
    await handleApiHealth(mine, async () => ({ available: false, channel: null }))
  ).json()
  expect(body.costLast7d).toBe(2)
  const all = await (
    await handleApiHealth(mine, async () => ({ available: false, channel: null }), null)
  ).json()
  expect(all.costLast7d).toBeGreaterThanOrEqual(52)
})

describe('una sesión de proyecto respeta el permiso elegido', () => {
  test('nace en Code aunque se pida Chat; sin proyecto sigue en Chat', async () => {
    const root = project({})
    upsertProject(root, {} as never, '')
    const create = async (projectId: string | null) =>
      (
        await handleApiChatSessionsCreate(
          new Request('http://localhost/api/chat/sessions', {
            method: 'POST',
            body: JSON.stringify({ projectId, agent: 'claude', mode: 'chat' }),
          }),
        )
      ).json()
    expect((await create(getProject(root)?.id ?? null)).mode).toBe('code')
    expect((await create(null)).mode).toBe('chat')
  })

  test('no se puede devolver a Chat', async () => {
    const root = project({})
    upsertProject(root, {} as never, '')
    const session = createChatSession({
      projectId: getProject(root)?.id ?? null,
      agent: 'claude',
      mode: 'code',
    })
    const url = new URL(`http://localhost/api/chat/sessions/${session.id}`)
    const response = await handleApiChatSessionPatch(
      new Request(url, { method: 'PATCH', body: JSON.stringify({ mode: 'chat' }) }),
      url,
    )
    expect(response.status).toBe(400)
    expect(getChatSession(session.id)?.mode).toBe('code')
  })

  test('la migración pasa a Code solo las que tienen proyecto', () => {
    const root = project({})
    upsertProject(root, {} as never, '')
    const old = createChatSession({
      projectId: getProject(root)?.id ?? null,
      agent: 'claude',
      mode: 'chat',
    })
    const general = createChatSession({ projectId: null, agent: 'claude', mode: 'chat' })
    db.run('DELETE FROM schema_migrations WHERE version = 57')
    applyMigrationSteps(FUTURE_MIGRATIONS)
    expect(getChatSession(old.id)?.mode).toBe('code')
    expect(getChatSession(general.id)?.mode).toBe('chat')
  })
})

test('Executor solo se ofrece cuando algo corre por API', () => {
  const cli = { agent: 'codex', model: 'm' }
  const api = { agent: 'api', model: 'm' }
  expect(usesApiExecutor({ agent: null, roleAssignments: {} })).toBe(true)
  expect(usesApiExecutor({ agent: null, roleAssignments: { executor: cli } })).toBe(false)
  expect(
    usesApiExecutor({ agent: null, roleAssignments: { executor: cli, executor_judgment: api } }),
  ).toBe(true)
  expect(
    usesApiExecutor({
      agent: 'claude',
      roleAssignments: { executor: null },
      taskAgentRules: [{ agent: 'api' }],
    }),
  ).toBe(true)
})

test('Reset dice qué proyecto borra', async () => {
  const original = globalThis.fetch
  let sent: RequestInit | undefined
  globalThis.fetch = (async (_path: string, init?: RequestInit) => {
    sent = init
    return Response.json({ ok: true })
  }) as unknown as typeof fetch
  try {
    await resetSystem('project-b')
  } finally {
    globalThis.fetch = original
  }
  expect(new Headers(sent?.headers).get('x-orchestos-project-id')).toBe('project-b')
  expect(JSON.parse(String(sent?.body))).toEqual({ confirm: true })
})
