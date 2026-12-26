import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

const fixture = (name, extra) => `<!doctype html><head><title>Site ${name}</title>
<style>body{margin:0;height:2400px;font:16px system-ui}main{padding:40px}</style></head><body><main>
<h1>Heading ${name}</h1><input id="field">
<p><a id="blank" target="_blank" href="/linked">Blank link</a></p>
<p><button id="opener" onclick="window.open('${extra}')">Open</button></p></main></body>`

function serve(name, extra = '/opened') {
  const hits = { count: 0 }
  return new Promise((done) => {
    const server = createServer((req, res) => {
      if (req.url === '/') hits.count++
      res.setHeader('content-type', 'text/html')
      res.end(fixture(name, extra))
    }).listen(0, '127.0.0.1', () =>
      done({ server, hits, origin: `http://localhost:${server.address().port}` }),
    )
  })
}

/** Pestañas del Browser: cambiar no recarga, y un mensaje junta una parte de cada una. */
export default async function browserTabs({ page, api, step, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-tabs-')))
  const sites = await Promise.all(['A', 'B', 'C'].map((name) => serve(name)))
  let project
  cleanup(async () => {
    for (const { server } of sites) {
      server.closeAllConnections()
      server.close()
    }
    if (project)
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  run('git', ['init', '-q'], root)
  const author = ['-c', 'user.name=gate', '-c', 'user.email=gate@test.invalid']
  run('git', [...author, 'commit', '-q', '--allow-empty', '-m', 'fixture'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('fixture was not registered')
  const seeded = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ agent: 'claude', projectId: project.id, title: 'Tabs' }),
  })
  if (!seeded.ok || !seeded.data.id) throw new Error(`create session: ${JSON.stringify(seeded)}`)
  await page.evaluate((last) => localStorage.setItem('orchestos-last-dev', JSON.stringify(last)), {
    projectId: project.id,
    sessionId: seeded.data.id,
  })

  const panel = page.locator('[data-dev-preview]')
  const openBrowser = async () => {
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await openBrowser()

  const active = panel.locator('[data-preview-active]')
  const frame = active.frameLocator('iframe[title="Preview"]')
  const tabs = page.locator('[data-shell-header] [data-preview-tab]')
  const plus = page.getByRole('button', { name: 'New browser tab', exact: true })
  const load = async (site, name) => {
    const address = active.locator('[data-dev-browser-address]')
    await address.fill(`${site.origin}/`)
    await address.press('Enter')
    await frame.getByRole('heading', { name: `Heading ${name}` }).waitFor({ timeout: 10_000 })
  }
  await load(sites[0], 'A')
  await frame.locator('#field').fill('typed')
  await frame.locator('body').evaluate(() => scrollTo(0, 500))
  await plus.click()
  await step(
    'La pestaña nueva deja el foco en la dirección',
    await active
      .locator('[data-dev-browser-address]')
      .evaluate((el) => el === document.activeElement),
  )
  await load(sites[1], 'B')
  await plus.click()
  await load(sites[2], 'C')
  await page.waitForTimeout(500)
  const titles = await tabs.allInnerTexts()
  await step(
    'Tres pestañas con su título',
    titles.join('|') === 'Site A|Site B|Site C',
    titles.join('|'),
  )
  await shot('three-tabs')

  const row = () =>
    page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect()
      const header = box('[data-shell-header]')
      const all = [...document.querySelectorAll('[data-shell-header] [data-preview-tab]')]
      return {
        inRow: all.every((el) => el.getBoundingClientRect().bottom <= header.bottom),
        right: innerWidth - box('[aria-label="Toggle right panel"]').right,
        address: box('[data-preview-active] [data-dev-browser-address]').top - header.bottom,
        overflow: document.documentElement.scrollWidth - innerWidth,
      }
    })
  const oneRow = async (name) => {
    const now = await row()
    await step(
      `${name}: pestañas y herramientas en una fila, herramientas al borde derecho`,
      now.inRow && now.right <= 12 && now.address <= 16 && now.overflow <= 0,
      JSON.stringify(now),
    )
  }
  await oneRow('Vista dividida')
  const side = page.getByRole('button', { name: 'Toggle right panel', exact: true })
  const order = await page.evaluate(() => {
    const x = (name) =>
      document.querySelector(`[data-shell-header] [aria-label="${name}"]`).getBoundingClientRect().x
    const last = Math.max(
      ...[...document.querySelectorAll('[data-shell-header] button')].map(
        (el) => el.getBoundingClientRect().x,
      ),
    )
    return { side: x('Toggle right panel'), files: x('Files'), expand: x('Expand'), last }
  })
  await step(
    'El icono del lado derecho va al final, tras las herramientas y ampliar',
    order.side === order.last && order.files < order.expand && order.expand < order.side,
    JSON.stringify(order),
  )
  const beforeHide = sites[2].hits.count
  await side.click()
  await page.waitForTimeout(400)
  await shot('side-hidden')
  const right = page.locator('[data-dev-preview], [data-dev-inspector]').filter({ visible: true })
  const spot = (await side.boundingBox()).x
  const gone = (await right.count()) === 0 && spot === order.side
  await side.click()
  await page.waitForTimeout(400)
  await step(
    'El icono oculta todo el lado derecho y devuelve el Browser sin recargar',
    gone && (await panel.isVisible()) && sites[2].hits.count === beforeHide,
    `oculto ${gone}`,
  )
  const tools = page.getByRole('tablist', { name: 'Dev tools' }).getByRole('tab')
  const names = await tools.evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')))
  await step(
    'Browser, Terminal, Files, Diff y History van en la misma fila',
    names.join('|') === 'Browser|Terminal|Files|Diff|History' &&
      new Set(await tools.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().y)))
        .size === 1,
    names.join('|'),
  )
  const inspector = page.locator('[data-dev-inspector]')
  for (const [name, content] of [
    ['Files', inspector.getByPlaceholder('Find files')],
    ['Diff', inspector.locator('[aria-label="Changes layout"]')],
    ['History', inspector.getByPlaceholder(/search/i)],
  ]) {
    await tools.and(page.getByRole('tab', { name, exact: true })).click()
    await page.waitForTimeout(300)
    await shot(`tool-${name.toLowerCase()}`)
    await step(
      `${name} se abre desde la fila superior`,
      (await content.first().isVisible()) &&
        (await tools
          .evaluateAll((all) =>
            all.filter((el) => el.ariaSelected === 'true').map((el) => el.ariaLabel),
          )
          .then((on) => on.join())) === name,
    )
  }
  await side.click()
  await side.click()
  await step(
    'Al volver a mostrar el lado derecho sigue History',
    (await tools.last().getAttribute('aria-selected')) === 'true',
  )
  await page.locator('[data-terminal-toggle]').click()
  await page.waitForTimeout(400)
  await shot('terminal')
  await page.locator('[data-preview-toggle]').click()
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await page.waitForTimeout(400)
  await oneRow('Ampliado')
  await shot('expanded')
  await page.getByRole('button', { name: 'Split layout', exact: true }).click()
  await page.waitForTimeout(400)
  while (await plus.isEnabled()) await plus.click()
  await page.waitForTimeout(300)
  const crowded = await page.evaluate(() => {
    const strip = document.querySelector('[role="tablist"][aria-label="Browser tabs"]')
    const tab = strip.querySelector('[aria-selected="true"]').getBoundingClientRect()
    const box = strip.getBoundingClientRect()
    return { left: tab.left - box.left, right: box.right - tab.right }
  })
  await step(
    'Con ocho pestañas la elegida queda a la vista',
    (await tabs.count()) === 8 && crowded.left >= -1 && crowded.right >= -1,
    JSON.stringify(crowded),
  )
  await shot('eight-tabs')
  while ((await tabs.count()) > 3)
    await page
      .locator('[data-shell-header]')
      .getByRole('button', { name: 'Close tab', exact: true })
      .last()
      .click()
  await tabs.nth(2).click()

  const loads = sites[0].hits.count
  await tabs.nth(0).click()
  await page.waitForTimeout(800)
  const kept = await frame.locator('body').evaluate(() => ({
    y: scrollY,
    value: document.querySelector('#field').value,
  }))
  await step(
    'Volver a la primera no recarga ni pierde scroll ni formulario',
    sites[0].hits.count === loads && kept.y === 500 && kept.value === 'typed',
    `${loads}->${sites[0].hits.count} ${JSON.stringify(kept)}`,
  )
  await frame.locator('body').evaluate(() => scrollTo(0, 0))

  await frame.locator('#field').click()
  const primary = process.platform === 'darwin' ? 'Meta' : 'Control'
  const select = active.getByRole('button', { name: 'Select element', exact: true })
  await page.keyboard.press(`${primary}+Shift+KeyS`)
  await page.waitForTimeout(300)
  const on = await select.getAttribute('aria-pressed')
  await page.keyboard.press(`${primary}+Shift+KeyS`)
  await page.waitForTimeout(300)
  await step(
    'El atajo enciende y apaga la selección con el foco en la página',
    on === 'true' && (await select.getAttribute('aria-pressed')) === 'false',
    String(on),
  )

  const pickEach = async () => {
    for (const [index, name] of ['A', 'B', 'C'].entries()) {
      await tabs.nth(index).click()
      await page.waitForTimeout(300)
      const tool = active.getByRole('button', { name: 'Select element', exact: true })
      if ((await tool.getAttribute('aria-pressed')) !== 'true') await tool.click()
      await frame.getByRole('heading', { name: `Heading ${name}` }).click()
      const note = panel.getByRole('textbox', { name: 'Note' })
      await note.waitFor({ timeout: 10_000 })
      await page.waitForTimeout(1_200)
      await note.press('Enter')
    }
  }
  const named = (text) => sites.every(({ origin }) => text.includes(`${origin}/`))

  const chips = page.locator('[data-browser-selection] > div')
  const textarea = page.locator('[data-composer-region] textarea').first()
  const sent = []
  const capturePosts = () =>
    page.route('**/api/**', async (route) => {
      const body = route.request().postData() ?? ''
      if (route.request().method() !== 'POST' || !named(body)) return route.fallback()
      sent.push(body)
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })

  // Chat and Browser side by side.
  await pickEach()
  await shot('split-chips')
  const rows = await chips.count()
  await step('Dividido: una ficha de cada pestaña junto al mensaje', rows === 3, String(rows))
  await step('Dividido: el borrador no lleva el bloque', (await textarea.inputValue()) === '')
  await capturePosts()
  await textarea.fill('Split them')
  await textarea.press('Enter')
  await page.waitForTimeout(3_000)
  await step('Dividido: un solo mensaje con las tres URL', sent.length === 1, String(sent.length))
  await page.unroute('**/api/**')
  sent.length = 0

  // Browser expanded.
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await page.waitForTimeout(500)
  await pickEach()
  await page.locator('[data-dev-composer-toggle]').click()
  await page.waitForTimeout(500)
  await step(
    'Ampliado: tres partes junto al mensaje',
    (await chips.count()) === 3,
    String(await chips.count()),
  )
  await shot('expanded-picks')
  await capturePosts()
  const composer = page.locator('[data-composer-region] textarea').first()
  await composer.fill('Join them')
  await composer.press('Enter')
  await page.waitForTimeout(3_000)
  await step('Ampliado: un solo mensaje con las tres URL', sent.length === 1, String(sent.length))
  await page.unroute('**/api/**')
  await page.getByRole('button', { name: 'Split layout', exact: true }).click()

  await tabs.nth(0).click()
  await frame.locator('#blank').click()
  await page.waitForTimeout(1_500)
  const address = () => active.locator('[data-dev-browser-address]').inputValue()
  await step(
    '_blank abre pestaña a la derecha con la URL real',
    (await tabs.count()) === 4 && (await address()) === `${sites[0].origin}/linked`,
    `${await tabs.count()} ${await address()}`,
  )
  await tabs.nth(0).click()
  await frame.locator('#opener').click()
  await page.waitForTimeout(1_500)
  await step(
    'window.open abre pestaña',
    (await tabs.count()) === 5 && (await address()) === `${sites[0].origin}/opened`,
    `${await tabs.count()} ${await address()}`,
  )
  await tabs.nth(1).click({ button: 'middle' })
  await step('El clic central cierra', (await tabs.count()) === 4, String(await tabs.count()))

  await tabs.nth(2).click()
  const before = sites.map(({ hits }) => hits.count)
  const shown = await address()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await openBrowser()
  await page.waitForTimeout(2_000)
  await step(
    'Al recargar vuelven las pestañas y la activa',
    (await tabs.count()) === 4 && (await address()) === shown,
    `${await tabs.count()} ${await address()}`,
  )
  const frames = await panel.locator('iframe[title="Preview"]').count()
  await step(
    'Solo la activa carga su página',
    frames === 1,
    `${frames} iframes; ${before.join(',')}`,
  )
  await shot('restored')
  // Files tras el Browser usaba el mínimo del Browser, y al recargar se quedaba así.
  await tools.and(page.getByRole('tab', { name: 'Files', exact: true })).click()
  const files = tools.and(page.getByRole('tab', { name: 'Files', exact: true }))
  const shrink = async () => {
    const box = await inspector.boundingBox()
    await page.mouse.move(box.x, 500)
    await page.mouse.down()
    await page.mouse.move(1420, 500, { steps: 6 })
    await page.mouse.up()
    await page.waitForTimeout(200)
    return (await inspector.boundingBox()).width
  }
  const shrunk = await shrink()
  await shot('files-min')
  const more = await inspector.getByRole('button', { name: 'More file options' }).boundingBox()
  await step(
    'A ese ancho los botones de Files siguen a la vista',
    more.x + more.width <= 1440,
    JSON.stringify(more),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await files.waitFor()
  await page.waitForTimeout(800)
  const reloaded = (await inspector.boundingBox())?.width
  const fits = await page.evaluate(() => {
    const edge = document
      .querySelector('[data-shell-header] #dev-tool-tab-browser')
      .getBoundingClientRect().left
    return edge - document.querySelector('[data-dev-inspector]').getBoundingClientRect().left
  })
  await step(
    'Files se encoge a su mínimo aunque venga del Browser, y sigue así al recargar',
    shrunk === 240 && reloaded === 240 && (await shrink()) === 240 && fits >= 0,
    JSON.stringify({ shrunk, reloaded, fits }),
  )
  await page.locator('[data-preview-toggle]').click()
  await page.waitForTimeout(300)
  await step(
    'El Browser conserva su propio ancho',
    (await panel.boundingBox()).width >= 360,
    `${(await panel.boundingBox()).width}`,
  )
}
