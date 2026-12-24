import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

export default async function vis6Recents({ page, api, step, visible, hidden, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-vis6r-')))
  const root = join(temp, basename(temp))
  let project = null
  const processes = () => `/api/dev-processes?project=${encodeURIComponent(project.id)}`

  // Local sites only: the flow must not depend on the internet.
  const site = (marker, status = 200) =>
    new Promise((resolve) => {
      const server = createServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'text/html' })
        res.end(`<!doctype html><title>${marker}</title><h1>${marker}</h1>`)
      })
      server.listen(0, '127.0.0.1', () => resolve(server))
    })
  const servers = await Promise.all([
    site('vis6-shop'),
    site('vis6-blog'),
    site('vis6-missing', 404),
  ])
  const [shop, blog, missing] = servers.map((server) => `http://127.0.0.1:${server.address().port}`)
  const host = (origin) => new URL(origin).host

  cleanup(async () => {
    const failures = []
    for (const server of servers) server.close()
    if (project) {
      try {
        for (const server of (await api(processes())).data ?? []) {
          if (server.code !== null) continue
          const path = `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`
          const response = await api(path, { method: 'POST' })
          if (!response.ok || !response.data.portFree) throw new Error('fixture process survived')
        }
      } catch (error) {
        failures.push(error.message)
      }
      const purge = await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
        method: 'POST',
      })
      if (!purge.ok) failures.push(`project purge failed: ${purge.status}`)
    }
    rmSync(temp, { recursive: true, force: true })
    if (failures.length) throw new Error(failures.join('; '))
  })

  mkdirSync(root)
  writeFileSync(
    join(root, 'server.ts'),
    `const server = Bun.serve({ hostname: '127.0.0.1', port: 0,
       fetch: () => new Response('<!doctype html><h1>vis6-agent</h1>', { headers: { 'content-type': 'text/html' } }) })
     console.log('http://localhost:' + server.port + '/')`,
  )
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error(`fixture was not registered: ${root}`)

  const panel = page.locator('[data-dev-preview]')
  const footer = panel.locator('footer')
  const address = panel.locator('[data-dev-browser-address]')
  const frame = panel.frameLocator('[data-preview-active] iframe[title="Preview"]')
  const toggle = footer.getByRole('button', { name: 'Recent sites', exact: true })
  const menu = footer.getByRole('menu', { name: 'Recent sites' })
  const canvasList = panel.locator('div[aria-label="Recent sites"]:not([role="menu"])')
  const focusedText = () => page.evaluate(() => document.activeElement?.textContent ?? '')
  const focusedLabel = () =>
    page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
  const openBrowser = async () => {
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
    await panel.waitFor()
  }
  const go = async (url, marker) => {
    await address.fill(`${url}/`)
    await address.press('Enter')
    // A local page paints directly first; only its proxied load confirms the visit.
    const proxied = panel.locator(`iframe[title="Preview"][src]:not([src^="${url}"])`)
    if (!(await visible(proxied))) return false
    const src = await proxied.getAttribute('src')
    for (let tries = 0; tries < 150; tries++) {
      const loaded = page.frames().find((item) => item.url() === src)
      if (loaded) return visible(loaded.getByRole('heading', { name: marker }))
      await page.waitForTimeout(100)
    }
    return false
  }
  const menuHosts = () => menu.getByRole('menuitem').allTextContents()
  const settings = async () => {
    await panel.getByRole('button', { name: 'Browser options', exact: true }).click()
    await panel.getByRole('menuitem', { name: 'Browser settings', exact: true }).click()
    return visible(page.getByRole('heading', { name: 'Browser', exact: true }))
  }
  const back = () => page.getByRole('button', { name: /^(Back to app|Volver a la app)$/ }).click()

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await openBrowser()
  const loaded =
    (await go(shop, 'vis6-shop')) &&
    (await go(missing, 'vis6-missing')) &&
    (await go(blog, 'vis6-blog'))
  await address.fill('http://127.0.0.1:9/')
  await address.fill(`${blog}/`)
  await step('Visita dos sitios locales y una página con error', loaded)

  await toggle.click()
  await step(
    '◷ lista solo orígenes visitados con éxito, último primero',
    (await visible(menu)) &&
      JSON.stringify(await menuHosts()) === JSON.stringify([host(blog), host(shop)]),
    JSON.stringify(await menuHosts()),
  )
  await shot('recents-menu')
  const firstFocused = await focusedText()
  await page.keyboard.press('ArrowDown')
  const second = await focusedText()
  await page.keyboard.press('ArrowDown')
  const wrapped = await focusedText()
  await page.keyboard.press('Escape')
  await step(
    'Flechas recorren la lista y Escape devuelve el foco a ◷',
    firstFocused === host(blog) &&
      second === host(shop) &&
      wrapped === host(blog) &&
      (await hidden(menu)) &&
      (await focusedLabel()) === 'Recent sites',
    JSON.stringify({ firstFocused, second, wrapped }),
  )
  await page.keyboard.press('Enter')
  await menu.waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await step(
    'Enter abre la raíz del sitio elegido y cierra el menú',
    (await visible(frame.getByRole('heading', { name: 'vis6-shop' }))) &&
      (await address.inputValue()) === `${shop}/` &&
      (await hidden(menu)) &&
      (await focusedLabel()) === 'Recent sites',
  )

  await page.waitForFunction(
    ({ key, shop }) => JSON.parse(localStorage.getItem(key) ?? '{}').sites?.[0] === shop,
    { key: `orchestos-browser:${project.id}`, shop },
  )
  const put = await api(`/api/projects/${encodeURIComponent(project.id)}/preview-url`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: null }),
  })
  await page.evaluate((key) => localStorage.removeItem(key), `orchestos-preview-tabs:${project.id}`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await openBrowser()
  await step(
    'El lienzo vacío muestra la lista sin ◷',
    put.ok &&
      (await visible(canvasList)) &&
      JSON.stringify(await canvasList.locator('[data-recent-site]').allTextContents()) ===
        JSON.stringify([host(shop), host(blog)]) &&
      (await toggle.count()) === 0,
  )
  await shot('recents-empty')
  await canvasList.getByRole('button', { name: `Remove ${host(blog)}`, exact: true }).click()
  await step(
    'Quitar una fila la retira de la lista',
    (await hidden(canvasList.getByText(host(blog), { exact: true }))) &&
      (await visible(canvasList.getByText(host(shop), { exact: true }))),
  )
  await canvasList.getByText(host(shop), { exact: true }).click()
  await frame.getByRole('heading', { name: 'vis6-shop' }).waitFor()

  const widthBefore = (await panel.boundingBox())?.width
  await step('⋯ abre directamente Settings → Browser', await settings())
  await step(
    'La sección muestra el proyecto una vez y sus filas',
    (await page.getByRole('heading', { name: basename(root), exact: true }).count()) === 1 &&
      (await visible(page.getByRole('radiogroup', { name: 'On launch' }))) &&
      (await visible(page.getByRole('button', { name: 'Clear…', exact: true }))),
  )
  await shot('settings-browser')
  await page.getByRole('switch', { name: 'Recent sites' }).click()
  await back()
  const returned = {
    shop: await visible(frame.getByRole('heading', { name: 'vis6-shop' })),
    address: (await address.inputValue()) === `${shop}/`,
    widthBefore,
    widthAfter: (await panel.boundingBox())?.width,
    project: (await page.getByRole('button', { name: basename(root), exact: true }).count()) > 0,
    focus: await focusedLabel(),
  }
  await step(
    'Back to app recupera proyecto, disposición, dirección y foco',
    returned.shop &&
      returned.address &&
      returned.widthBefore === returned.widthAfter &&
      returned.project &&
      returned.focus === 'Browser options',
    returned,
  )
  const offHidden = (await toggle.count()) === 0
  await go(blog, 'vis6-blog')
  await settings()
  await page.getByRole('switch', { name: 'Recent sites' }).click()
  await back()
  await toggle.click()
  await step(
    'Recent sites apagado oculta ◷ y no registra visitas',
    offHidden && JSON.stringify(await menuHosts()) === JSON.stringify([host(shop)]),
    JSON.stringify(await menuHosts()),
  )
  await page.keyboard.press('Escape')

  await settings()
  await page.getByRole('button', { name: 'Clear…', exact: true }).click()
  const prompt = await visible(page.getByText(`Clear recent sites for ${basename(root)}?`))
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  const kept = await visible(page.getByRole('button', { name: 'Clear…', exact: true }))
  await page.getByRole('button', { name: 'Clear…', exact: true }).click()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await step(
    'Clear… pide confirmación con el proyecto y vacía sus recientes',
    prompt &&
      kept &&
      (await page.getByRole('button', { name: 'Clear…', exact: true }).isDisabled()),
  )
  await page.getByRole('radio', { name: 'Keep page', exact: true }).click()
  await back()
  await step(
    'Sin recientes no hay ◷ y la página sigue abierta',
    (await toggle.count()) === 0 &&
      (await visible(frame.getByRole('heading', { name: 'vis6-blog' }))),
  )

  for (const query of ['browser', 'recientes']) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('textbox', { name: 'Search settings', exact: true }).click()
    const search = page.getByRole('dialog', { name: /Search settings/ })
    await search.getByRole('combobox').fill(query)
    await search.getByRole('option', { name: 'Recent sites', exact: true }).click()
    await step(
      `Buscar "${query}" encuentra Settings → Browser`,
      await visible(page.getByRole('heading', { name: 'Browser', exact: true })),
    )
    await back()
  }

  await page.reload({ waitUntil: 'domcontentloaded' })
  await openBrowser()
  await frame.getByRole('heading', { name: 'vis6-blog' }).waitFor()
  const agent = await api(processes(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'bun server.ts', origin: 'agent' }),
  })
  const openServer = footer.getByRole('button', { name: 'Open server', exact: true })
  await step(
    'Keep page tras recarga conserva la página y ofrece el servidor nuevo',
    agent.ok &&
      (await visible(openServer, 30_000)) &&
      (await visible(frame.getByRole('heading', { name: 'vis6-blog' }))),
  )
  await shot('keep-page')
  await openServer.click()
  await step(
    'El pie abre el servidor del proyecto',
    await visible(frame.getByRole('heading', { name: 'vis6-agent' })),
  )
}
