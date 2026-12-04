import { afterEach, expect, test } from 'bun:test'
import {
  getExplorerFile,
  getExplorerTree,
  saveExplorerFile,
  searchExplorerContents,
} from './explorer'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

test('project-scoped explorer requests include the active project header', async () => {
  const requests: RequestInit[] = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(init!)
    return Response.json({ entries: [], paths: [], path: 'file.txt', mtimeMs: 1 })
  }) as unknown as typeof fetch
  await getExplorerTree('', 'project-a')
  await getExplorerTree('', 'project-b')
  await getExplorerFile('file.txt', 'project-a')
  await searchExplorerContents('needle', 'project-a')
  await saveExplorerFile('file.txt', 'content', 1, 'project-a')
  expect(requests).toHaveLength(5)
  expect(requests.map((request) => request.headers)).toEqual([
    { 'x-orchestos-project-id': 'project-a' },
    { 'x-orchestos-project-id': 'project-b' },
    { 'x-orchestos-project-id': 'project-a' },
    { 'x-orchestos-project-id': 'project-a' },
    { 'x-orchestos-project-id': 'project-a', 'content-type': 'application/json' },
  ])
})

for (const status of [404, 410]) {
  test(`root ${status} reports a missing folder and preserves its status`, async () => {
    globalThis.fetch = (async () =>
      Response.json(
        { error: 'Project path no longer exists' },
        { status },
      )) as unknown as typeof fetch
    await expect(getExplorerTree('', 'project')).rejects.toMatchObject({
      message: 'Folder not found',
      status,
    })
  })
}

test('child, file and other root failures retain the server diagnostic', async () => {
  globalThis.fetch = (async () =>
    Response.json({ error: 'Missing path' }, { status: 404 })) as unknown as typeof fetch
  await expect(getExplorerTree('src', 'project')).rejects.toMatchObject({
    message: 'Missing path (404 /api/explorer/tree)',
    status: 404,
  })
  await expect(getExplorerFile('absent.txt', 'project')).rejects.toMatchObject({
    message: 'Missing path (404 /api/explorer/file)',
    status: 404,
  })
  globalThis.fetch = (async () =>
    Response.json({ error: 'Access denied' }, { status: 403 })) as unknown as typeof fetch
  await expect(getExplorerTree('', 'project')).rejects.toMatchObject({
    message: 'Access denied (403 /api/explorer/tree)',
    status: 403,
  })
})
