import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

export default async function vis6Server({ page, api, step, visible, hidden, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-vis6-')))
  const root = join(temp, basename(temp))
  const otherRoot = join(temp, 'vis6-other')
  const projects = []
  const processes = (project) => `/api/dev-processes?project=${encodeURIComponent(project.id)}`
  const stopPath = (project, server) =>
    `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`
  const list = async (project) => {
    const response = await api(processes(project))
    if (!response.ok) throw new Error(`Dev process list failed: ${response.status}`)
    return response.data
  }
  cleanup(async () => {
    const failures = []
    for (const project of projects) {
      try {
        for (const server of await list(project)) {
          if (server.code !== null) continue
          const response = await api(stopPath(project, server), { method: 'POST' })
          if (!response.ok || !response.data.portFree) throw new Error('fixture process survived')
        }
      } catch (error) {
        failures.push(error.message)
      }
      try {
        const response = await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
          method: 'POST',
        })
        if (!response.ok) throw new Error(`project purge failed: ${response.status}`)
      } catch (error) {
        failures.push(error.message)
      }
    }
    rmSync(temp, { recursive: true, force: true })
    const remaining = await api('/api/projects')
    if (!remaining.ok || remaining.data.some((row) => projects.some(({ id }) => row.id === id)))
      failures.push('fixture project remains registered')
    if (existsSync(temp)) failures.push('fixture files remain')
    if (failures.length) throw new Error(failures.join('; '))
  })

  const fixture = `
    const marker = process.argv[2]
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response('<!doctype html><h1>' + marker + '</h1>', {
        headers: { 'content-type': 'text/html' },
      }),
    })
    setTimeout(() => console.log('http://localhost:' + server.port + '/'), 2000)
  `
  for (const path of [root, otherRoot]) {
    mkdirSync(path)
    writeFileSync(join(path, 'server.ts'), fixture)
    run('git', ['init', '-q'], path)
    run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', path], process.cwd())
    const project = (await api('/api/projects')).data.find((item) => item.path === path)
    if (!project) throw new Error(`fixture was not registered: ${path}`)
    projects.push(project)
  }
  const [project, other] = projects
  const agentStart = (target, marker) =>
    api(processes(target), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: `bun server.ts ${marker}`, origin: 'agent' }),
    })

  const posts = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'POST' && url.pathname === '/api/dev-processes')
      posts.push(request.postDataJSON())
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  const toggle = page.locator('[data-preview-toggle]')
  const panel = page.locator('[data-dev-preview]')
  const footer = panel.locator('footer')
  const button = (name) => footer.getByRole('button', { name, exact: true })
  const previewPage = panel.frameLocator('iframe[title="Preview"]')
  const terminalFocused = () =>
    page.evaluate(() => {
      const active = document.activeElement
      return (
        active?.matches('.xterm-helper-textarea') &&
        !!active.closest('#dev-work-panel') &&
        !active.closest('[hidden]')
      )
    })
  if (!(await panel.isVisible())) await toggle.click()
  await button('Open terminal').click()
  await step(
    'El proyecto vacío abre su terminal sin arrancar un servidor',
    (await visible(page.getByRole('region', { name: 'Project terminal' }))) &&
      (await terminalFocused()) &&
      (await list(project)).length === 0 &&
      posts.length === 0,
  )
  await panel.locator('[data-dev-browser-address]').focus()
  await button('Open terminal').click()
  await step('La terminal ya montada recupera el foco desde el pie', await terminalFocused())
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'vis6-fixture', scripts: { dev: 'bun server.ts vis6-preview' } }),
  )
  writeFileSync(join(root, 'bun.lock'), '{}')
  const start = button('Start server')
  const install = footer.getByText('bun install &&', { exact: true })
  await step(
    'Detecta el comando sin recargar y avisa de la instalación',
    (await visible(start)) && (await visible(install)) && posts.length === 0,
  )
  await shot('ready-install')
  mkdirSync(join(root, 'node_modules'))
  await footer.getByText('bun run dev', { exact: true }).waitFor()
  await step('La detección retira el prefijo de instalación', await hidden(install))
  await start.dblclick()
  await step(
    'El arranque muestra progreso',
    await visible(footer.getByText('Starting ·', { exact: true })),
  )
  await step(
    'El doble clic emite un POST y carga la web real',
    (await visible(previewPage.getByRole('heading', { name: 'vis6-preview' }))) &&
      posts.length === 1 &&
      posts[0].command === 'bun run dev' &&
      posts[0].origin === 'preview',
    JSON.stringify(posts),
  )
  const initial = (await list(project)).find((server) => server.code === null)
  if (!initial?.url) throw new Error('preview server did not report its URL')

  const replacement = await agentStart(project, 'vis6-replacement')
  const second = (await list(project)).find((server) => server.code === null)
  await step(
    'El reemplazo por agente conserva la entrada y actualiza la web',
    replacement.ok &&
      second?.id === initial.id &&
      second?.pid !== initial.pid &&
      (await visible(previewPage.getByRole('heading', { name: 'vis6-replacement' }))) &&
      (await visible(footer.getByText('bun server.ts vis6-replacement', { exact: true }))) &&
      (await list(project)).length === 1,
  )
  const logs = footer.getByRole('button', { name: /^Open server terminal:/ })
  await panel.locator('[data-dev-browser-address]').focus()
  await logs.click()
  await step(
    'El estado abre el log del servidor gestionado',
    (await page
      .getByRole('tab', { name: 'bun server.ts vis6-replacement' })
      .getAttribute('aria-selected')) === 'true' && (await terminalFocused()),
  )
  await panel.locator('[data-dev-browser-address]').focus()
  await logs.click()
  await step('El log ya montado recupera el foco desde el pie', await terminalFocused())
  await shot('running')
  await page.getByRole('button', { name: 'Close tab Browser', exact: true }).click()
  const whileClosed = (await list(project)).find((server) => server.id === initial.id)
  await step(
    'Cerrar Browser conserva el mismo proceso',
    (await hidden(panel)) && whileClosed?.code === null && whileClosed.pid === second?.pid,
  )
  await toggle.click()
  const otherStart = await agentStart(other, 'vis6-other')
  const otherServer = (await list(other)).find((server) => server.code === null)
  await step('El segundo proyecto tiene su propio proceso', otherStart.ok && !!otherServer?.url)
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Stop server').click()
  await step(
    'Stop termina solo el proceso del proyecto activo',
    (await visible(footer.getByText('Stopped ·', { exact: true }))) &&
      (await visible(footer.getByText('bun run dev', { exact: true }))) &&
      !(await footer.locator('#dev-preview-server-status').getAttribute('class'))
        .split(/\s+/)
        .includes('text-app-error') &&
      (await list(project)).every((server) => server.code !== null) &&
      (await list(other)).some((server) => server.id === otherServer?.id && server.code === null) &&
      posts.length === 1,
  )
  await shot('stopped')
}
