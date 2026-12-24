import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { run } from '../lib.mjs'

// Without ORCHESTOS_GATE_SITE: state a reload would lose (an open menu, a typed field) and a page that listens to keys.
const fixture = `<!doctype html><head><style>
body{margin:0;height:2400px;font:16px sans-serif;background:#fafafa}nav{position:sticky;top:0;background:#234;color:#fff;padding:12px}
.menu{display:none;position:absolute;top:44px;left:12px;background:gold;color:#000;padding:16px}.open .menu{display:block}
h1{margin:160px 24px 24px}.list{position:absolute;left:320px;top:200px;width:160px;height:120px;overflow:auto;background:#ddd}.list p{height:900px;margin:0}
.card{margin:0 24px;width:220px;height:120px;background:teal;color:#fff}</style></head><body>
<nav><button id="b">Menu</button><div class="menu">Item A</div></nav><h1>Title</h1><div class="card">Card</div><input id="i"><div class="list"><p>List</p></div>
<script>window.keys=0;window.downs=0;addEventListener('keydown',(e)=>{if(e.key.length===1)window.keys++});addEventListener('pointerdown',()=>window.downs++)
b.onclick=()=>document.body.classList.add('open')</script></body>`
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' }

function serve(root) {
  return new Promise((done) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (!root) {
        res.setHeader('content-type', 'text/html')
        return res.end(fixture)
      }
      const file = resolve(root, `.${path === '/' ? '/index.html' : path}`)
      if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
        res.statusCode = 404
        return res.end()
      }
      res.setHeader('content-type', types[file.split('.').pop()] ?? 'application/octet-stream')
      res.end(readFileSync(file))
    }).listen(0, '127.0.0.1', () => done(server))
  })
}

/** Share of pixels that differ between two PNGs, compared at the size of the first. */
const difference = (page, a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const load = async (data) => {
        const image = new Image()
        image.src = `data:image/png;base64,${data}`
        await image.decode()
        return image
      }
      const [first, second] = [await load(a), await load(b)]
      const pixels = (image) => {
        const context = new OffscreenCanvas(first.width, first.height).getContext('2d')
        context.drawImage(image, 0, 0, first.width, first.height)
        return context.getImageData(0, 0, first.width, first.height).data
      }
      const [p, q] = [pixels(first), pixels(second)]
      let changed = 0
      for (let i = 0; i < p.length; i += 4)
        if (
          Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) >
          90
        )
          changed++
      return (changed / (p.length / 4)) * 100
    },
    [a.toString('base64'), b.toString('base64')],
  )

/** Se dibuja sobre la página viva y el chat recibe la misma imagen que ve el usuario, con los elementos señalados. */
export default async function browserDraw({ page, api, step, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-draw-')))
  const site = process.env.ORCHESTOS_GATE_SITE
  const server = await serve(site ? realpathSync(site) : null)
  let project
  cleanup(async () => {
    server.closeAllConnections()
    server.close()
    if (project)
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('fixture was not registered')

  const seeded = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ agent: 'claude', projectId: project.id, title: 'Draw' }),
  })
  if (!seeded.ok || !seeded.data.id) throw new Error(`create session: ${JSON.stringify(seeded)}`)
  await page.evaluate((last) => localStorage.setItem('orchestos-last-dev', JSON.stringify(last)), {
    projectId: project.id,
    sessionId: seeded.data.id,
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  const address = panel.locator('header input').first()
  await address.fill(`http://localhost:${server.address().port}/`)
  await address.press('Enter')
  const iframe = panel.locator('iframe[title="Preview"]')
  const frame = panel.frameLocator('iframe[title="Preview"]')
  await frame.locator('h1').first().waitFor({ timeout: 10_000 })
  await page.waitForTimeout(2_000)
  const box = await iframe.boundingBox()
  const tool = (name) => panel.getByRole('button', { name, exact: true })
  const drag = async (from, to) => {
    await page.mouse.move(box.x + from[0], box.y + from[1])
    await page.mouse.down()
    await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 })
    await page.mouse.up()
  }
  await page.evaluate(() => {
    window.__results = []
    window.__counts = []
    window.addEventListener('message', ({ data }) => {
      if (data?.type === 'orchestos:draw-result') window.__results.push(data)
      if (data?.type === 'orchestos:draw-state') window.__counts.push(data.count)
    })
  })
  // The page is another process: its messages arrive after the click that caused them.
  const settle = () => page.waitForTimeout(250)
  const count = async () => {
    await settle()
    return page.evaluate(() => window.__counts.at(-1) ?? 0)
  }
  const choose = async (name) => {
    await tool(name).click()
    await settle()
  }
  if (!site) {
    await frame.locator('#b').click()
    await frame.locator('#i').fill('typed')
  }
  const before = site
    ? null
    : await frame.locator('body').evaluate(() => [window.keys, window.downs])

  await choose('Draw')
  await shot('toolbar')
  await choose('Rectangle')
  await drag([20, 220], [260, 380])
  await choose('Arrow')
  await drag([300, 420], [60, 226])
  await choose('Pen')
  await drag([30, 450], [200, 480])
  await step('Tres trazos', (await count()) === 3, String(await count()))
  await choose('Text')
  await page.mouse.click(box.x + 60, box.y + 520)
  await page.keyboard.type('Bigger')
  await page.keyboard.press('Enter')
  await step('El texto cuenta como trazo', (await count()) === 4, String(await count()))
  await choose('Eraser')
  await page.mouse.click(box.x + 30, box.y + 450)
  await step('El borrador quita el trazo tocado', (await count()) === 3, String(await count()))
  await page.keyboard.press('ControlOrMeta+z')
  await step('Deshacer lo recupera', (await count()) === 4, String(await count()))
  if (before)
    await step(
      'La página no recibe teclas ni clics',
      JSON.stringify(await frame.locator('body').evaluate(() => [window.keys, window.downs])) ===
        JSON.stringify(before),
    )
  await shot('drawn')

  const scrolled = () => frame.locator('body').evaluate(() => window.scrollY)
  await page.mouse.move(box.x + 200, box.y + 300)
  await page.mouse.wheel(0, 90)
  await page.waitForTimeout(1_500)
  await step('La rueda desplaza la página', (await scrolled()) > 0, String(await scrolled()))

  for (const [label, clicks] of [
    ['Zoom out', 1],
    ['Zoom in', 2],
  ]) {
    await tool('Browser options').click()
    for (let i = 0; i < clicks; i++) await tool(label).click()
    await page.keyboard.press('Escape')
    await choose('Rectangle')
    await drag([80, 240], [220, 330])
    await settle()
    const drawn = await frame
      .locator('html > svg path')
      .last()
      .evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        const zoom = document.documentElement.style.zoom
        return { zoom, x, y, right: x + width, bottom: y + height }
      })
    const off = Math.max(
      Math.abs(drawn.x - 80),
      Math.abs(drawn.y - 240),
      Math.abs(drawn.right - 220),
      Math.abs(drawn.bottom - 330),
    )
    await step(
      `${label}: el trazo cae bajo el puntero`,
      drawn.zoom !== '1' && off < 5,
      JSON.stringify(drawn),
    )
    await page.keyboard.press('ControlOrMeta+z')
  }
  await tool('Browser options').click()
  await tool('Reset zoom').click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1_000)
  await step('Siguen los cuatro trazos', (await count()) === 4, String(await count()))

  if (!site) {
    const list = frame.locator('.list')
    const at = await list.boundingBox()
    await page.mouse.move(at.x + 60, at.y + 60)
    await page.mouse.wheel(0, 200)
    await settle()
    const inner = await list.evaluate((el) => el.scrollTop)
    await step('La rueda desplaza una lista interna', inner === 200, String(inner))
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await settle()
  const bar = panel.getByRole('toolbar', { name: 'Drawing' }).locator('../..')
  if (await bar.isVisible()) {
    const spill = await bar.evaluate((el) => el.scrollWidth - el.clientWidth)
    await step('La barra cabe en 390 px', spill <= 0, String(spill))
    await shot('narrow')
  } else await shot('narrow-hidden')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(800)

  await panel.getByPlaceholder('What to change').fill('Make it bigger')
  // A body read as a blob is not kept by the browser: it is copied on its way.
  let image
  await page.route('**/preview-capture', async (route) => {
    const answer = await route.fetch()
    image = await answer.body()
    await route.fulfill({ response: answer })
  })
  const response = page.waitForResponse((r) => r.url().includes('/preview-capture'), {
    timeout: 30_000,
  })
  // The toolbar floats over the frame: it is hidden only for the reference shot.
  const visible = await iframe.evaluate((el) => {
    const { width, height } = el.getBoundingClientRect()
    return { width, height }
  })
  const toolbar = panel.getByRole('toolbar', { name: 'Drawing' }).locator('../..')
  await toolbar.evaluate((el) => {
    el.style.opacity = '0'
  })
  // A scene that never stops would move between this shot and the one that is sent.
  await frame.locator('body').evaluate(() => void window.gsap?.globalTimeline.pause())
  const seen = await page.screenshot({ clip: { x: box.x, y: box.y, ...visible } })
  await toolbar.evaluate((el) => {
    el.style.opacity = ''
  })
  const send = panel.getByRole('button', { name: 'Add to chat', exact: true })
  if (await send.isDisabled()) throw new Error('no chat session to send to')
  await send.click()
  const captured = await response
  await step('El servidor devuelve la imagen', captured.status() === 200, String(captured.status()))
  const percent = await difference(page, seen, image)
  await step('La imagen es lo que ve el usuario', percent < 1.5, `${percent.toFixed(2)} % distinto`)
  const result = await page.evaluate(() => window.__results.at(-1))
  const targets = result.marks.map(
    ({ tool, elements }) => `${tool}: ${elements.map((el) => el.selector).join(', ')}`,
  )
  await step('Cada marca dice qué señala', result.marks[0].elements.length > 0, targets.join(' | '))
  if (!site)
    await step(
      'La flecha señala el título y el rectángulo la tarjeta',
      result.marks[1].elements[0]?.tag === 'h1' &&
        result.marks[0].elements.some((el) => el.selector.includes('card')),
      targets.join(' | '),
    )
  await page.waitForTimeout(800)
  const draft = await page.locator('[data-composer-region]').first().innerText()
  const typed = await page
    .locator('[data-composer-region] textarea')
    .first()
    .inputValue()
    .catch(() => '')
  await step('El chat recibe el bloque', `${draft}${typed}`.includes('Make it bigger'))
  await step('Tras enviar no quedan trazos', (await count()) === 0, String(await count()))
  await shot('sent')

  // Con el Browser ampliado el composer está oculto: añadir un dibujo tiene que mostrarlo.
  const region = page.locator('[data-composer-region]').first()
  await region.locator('textarea').fill('')
  const attached = page.getByRole('button', { name: 'Remove attachment' })
  while (await attached.count()) await attached.first().click()
  const posts = []
  await page.route('**/api/**', async (route) => {
    const body = route.request().postData() ?? ''
    if (route.request().method() !== 'POST' || !body.includes('From the ')) return route.fallback()
    posts.push(body)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  const drawAndSend = async (name) => {
    await tool('Select element').click()
    const from = await iframe.boundingBox()
    await frame
      .locator('h1')
      .first()
      .click({ position: { x: 8, y: 8 } })
    await page.waitForTimeout(1_500)
    const chips = await page.locator('[data-browser-selection] > div').count()
    await step(`${name}: el elemento queda junto al mensaje`, chips === 1, String(chips))
    await tool('Draw').click()
    await page.waitForTimeout(400)
    await page.mouse.move(from.x + 60, from.y + 60)
    await page.mouse.down()
    await page.mouse.move(from.x + 220, from.y + 140, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    await shot(`${name}-both`)
    await panel.getByPlaceholder('What to change').fill(`From the ${name}`)
    await panel.getByRole('button', { name: 'Add to chat', exact: true }).last().click()
    await page.waitForTimeout(3_000)
    await shot(`${name}-added`)
    const button = region.getByRole('button', { name: 'Send message' })
    const visible = await button.isVisible()
    await step(`${name}: añadir el dibujo muestra el composer`, visible)
    if (!visible) return
    posts.length = 0
    await button.click()
    const said = page
      .locator('.select-text')
      .filter({ hasText: `From the ${name}` })
      .last()
    const read = await said.innerText({ timeout: 5_000 }).catch(() => '')
    await step(
      `${name}: el hilo muestra solo lo que dijo el usuario`,
      read.includes(`From the ${name}`) && !/Selector:|HTML:|Viewport:|Design feedback/.test(read),
      read,
    )
    await page.waitForTimeout(3_000)
    const blocks = posts[0]?.match(/## Design feedback/g)?.length ?? 0
    await step(
      `${name}: enviar manda el elemento y el dibujo en un mensaje`,
      posts.length === 1 && blocks === 2,
      `${posts.length} mensajes, ${blocks} bloques`,
    )
    await shot(`${name}-sent`)
  }
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await page.waitForTimeout(500)
  await drawAndSend('expanded')
  const titles = await page.getByRole('tab').allInnerTexts()
  await step(
    'La pestaña no lleva el bloque en el título',
    !titles.some((title) => title.includes('Design feedback')),
    titles.join(' | '),
  )
  await page.getByRole('button', { name: 'Split layout', exact: true }).click()
  await page.waitForTimeout(500)
  await shot('thread')
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await page.waitForTimeout(500)
  await page.setViewportSize({ width: 800, height: 900 })
  await page.waitForTimeout(500)
  await drawAndSend('narrow-expanded')
}
