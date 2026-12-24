import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { orchestosDir } from '../../config/orchestos-home.ts'
import { deleteProject, getProject, upsertProject } from '../../db/projects.ts'
import { getRun } from '../../db/runs.ts'
import { db } from '../../db/sqlite.ts'
import { buildProfile } from '../../detect/profile.ts'
import { previewDir } from '../../preview/paths.ts'
import { projectPreviewProxy, stopProjectPreviewProxies } from '../../preview/proxy.ts'
import * as previews from '../handlers/previews.ts'
import { runRecordToRow } from '../handlers/runs.ts'

test('VER.3.2 serves only recorded PNGs inside the run verification directory', async () => {
  expect(previews.handleApiVerifyShot).toBeFunction()
  const runId = crypto.randomUUID()
  const taskId = runId
  const relativeDir = join('local', taskId, '1', runId)
  const dir = join(orchestosDir(), 'verify', relativeDir)
  const outside = mkdtempSync(join(tmpdir(), 'verify-shot-outside-'))
  const names = ['390-01.png', '390-02.png']
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, names[0]!), 'shot')
  writeFileSync(join(outside, names[1]!), 'outside')
  symlinkSync(join(outside, names[1]!), join(dir, names[1]!))
  const checks = (paths: string[]) => JSON.stringify([{ verifyShots: paths }])
  try {
    db.run(
      "INSERT INTO runs (id, task_id, prompt, task_class, model, provider, status, created_at, checks_json) VALUES (?, ?, '', 'test', 'm', 'test', 'done', CURRENT_TIMESTAMP, ?)",
      [runId, taskId, checks(names.map((name) => join(relativeDir, name)))],
    )
    expect(runRecordToRow(getRun(runId)!).screenshots).toEqual(names)
    const get = (name: string, projectId: string | null = null) =>
      previews.handleApiVerifyShot(runId, name, projectId)
    const response = await get(names[0]!)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect(await response.text()).toBe('shot')
    expect((await get('..')).status).toBe(404)
    expect((await get(names[1]!)).status).toBe(404)
    expect((await get(names[0]!, 'other-project')).status).toBe(404)
    db.run('UPDATE runs SET checks_json = ? WHERE id = ?', [
      checks([join(outside, names[1]!)]),
      runId,
    ])
    expect((await get(names[1]!)).status).toBe(404)
  } finally {
    db.run('DELETE FROM runs WHERE id = ?', [runId])
    rmSync(join(orchestosDir(), 'verify', 'local', taskId), { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('project Preview serves new JPEGs and legacy PNGs with their media types', async () => {
  const root = mkdtempSync(join(tmpdir(), 'preview-shots-'))
  upsertProject(root, await buildProfile(root), '')
  const project = getProject(root)
  if (!project) throw new Error('Missing project fixture')
  const dir = previewDir(project.id)
  try {
    mkdirSync(join(dir, 'shots'), { recursive: true })
    for (const [extension, mime] of [
      ['jpg', 'image/jpeg'],
      ['png', 'image/png'],
    ] as const) {
      const name = `shot.${extension}`
      writeFileSync(join(dir, 'shots', name), name)
      const response = await previews.handleApiPreviewShot(project.id, name)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe(mime)
      expect(await response.text()).toBe(name)
    }
  } finally {
    deleteProject(project.id)
    rmSync(dir, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('project Preview URLs and shots persist locally and reject invalid input', async () => {
  const home = mkdtempSync(join(tmpdir(), 'preview-handler-'))
  try {
    const proc = Bun.spawn(
      [
        process.execPath,
        '-e',
        `
      import { expect } from 'bun:test'
      import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
      import { join } from 'node:path'
      import { runMigrations } from './src/db/migrate.ts'
      import { db } from './src/db/sqlite.ts'
      import { upsertProject, getProject, deleteProject } from './src/db/projects.ts'
      import { previewDir } from './src/preview/paths.ts'
      import { handleApiPreviewUrl, handleApiPreviewShot, handleApiPreviewProxy } from './src/dashboard/handlers/previews.ts'
      import { stopPreviewProxies } from './src/preview/proxy.ts'
      runMigrations()
      const root = join(process.env.ORCHESTOS_HOME, 'project')
      upsertProject(root, {}, '')
      const project = getProject(root)
      const proxy = (target, id = project.id) => handleApiPreviewProxy(new Request('http://localhost/api/projects/' + id + '/preview-proxy?target=' + encodeURIComponent(target)), id)
      for (const target of ['javascript:alert(1)', 'file:///etc/passwd', 'not a url']) expect((await proxy(target)).status).toBe(400)
      const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => new URL(req.url).pathname === '/' ? Response.redirect('/final', 302) : new Response('<h1>Final</h1>', { headers: { 'content-type': 'text/html' } }) })
      const external = 'http://0.0.0.0:' + upstream.port + '/'
      const opened = await proxy(external)
      expect(opened.status).toBe(200)
      const body = await opened.json()
      expect(body.target).toBe('http://0.0.0.0:' + upstream.port + '/final')
      expect(await (await fetch(body.url + '/final')).text()).toContain('<h1>Final</h1>')
      upstream.stop(true)
      const gone = await proxy(external)
      expect(gone.status).toBe(502)
      expect(gone.headers.get('x-orchestos-preview-unavailable')).toBe('1')
      expect(await gone.json()).toEqual({ error: 'unreachable' })
      expect((await proxy('http://localhost:5173', 'missing')).status).toBe(404)
      // A developer's own server may be using any well-known port.
      const reserved = Bun.serve({ port: 0, fetch: () => new Response() })
      const closed = 'http://localhost:' + reserved.port
      await reserved.stop(true)
      const first = await (await proxy(closed)).json()
      expect(await (await proxy(closed)).json()).toEqual(first)
      const second = await (await proxy('http://localhost:5174')).json()
      expect(second.url).not.toBe(first.url)
      // Back returns to the site left behind: its proxy survives until twenty-four others are opened.
      expect(await (await proxy(closed + '/other')).json()).toEqual(first)
      expect((await fetch(first.url)).status).toBe(502)
      for (let port = 5175; port < 5198; port++) await proxy('http://localhost:' + port)
      await expect(fetch(second.url)).rejects.toThrow()
      expect((await fetch(first.url)).status).toBe(502)
      await stopPreviewProxies()
      await expect(fetch(first.url)).rejects.toThrow()
      const get = (id = project.id) => handleApiPreviewUrl(new Request('http://localhost/', { method: 'GET' }), id)
      const put = (url, id = project.id) => handleApiPreviewUrl(new Request('http://localhost/', { method: 'PUT', body: JSON.stringify({ url }) }), id)
      expect(await (await get()).json()).toEqual({ url: null })
      expect((await put('localhost:3000')).status).toBe(200)
      expect(readFileSync(join(previewDir(project.id), 'url'), 'utf8')).toBe('http://localhost:3000/\\n')
      expect(await (await get()).json()).toEqual({ url: 'http://localhost:3000/' })
      for (const url of ['https://example.com', 'http://localhost.evil.com', 'file:///etc/passwd', 42, {}]) expect((await put(url)).status).toBe(400)
      expect(await (await get()).json()).toEqual({ url: 'http://localhost:3000/' })
      expect((await put(null)).status).toBe(200)
      expect(existsSync(join(previewDir(project.id), 'url'))).toBe(false)
      expect(await (await get()).json()).toEqual({ url: null })
      expect((await get('missing')).status).toBe(404)
      expect((await put('localhost:3000', 'missing')).status).toBe(404)
      for (const name of ['../secret.png', 'a/b.png', 'a..png', 'x.svg', 'missing.png']) expect((await handleApiPreviewShot(project.id, name)).status).toBe(404)
      mkdirSync(join(previewDir(project.id), 'shots'), { recursive: true })
      writeFileSync(join(previewDir(project.id), 'shots', 'shot.png'), Buffer.from('png fixture'))
      const shot = await handleApiPreviewShot(project.id, 'shot.png')
      expect(shot.status).toBe(200)
      expect(shot.headers.get('content-type')).toBe('image/png')
      expect(await shot.text()).toBe('png fixture')
      expect((await handleApiPreviewShot('missing', 'shot.png')).status).toBe(404)
      deleteProject(project.id)
      expect((await get()).status).toBe(404)
      expect((await put(null)).status).toBe(404)
      expect((await handleApiPreviewShot(project.id, 'shot.png')).status).toBe(404)
      db.close()
    `,
      ],
      { env: { ...process.env, ORCHESTOS_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
    )
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    expect(code, `${stdout}\n${stderr}`).toBe(0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('USO.112 captures only a page this project has open', async () => {
  const roots = [0, 1].map(() => mkdtempSync(join(tmpdir(), 'preview-capture-')))
  const ids: string[] = []
  for (const root of roots) {
    upsertProject(root, await buildProfile(root), '')
    const project = getProject(root)
    if (!project) throw new Error('Missing project fixture')
    ids.push(project.id)
  }
  const [own, other] = ids as [string, string]
  const page = { html: '<p>x</p>', width: 640, height: 480, scale: 1, scroll: { x: 0, y: 5 } }
  const received: unknown[] = []
  const send = (projectId: string, body: unknown, capture?: () => Promise<Uint8Array>) =>
    previews.handleApiPreviewCapture(
      new Request('http://dashboard/', { method: 'POST', body: JSON.stringify(body) }),
      projectId,
      capture ??
        (async (url, snapshot) => {
          received.push([url, snapshot])
          return new Uint8Array([7])
        }),
    )
  try {
    const url = `${await projectPreviewProxy(own, 'http://localhost:1/')}/menu`
    const foreign = `${await projectPreviewProxy(other, 'http://localhost:1/')}/`
    expect((await send('missing', { url, ...page })).status).toBe(404)
    expect((await send(own, { url, ...page, width: 0 })).status).toBe(400)
    expect((await send(own, { url, ...page, scale: 9 })).status).toBe(400)
    for (const address of [foreign, 'http://localhost:1/', 'file:///etc/passwd', 'nope'])
      expect((await send(own, { url: address, ...page })).status).toBe(409)
    expect(received).toEqual([])
    const response = await send(own, { url, ...page })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect([...(await response.bytes())]).toEqual([7])
    expect(received).toEqual([[url, page]])
    const failed = await send(own, { url, ...page }, async () => {
      throw new Error('no browser')
    })
    expect(failed.status).toBe(502)
  } finally {
    for (const id of ids) {
      await stopProjectPreviewProxies(id)
      deleteProject(id)
    }
    for (const root of roots) rmSync(root, { recursive: true, force: true })
  }
})
