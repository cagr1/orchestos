import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { run } from '../lib.mjs'

// Without ORCHESTOS_GATE_SITE: the same layers as prueba6c, a grain, a line without mouse and a drawn cursor.
const fixture = `<!doctype html><head><style>
body{margin:0;position:relative;height:2000px}
.grain{position:fixed;inset:0;z-index:80;pointer-events:none;background:#0001}
.gold-line{position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none}
.cursor{position:fixed;left:0;top:0;width:16px;height:16px;margin:-8px;z-index:90;pointer-events:none;background:#fff}
.badge{position:fixed;left:40px;top:400px;width:80px;height:80px;pointer-events:none!important;background:teal}
#low{position:absolute;top:900px}
main{padding:40px}</style></head><body><div class="grain"></div>
<svg class="gold-line"><path d="M20 250 H900" fill="none" stroke="goldenrod" stroke-width="4"/></svg>
<main><h1>Title</h1><button>Order</button><h2 id="low">Low</h2></main><div class="badge"></div><div class="cursor"></div>
<script>addEventListener('mousemove',(e)=>{document.querySelector('.cursor').style.translate=e.clientX+'px '+e.clientY+'px'})</script></body>`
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

/** El selector del Browser alcanza capas sin ratón, salta las vacías y cambia de capa con las flechas. */
export default async function browserPickLayers({ page, api, step, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-layers-')))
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

  // A note belongs to a chat: without one, Select element is disabled.
  const seeded = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ agent: 'claude', projectId: project.id, title: 'Layers' }),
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
  const frame = panel.frameLocator('iframe[title="Preview"]')
  const path = frame.locator('.gold-line path')
  await path.waitFor({ state: 'attached', timeout: 10_000 })
  await page.waitForTimeout(2_000)
  await page.evaluate(() => {
    window.__picks = []
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'orchestos:pick') window.__picks.push(event.data.element)
    })
  })
  const lastPick = () => page.evaluate(() => window.__picks.at(-1))

  // A point where the stroke is over plain background, in coordinates of the iframe.
  const point = await path.evaluate((el) => {
    const matrix = el.getScreenCTM()
    const total = el.getTotalLength()
    for (let i = 1; i < 400; i++) {
      const p = el.getPointAtLength((total * i) / 400).matrixTransform(matrix)
      if (p.x > 30 && p.y > 60 && p.x < innerWidth - 30 && p.y < innerHeight - 60)
        if (/^(HTML|BODY|MAIN|SECTION|DIV)$/.test(document.elementFromPoint(p.x, p.y)?.tagName))
          return { x: p.x, y: p.y }
    }
    return null
  })
  if (!point) throw new Error('the line has no visible point')
  const box = await panel.locator('iframe[title="Preview"]').boundingBox()
  const at = [box.x + point.x, box.y + point.y]
  const label = frame.locator('html > div > span').last()

  await panel.getByRole('button', { name: 'Select element', exact: true }).click()
  await page.mouse.move(at[0] - 2, at[1])
  await page.mouse.move(...at)
  // The drawn cursor trails behind; the next move finds it under the pointer.
  await page.waitForTimeout(700)
  await page.mouse.move(at[0], at[1] + 1)
  await step(
    'Apunta a la línea, no al grano',
    (await label.textContent()).startsWith('path ↑↓'),
    await label.textContent(),
  )
  const first = await label.textContent()
  await shot('line')
  await page.keyboard.press('ArrowDown')
  await step(
    'Flecha abajo baja una capa sin clic previo',
    (await label.textContent()) !== first,
    await label.textContent(),
  )
  await page.mouse.move(...at)
  await page.keyboard.press('ArrowUp')
  await step('Flecha arriba vuelve', (await label.textContent()) === first)
  await page.mouse.click(...at)
  await page.waitForFunction(() => window.__picks.length > 0)
  const pick = await lastPick()
  await step('El clic elige la línea', pick.tag === 'path', JSON.stringify(pick.selector))
  await shot('picked')
  const saveNote = async () => {
    const note = panel.locator('[data-note-editor]')
    await note.waitFor()
    await page.keyboard.press('Enter')
    await note.waitFor({ state: 'detached' })
  }
  // Saving gives the keyboard back to the page: the arrows below depend on it.
  await saveNote()

  for (let i = 0; i < 5 && !(await label.textContent()).startsWith('div.grain'); i++)
    await page.keyboard.press('ArrowUp')
  await step(
    'Flecha arriba alcanza el grano',
    (await label.textContent()).startsWith('div.grain'),
    await label.textContent(),
  )
  const heading = await frame.locator('h1').first().boundingBox()
  await page.mouse.click(heading.x + 12, heading.y + heading.height / 2)
  await page.waitForFunction(() => window.__picks.length > 1)
  const text = await lastPick()
  await step('Un texto se sigue eligiendo al primer clic', !!text.text, `${text.selector}`)
  await saveNote()
  if (!site) {
    await page.mouse.move(box.x + 60, box.y + 420)
    await page.mouse.move(box.x + 100, box.y + 460, { steps: 4 })
    await step(
      'Un adorno fijo e inmóvil se elige, aunque ignore el ratón con !important',
      (await label.textContent()).startsWith('div.badge'),
      await label.textContent(),
    )
    await page.mouse.move(box.x + 60, box.y + 60)
    await page.mouse.wheel(0, 860)
    await page.waitForTimeout(500)
    await page.keyboard.press('ArrowDown')
    await step(
      'Tras desplazar, las flechas parten de lo que hay bajo el puntero',
      !(await label.textContent()).includes(' 0/'),
      await label.textContent(),
    )
    await frame.getByRole('button', { name: 'Order' }).focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__picks.length > 2)
    await step('Enter elige el control enfocado', (await lastPick()).tag === 'button')
    await saveNote()
  }
  await page.keyboard.press('Escape')
  await step(
    'Al salir, la página recupera su ratón',
    (await frame.locator('.gold-line').evaluate((el) => getComputedStyle(el).pointerEvents)) ===
      'none',
  )
}
