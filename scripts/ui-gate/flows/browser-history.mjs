import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

const site = (name) =>
  new Promise((resolve) => {
    const server = createServer((req, res) => {
      const page = `${name}-${req.url.slice(1) || 'home'}`
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(`<!doctype html><head></head><h1>${page}</h1><a href="/two">go two</a>`)
    }).listen(0, '127.0.0.1', () => resolve(server))
  })

/** Back y Forward del Browser: por enlace, por dirección escrita y entre dos sitios. */
export default async function browserHistory({ page, api, step, visible, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-history-')))
  const [a, b] = await Promise.all([site('a'), site('b')])
  let project
  cleanup(async () => {
    for (const server of [a, b].filter((item) => item.listening)) {
      server.closeAllConnections()
      server.close()
    }
    if (project)
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('fixture was not registered')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()

  const preview = panel.frameLocator('iframe[title="Preview"]')
  const address = panel.locator('header input').first()
  const shows = (name) => visible(preview.getByRole('heading', { name, exact: true }), 8_000)
  const open = async (server, path = '/') => {
    await address.fill(`http://localhost:${server.address().port}${path}`)
    await address.press('Enter')
  }
  const press = (name) => panel.getByRole('button', { name, exact: true }).click()

  await open(a)
  await step('Abre el sitio', await shows('a-home'))
  await page.waitForTimeout(1_000)
  await preview.getByRole('link', { name: 'go two' }).click()
  await step('El enlace navega', await shows('a-two'))
  await press('Back')
  await step('Back vuelve a la página anterior', await shows('a-home'))
  await press('Forward')
  await step('Forward regresa', await shows('a-two'))
  await press('Reload')
  await page.waitForTimeout(1_000)
  await step('Reload conserva la página', await shows('a-two'))
  await press('Back')
  await step('Reload conserva el historial', await shows('a-home'))
  await press('Forward')
  await step('Forward tras recargar', await shows('a-two'))
  await open(a, '/three')
  await step('Dirección escrita', await shows('a-three'))
  await page.waitForTimeout(1_000)
  await press('Back')
  await step('Back tras escribir una dirección', await shows('a-two'))
  await open(b)
  await step('Otro sitio', await shows('b-home'))
  await page.waitForTimeout(1_000)
  await press('Back')
  await step('Back al sitio anterior', await shows('a-two'))
  await step(
    'La dirección sigue a la página',
    (await address.inputValue()).includes(`:${a.address().port}/two`),
  )
  await press('Back')
  await step('Back otra vez', await shows('a-home'))
  await press('Forward')
  await press('Forward')
  await step('Forward hasta el otro sitio', await shows('b-home'))
  await shot('forward')
  await page.waitForTimeout(1_000)
  a.closeAllConnections()
  a.close()
  await press('Back')
  await step(
    'Back a un sitio caído ofrece Retry',
    await visible(panel.getByRole('button', { name: 'Retry', exact: true }), 8_000),
  )
}
