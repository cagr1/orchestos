import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type LocalSitesDeps, localSites, probePage, resetLocalSitesCache } from './local-sites'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-sites-')))
const app = join(temp, 'app')
const inside = join(app, 'web')
const lookalike = join(temp, 'app-2')
const worktree = join(temp, 'trees', 'fix')
for (const path of [inside, lookalike, worktree]) mkdirSync(path, { recursive: true })

const servers: ReturnType<typeof Bun.serve>[] = []
const serve = (fetch: (request: Request) => Response | Promise<Response>) => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })
  servers.push(server)
  return server.port as number
}
const html = (body: string) => () =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })

let page: number
beforeAll(() => {
  page = serve((request) => {
    if (new URL(request.url).pathname === '/logo.png')
      return new Response('png', { headers: { 'content-type': 'image/png' } })
    return html('<title> Mi &amp; tienda </title><link rel="shortcut icon" href="/logo.png">')()
  })
})
afterEach(resetLocalSitesCache)
afterAll(() => {
  for (const server of servers) server.stop(true)
  rmSync(temp, { recursive: true, force: true })
})

const listening = (entries: [pid: number, port: number, cwd: string][]) => {
  const calls: string[][] = []
  const run: NonNullable<LocalSitesDeps['run']> = async (command) => {
    calls.push(command)
    if (command.includes('-sTCP:LISTEN'))
      return entries.map(([pid, port]) => `p${pid}\ncnode\nn127.0.0.1:${port}\n`).join('')
    if (command[0] === 'lsof') return entries.map(([pid, , cwd]) => `p${pid}\nn${cwd}\n`).join('')
    if (command[1] === 'worktree') return `worktree ${app}\0HEAD a\0\0worktree ${worktree}\0\0`
    return 'main\n'
  }
  return { calls, run }
}
const projects = [{ id: 'app', name: 'app', root: app }]
const base = { projects, devServers: [], platform: 'darwin' as const, uid: 501, selfPid: 1 }

test('a process belongs to a project by folder or external worktree, never by a similar prefix', async () => {
  const extra = serve(html('<title>tree</title>'))
  const alien = serve(html('<title>alien</title>'))
  const self = serve(html('<title>self</title>'))
  const { run } = listening([
    [10, page, inside],
    [11, extra, worktree],
    [12, alien, lookalike],
    [1, self, app],
  ])
  const result = await localSites('app', { ...base, run })
  expect(result.label).toBe('main')
  expect(result.own.map(({ port, title, detail }) => ({ port, title, detail }))).toEqual(
    [
      { port: page, title: 'Mi & tienda', detail: 'node' },
      { port: extra, title: 'tree', detail: 'fix' },
    ].sort((a, b) => a.port - b.port),
  )
  expect(result.own.find((site) => site.port === page)?.icon).toBe(
    `data:image/png;base64,${Buffer.from('png').toString('base64')}`,
  )
  expect(result.others).toEqual([])
})

test('a registered sibling shows as another project; strangers are never queried', async () => {
  let queried = 0
  const stranger = serve(() => {
    queried++
    return html('x')()
  })
  const { run } = listening([
    [10, page, lookalike],
    [11, stranger, temp],
  ])
  const result = await localSites('app', {
    ...base,
    projects: [...projects, { id: 'two', name: 'app-2', root: lookalike }],
    run,
  })
  expect(result.own).toEqual([])
  expect(result.others).toMatchObject([{ port: page, project: 'app-2', detail: 'app-2' }])
  expect(queried).toBe(0)
})

test('without lsof only the servers OrchestOS started are listed', async () => {
  const devServers = [{ project: 'app', port: page, url: `http://127.0.0.1:${page}/` }]
  for (const run of [async () => null, listening([]).run]) {
    const result = await localSites('app', { ...base, devServers, run })
    expect(result.own).toMatchObject([{ port: page, title: 'Mi & tienda' }])
  }
  const windows = listening([[10, page, app]])
  const result = await localSites('app', { ...base, platform: 'win32', run: windows.run })
  expect(result.own).toEqual([])
  expect(windows.calls.some(([binary]) => binary === 'lsof')).toBe(false)
})

test('only HTML on loopback is shown', async () => {
  const at = (port: number) => `http://127.0.0.1:${port}/`
  expect(await probePage(at(serve(() => Response.json({ ok: true }))))).toBeNull()
  expect(
    await probePage(at(serve(() => Response.redirect('http://example.invalid/', 302)))),
  ).toBeNull()
  expect(
    await probePage(at(serve(() => Response.redirect(`http://127.0.0.1:${page}/`, 302)))),
  ).toBeNull()
  const login = serve((request) =>
    new URL(request.url).pathname === '/login'
      ? html('<title>Login</title>')()
      : new Response(null, { status: 302, headers: { location: '/login' } }),
  )
  expect(await probePage(at(login))).toMatchObject({ title: 'Login' })
  const fragment = serve(
    () => new Response('<title>x</title>', { headers: { 'content-type': 'text/html-fragment' } }),
  )
  expect(await probePage(at(fragment))).toBeNull()
  const slow = serve(() => new Promise<Response>(() => {}))
  expect(await probePage(at(slow))).toBeNull()
  const big = serve((request) =>
    new URL(request.url).pathname === '/favicon.ico'
      ? new Response(new Uint8Array(65 * 1024), { headers: { 'content-type': 'image/x-icon' } })
      : html('<title>big</title>')(),
  )
  expect(await probePage(at(big))).toEqual({ title: 'big', icon: null })
}, 10_000)

test('pages served by a preview proxy are left out', async () => {
  for (const body of [
    '<script>window.__orchestosUpstream="http://a.test"</script>',
    '<script src="/__orchestos/picker.js"></script>',
  ])
    expect(await probePage(`http://127.0.0.1:${serve(html(body))}/`)).toBeNull()
})
