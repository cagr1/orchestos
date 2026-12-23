import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { PreviewSession } from '../mcp/preview.ts'
import { urlPort } from './local-url.ts'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function opened(
  owner: { url: string | null; foreign: boolean } | 'down',
  task = false,
): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'preview-owner-'))
  const root = join(dir, 'root')
  mkdirSync(root)
  writeFileSync(join(root, 'index.html'), '<h1>own</h1>')
  writeFileSync(join(root, 'package.json'), '{"scripts":{"build":"true"}}')
  writeFileSync(join(dir, 'url'), 'http://localhost:4111/\n')
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json(owner) })
  const port = server.port as number
  if (owner === 'down') server.stop(true)
  cleanups.push(() => {
    server.stop(true)
    rmSync(dir, { recursive: true, force: true })
  })
  const visited: string[] = []
  let current = 'about:blank'
  const page = {
    on: () => {},
    route: async () => {},
    routeWebSocket: async () => {},
    addInitScript: async () => {},
    context: () => page,
    mainFrame: () => null,
    viewportSize: () => ({ width: 1280, height: 800 }),
    goto: async (url: string) => {
      visited.push(url)
      current = url
      return { status: () => 200 }
    },
    url: () => current,
    title: async () => 'fixture',
  }
  const session = new PreviewSession(
    dir,
    async () => ({ page: page as unknown as Page, browser: { close: async () => {} } }),
    { root, task, ownerPort: port },
  )
  const result = await session.call('preview_navigate', {})
  if (!visited.length) visited.push(JSON.stringify(result))
  return visited
}

test("opens the project's own live server over the saved address", async () => {
  expect(await opened({ url: 'http://localhost:4222/', foreign: true })).toEqual([
    'http://localhost:4222/',
  ])
})

test('ignores a saved port that now belongs to another project', async () => {
  expect((await opened({ url: null, foreign: true }))[0]).not.toContain(':4111')
})

test('keeps the saved address when the owner is unknown or the dashboard is down', async () => {
  expect(await opened({ url: null, foreign: false })).toEqual(['http://localhost:4111/'])
  expect(await opened('down')).toEqual(['http://localhost:4111/'])
})

test('a task never uses the saved address or the server of the user', async () => {
  const [visited] = await opened({ url: 'http://localhost:4222/', foreign: false }, true)
  expect(visited).not.toContain(':4111')
  expect(visited).not.toContain(':4222')
})

test('the default port follows the scheme', () => {
  expect([
    urlPort('https://localhost/'),
    urlPort('http://localhost/'),
    urlPort('http://localhost:5173/'),
  ]).toEqual([443, 80, 5173])
})
