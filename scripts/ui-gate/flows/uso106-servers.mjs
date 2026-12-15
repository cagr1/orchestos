import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

/** USO.106 — el Browser vacío lista los servidores detectados y ▶ arranca y abre la página con un clic. */
export default async function uso106Servers({ page, api, step, visible, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-uso106-')))
  const root = join(temp, basename(temp))
  let project
  cleanup(async () => {
    if (project) {
      const path = `/api/dev-processes?project=${encodeURIComponent(project.id)}`
      for (const server of (await api(path)).data ?? []) {
        if (server.code === null)
          await api(
            `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`,
            { method: 'POST' },
          )
      }
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    rmSync(temp, { recursive: true, force: true })
  })
  mkdirSync(join(root, 'replica'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><h1>uso106-root</h1>')
  writeFileSync(join(root, 'replica', 'index.html'), '<!doctype html><h1>uso106-replica</h1>')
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
  const rows = panel.locator('[data-server-row]')
  await rows.first().waitFor({ timeout: 15_000 })
  await step(
    'El Browser vacío lista la raíz y la subcarpeta',
    (await rows.count()) === 2 &&
      (await visible(
        panel.getByRole('button', { name: `Start ${basename(root)}`, exact: true }),
      )) &&
      (await visible(panel.getByRole('button', { name: 'Start replica', exact: true }))),
  )
  await shot('servers')
  await panel.getByRole('button', { name: 'Start replica', exact: true }).click()
  const preview = panel.frameLocator('iframe[title="Preview"]')
  await step(
    'Un clic arranca la subcarpeta y abre su página',
    await visible(preview.getByRole('heading', { name: 'uso106-replica' }), 60_000),
  )
  await shot('running')
}
