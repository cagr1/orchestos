import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

/** UX.1c — destino caído: superficie Unavailable con Retry y Start; Start vuelve a la página pedida. */
export default async function ux1cUnavailable({ page, api, step, visible, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ux1c-')))
  let project
  const processes = () => `/api/dev-processes?project=${encodeURIComponent(project.id)}`
  const stopAll = async () => {
    for (const server of (await api(processes())).data ?? [])
      if (server.code === null)
        await api(
          `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`,
          { method: 'POST' },
        )
  }
  cleanup(async () => {
    if (project) {
      await stopAll()
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(join(root, 'index.html'), '<!doctype html><h1>ux1c-page</h1>')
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
  await panel.getByRole('button', { name: `Start ${basename(root)}`, exact: true }).click()
  const preview = panel.frameLocator('iframe[title="Preview"]')
  await step(
    'Arranca y muestra la página',
    await visible(preview.getByRole('heading', { name: 'ux1c-page' }), 60_000),
  )

  await stopAll()
  await panel.getByRole('button', { name: 'Reload', exact: true }).click()
  await step(
    'Servidor parado → Unavailable',
    await visible(panel.getByText('Unavailable', { exact: true }), 20_000),
  )
  await step(
    'Retry y Start visibles',
    (await visible(panel.getByRole('button', { name: 'Retry', exact: true }))) &&
      (await visible(panel.getByRole('button', { name: 'Start', exact: true }))),
  )
  await shot('unavailable')

  await panel.getByRole('button', { name: 'Start', exact: true }).click()
  await step(
    'Start vuelve a la página pedida',
    await visible(preview.getByRole('heading', { name: 'ux1c-page' }), 60_000),
  )
  await shot('restored')
}
