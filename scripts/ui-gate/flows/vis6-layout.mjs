import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

export default async function vis6Layout({ page, api, step, visible, hidden, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-vis6-layout-')))
  const root = join(temp, basename(temp))
  let project
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html><title>Layout café</title>
      <main style="min-height:95vh;display:flex;flex-direction:column;align-items:center;justify-content:space-between">
        <h1>Layout café</h1><button id="reserve">Reserve a table</button>
      </main>`)
  })
  cleanup(async () => {
    server.closeAllConnections()
    server.close()
    try {
      if (project) {
        const response = await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
          method: 'POST',
        })
        if (!response.ok) throw new Error(`project purge failed: ${response.status}`)
        const sessions = await api(`/api/chat/sessions?project=${encodeURIComponent(project.id)}`)
        if (!sessions.ok || sessions.data.length) throw new Error('fixture sessions remain')
      }
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addressValue = `http://127.0.0.1:${server.address().port}/`
  mkdirSync(root)
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('layout fixture project missing')

  const sessions = []
  for (const title of ['Layout Alpha', 'Layout Beta']) {
    const response = await api('/api/chat/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
      body: JSON.stringify({ agent: 'claude', projectId: project.id, title }),
    })
    if (!response.ok || !response.data.id) throw new Error(`create session: ${response.status}`)
    sessions.push(response.data.id)
  }
  await page.evaluate(
    ({ projectId, sessions }) => {
      localStorage.setItem(
        'orchestos-dev-tabs',
        JSON.stringify({
          [projectId]: {
            tabs: sessions.map((id) => ({ type: 'session', id })),
            activeId: sessions[0],
          },
        }),
      )
    },
    { projectId: project.id, sessions },
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()

  const button = (name) => page.getByRole('button', { name, exact: true })
  const layout = page.locator('[data-dev-layout]')
  const tab = (index) => page.locator(`[data-session-tab="${sessions[index]}"]`)
  const preview = page.locator('[data-dev-preview]')
  const address = preview.locator('[data-dev-browser-address]')
  const iframe = preview.locator('iframe[title="Preview"]')
  const frame = preview.frameLocator('iframe[title="Preview"]')
  const reserve = frame.getByRole('button', { name: 'Reserve a table' })
  const editor = page.locator('[data-composer-region] textarea')
  const selection = page.locator('[data-browser-selection]')
  const focused = (locator) => locator.evaluate((node) => document.activeElement === node)
  let sends = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/chat') sends++
  })

  await tab(0).click()
  await editor.fill('Alpha draft')
  await page.locator('[data-preview-toggle]').click()
  await step(
    'La primera apertura usa Split',
    (await layout.getAttribute('data-dev-layout')) === 'split',
  )
  await address.fill(addressValue)
  await address.press('Enter')
  await button('Select element').waitFor({ state: 'visible' })
  await preview.locator(`iframe[src]:not([src^="${addressValue}"])`).waitFor()
  await reserve.waitFor()
  await reserve.evaluate((node) => {
    node.dataset.layoutFixture = 'retained'
  })
  const samePage = async () =>
    (await reserve.getAttribute('data-layout-fixture', { timeout: 3000 })) === 'retained'
  const width = () => iframe.evaluate((node) => node.clientWidth)
  const splitWidth = await width()
  await shot('split-1280')
  await button('Expand').press('Enter')
  const browserWidth = await width()
  await step('Browser amplía el mismo iframe a 1280', (await samePage()) && browserWidth >= 1152, {
    splitWidth,
    browserWidth,
  })
  await button('Select element').click()
  await reserve.click()
  await selection.waitFor()
  const overlaps = async () => {
    const element = await reserve.boundingBox()
    const composer = await page.locator('[data-composer-region]').boundingBox()
    return (
      element &&
      composer &&
      element.x < composer.x + composer.width &&
      composer.x < element.x + element.width &&
      element.y < composer.y + composer.height &&
      composer.y < element.y + element.height
    )
  }
  await step(
    'Señalar prepara el adjunto, enfoca el borrador y deja el botón visible',
    (await visible(selection.getByText('Reserve a table', { exact: false }))) &&
      (await focused(editor)) &&
      (await editor.inputValue()) === 'Alpha draft' &&
      (await overlaps()) === false &&
      sends === 0,
  )
  await shot('browser-selection-1280')

  await editor.press('Escape')
  await step(
    'Escape pliega el compositor y devuelve el foco',
    (await hidden(editor)) && (await focused(button('Open composer'))),
  )
  await button('Open composer').click()
  await button('Browser options').click()
  await page.getByRole('menuitem', { name: 'Browser settings', exact: true }).click()
  await step(
    'Settings oculta Dev y su selector',
    (await visible(page.getByRole('heading', { name: 'Browser', exact: true }))) &&
      (await hidden(preview)) &&
      (await hidden(layout)),
  )
  await button('Back to app').click()
  await step(
    'El regreso conserva disposición, página, selección, borrador y foco',
    (await layout.getAttribute('data-dev-layout')) === 'browser' &&
      (await samePage()) &&
      (await address.inputValue()) === addressValue &&
      (await editor.inputValue()) === 'Alpha draft' &&
      (await visible(selection)) &&
      (await focused(button('Browser options'))),
  )

  await tab(1).click()
  await step(
    'La selección llega a Beta sin copiar el texto de Alpha',
    (await editor.inputValue()) === '' && (await visible(selection)) && sends === 0,
  )
  await editor.fill('Beta draft')
  await tab(0).click()
  await step('Alpha conserva su propio borrador', (await editor.inputValue()) === 'Alpha draft')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot('browser-selection-1440')
  await button('Toggle right panel').click()
  await step(
    'Chat oculta la web sin desmontarla',
    (await hidden(preview)) &&
      (await iframe.count()) === 1 &&
      (await editor.inputValue()) === 'Alpha draft' &&
      (await visible(selection)),
  )
  await page.locator('[data-preview-toggle]').click()
  await step(
    'El botón Browser recupera la última disposición',
    (await samePage()) && (await layout.getAttribute('data-dev-layout')) === 'browser',
  )
  await button('Split layout').click()
  const widerSplit = await width()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForFunction(
    (expected) => document.querySelector('[data-dev-preview] iframe')?.clientWidth === expected,
    splitWidth,
  )
  await step(
    'Split se adapta al viewport y recupera el ancho, el iframe y el borrador',
    (await samePage()) &&
      widerSplit > splitWidth &&
      (await width()) === splitWidth &&
      (await editor.inputValue()) === 'Alpha draft' &&
      sends === 0,
    JSON.stringify({ splitWidth, widerSplit, restoredWidth: await width(), sends }),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot('split-1440')
}
