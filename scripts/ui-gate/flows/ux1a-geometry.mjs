import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

/** UX.1a — reparto por breakpoints, arrastre sobre el iframe sin recargarlo y 125 % de zoom. */
export default async function ux1aGeometry({ page, api, step, visible, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ux1a-')))
  let project
  cleanup(async () => {
    if (project) {
      const path = `/api/dev-processes?project=${encodeURIComponent(project.id)}`
      for (const server of (await api(path)).data ?? [])
        if (server.code === null)
          await api(
            `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`,
            { method: 'POST' },
          )
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(join(root, 'index.html'), '<!doctype html><h1>ux1a-page</h1>')
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('fixture was not registered')

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.removeItem('orchestos-dev-widths'))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  await panel.getByRole('button', { name: `Start ${basename(root)}`, exact: true }).click()
  const preview = panel.frameLocator('iframe[title="Preview"]')
  await step(
    'Arranca y muestra la página',
    await visible(preview.getByRole('heading', { name: 'ux1a-page' }), 60_000),
  )

  const measure = () =>
    page.evaluate(() => {
      const rect = (selector) => {
        const node = document.querySelector(selector)
        if (!node) return null
        const box = node.getBoundingClientRect()
        return box.width > 0 ? box : null
      }
      const nav = rect('[data-resizable-aside="left"]')
      const right = rect('[data-dev-preview]')
      const navWidth = nav ? Math.round(nav.width) : 0
      const rightWidth = right ? Math.round(right.width) : 0
      return {
        nav: navWidth,
        thread: right ? Math.round(right.left) - (nav ? Math.round(nav.right) : 0) : 0,
        right: rightWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      }
    })
  const table = [
    [1440, 256, 639, 545],
    [1280, 256, 553, 471],
    [1024, 244, 420, 360],
    [979, 0, 529, 450],
    [780, 0, 420, 360],
    [779, 0, 0, 779],
    [1440, 256, 639, 545],
  ]
  for (const [width, nav, thread, right] of table) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(250)
    const got = await measure()
    await step(
      `${width}: nav ${nav} / hilo ${thread} / derecha ${right}`,
      Math.abs(got.nav - nav) <= 1 &&
        Math.abs(got.right - right) <= 1 &&
        (width < 780 || Math.abs(got.thread - thread) <= 1) &&
        !got.overflow,
      JSON.stringify(got),
    )
    await shot(`w${width}`)
  }

  await page.evaluate(() => {
    window.__previewLoads = 0
    document.querySelector('iframe[title="Preview"]')?.addEventListener('load', () => {
      window.__previewLoads += 1
    })
  })
  const dragOverIframe = async (distance) => {
    const handle = panel.locator('hr[role="separator"]').first()
    const box = await handle.boundingBox()
    const y = box.y + box.height / 2
    const before = (await measure()).right
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + distance / 2, y, { steps: 5 })
    await page.mouse.move(box.x + box.width / 2 + distance, y, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(250)
    return { before, after: (await measure()).right }
  }
  const drag = await dragOverIframe(120)
  await step(
    'Arrastre que termina sobre el iframe cambia el ancho sin recargarlo',
    drag.after < drag.before - 50 && (await page.evaluate(() => window.__previewLoads)) === 0,
    JSON.stringify(drag),
  )
  await shot('after-drag')

  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25'
  })
  await page.waitForTimeout(250)
  const zoomed = await dragOverIframe(100)
  await step(
    '125 %: el arrastre sigue y no recarga',
    zoomed.after !== zoomed.before && (await page.evaluate(() => window.__previewLoads)) === 0,
    JSON.stringify(zoomed),
  )
  await shot('zoom-125')
  await page.evaluate(() => {
    document.documentElement.style.zoom = ''
  })
}
