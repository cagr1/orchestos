import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

const SERVER = `const { createServer } = require('node:http')
const [kind, title] = process.argv.slice(2)
const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/></svg>'
const server = createServer((request, response) => {
  if (kind === 'json') return response.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  if (request.url === '/icon.svg')
    return response.writeHead(200, { 'content-type': 'image/svg+xml' }).end(icon)
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end('<!doctype html><title>' + title + '</title><link rel="icon" href="/icon.svg"><h1>' + title + '</h1>')
})
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
`

/** USO.114 — la página de inicio muestra los servidores del proyecto, los ajenos y lo visitado. */
export default async function browserStart({ page, api, step, visible, hidden, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-uso114-')))
  const fixtures = ['a', 'b'].map((key) => ({ key, root: join(temp, `${basename(temp)}-${key}`) }))
  const [a, b] = fixtures
  const children = []
  cleanup(async () => {
    for (const child of children) child.kill()
    for (const { project } of fixtures) {
      if (project)
        await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    rmSync(temp, { recursive: true, force: true })
  })
  // Lanzados fuera de OrchestOS: solo lsof los encuentra.
  const launch = (cwd, ...args) =>
    new Promise((resolve, reject) => {
      const child = spawn('node', ['server.cjs', ...args], {
        cwd,
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      children.push(child)
      child.once('error', reject)
      child.stdout.once('data', (data) => resolve(Number(String(data).trim())))
    })
  for (const fixture of fixtures) {
    run('git', ['init', '-q', fixture.root], temp)
    writeFileSync(join(fixture.root, 'server.cjs'), SERVER)
    run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', fixture.root], process.cwd())
    fixture.project = (await api('/api/projects')).data.find((item) => item.path === fixture.root)
    if (!fixture.project) throw new Error('fixture was not registered')
    fixture.port = await launch(fixture.root, 'html', `uso114-${fixture.key}`)
  }
  const jsonPort = await launch(a.root, 'json', 'x')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(a.root), exact: true }).click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  const start = panel.getByRole('toolbar', { name: 'Browser start page' }).filter({ visible: true })
  const site = (port) => start.locator(`[data-local-site="${port}"]`)
  const frame = panel.frameLocator('[data-preview-active] iframe[title="Preview"]')

  await step(
    'El servidor propio sale con título e icono',
    (await visible(site(a.port).filter({ hasText: 'uso114-a' }), 30_000)) &&
      (await visible(site(a.port).locator('img[src^="data:image/svg+xml"]'))),
  )
  await step(
    'El ajeno queda plegado y el puerto sin HTML no aparece',
    (await visible(start.getByRole('button', { name: /running in other projects/ }))) &&
      (await site(b.port).count()) === 0 &&
      (await site(jsonPort).count()) === 0,
  )
  await shot('start')
  await start.getByRole('button', { name: /running in other projects/ }).click()
  await step('Al abrir se ve la fila ajena', await visible(site(b.port)))
  await shot('others')
  await site(a.port).click()
  await step(
    'Elegir el sitio abre su página',
    await visible(frame.getByRole('heading', { name: 'uso114-a' }), 30_000),
  )

  // Suggested no admite loopback: 0.0.0.0 llega al mismo servidor y no cuenta como tal.
  const address = panel.locator('[data-dev-browser-address]')
  await address.fill(`http://0.0.0.0:${a.port}/`)
  await address.press('Enter')
  await page.waitForFunction(
    (key) => localStorage.getItem(key)?.includes('0.0.0.0'),
    `orchestos-browser:${a.project.id}`,
    { timeout: 30_000 },
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(a.root), exact: true }).click()
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  // La restauración de la URL guardada corre al cargar: la pestaña nueva se abre después.
  await frame.getByRole('heading', { name: 'uso114-a' }).waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: 'New browser tab', exact: true }).click()
  const card = start.locator('[data-start-card]')
  await step(
    'Una pestaña nueva muestra lo visitado, sin loopback',
    (await visible(site(a.port), 30_000)) &&
      (await visible(card.filter({ hasText: 'uso114-a' }))) &&
      (await card.count()) === 1,
  )
  await shot('suggested')
  await start.getByRole('button', { name: 'Remove uso114-a', exact: true }).click()
  await step('Quitar una tarjeta la retira', await hidden(card))
}
