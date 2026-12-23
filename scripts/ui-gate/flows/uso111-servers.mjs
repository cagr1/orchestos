import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

/** USO.111 — el botón del pie muestra, abre y detiene los servidores de todos los proyectos. */
export default async function uso111Servers({ page, api, step, visible, cleanup, shot }) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-uso111-')))
  const fixtures = ['a', 'b'].map((key) => ({
    key,
    root: join(temp, `${basename(temp)}-${key}`),
    heading: `uso111-${key}`,
  }))
  const [a, b] = fixtures
  const scope = (project) => `?project=${encodeURIComponent(project.id)}`
  const list = async (project) => (await api(`/api/dev-processes${scope(project)}`)).data ?? []
  cleanup(async () => {
    for (const { project } of fixtures) {
      if (!project) continue
      for (const server of await list(project)) {
        if (server.code === null)
          await api(`/api/dev-processes/${encodeURIComponent(server.id)}/stop${scope(project)}`, {
            method: 'POST',
          })
      }
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    rmSync(temp, { recursive: true, force: true })
  })
  for (const fixture of fixtures) {
    run('git', ['init', '-q', fixture.root], temp)
    writeFileSync(
      join(fixture.root, 'server.mjs'),
      `import { createServer } from 'node:http'
createServer((_, response) => {
  response.setHeader('content-type', 'text/html')
  response.end('<!doctype html><h1>${fixture.heading}</h1>')
}).listen(Number(process.env.PORT), () => console.log('http://localhost:' + process.env.PORT + '/'))
`,
    )
    run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', fixture.root], process.cwd())
    fixture.project = (await api('/api/projects')).data.find((item) => item.path === fixture.root)
    if (!fixture.project) throw new Error('fixture was not registered')
    // El argumento distingue la pestaña de cada proyecto.
    const started = await api(`/api/dev-processes${scope(fixture.project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: `node server.mjs ${fixture.key}` }),
    })
    if (!started.ok) throw new Error(`server ${fixture.key} did not start: ${started.status}`)
  }

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const select = (fixture) =>
    page.getByRole('button', { name: basename(fixture.root), exact: true }).click()
  await select(a)

  const entry = page.locator('[data-dev-servers-entry]')
  const groups = page.locator('[data-server-project]')
  const group = (fixture) => page.locator(`[data-server-project="${fixture.project.id}"]`)
  const tab = (fixture) =>
    page.getByRole('tab', { selected: true }).filter({ hasText: `node server.mjs ${fixture.key}` })
  const openPopover = async () => {
    await entry.click()
    await groups.first().waitFor()
  }

  await step(
    'El botón cuenta los servidores de los dos proyectos',
    await visible(entry.filter({ hasText: /^2$/ }), 30_000),
  )
  await openPopover()
  await step(
    'El proyecto actual sale primero',
    (await groups.first().getAttribute('data-server-project')) === a.project.id &&
      (await groups.count()) === 2,
  )
  await shot('popover')

  await group(b).getByRole('button', { name: 'Logs', exact: true }).click()
  await step('Logs de B cambia a B y muestra su pestaña', await visible(tab(b)))
  await select(a)

  await openPopover()
  await group(b).getByRole('button', { name: 'Open', exact: true }).click()
  await step(
    'Open de B cambia a B y el Browser muestra su página',
    (await visible(
      page
        .frameLocator('iframe[title="Preview"]:visible')
        .getByRole('heading', { name: b.heading }),
      60_000,
    )) && (await visible(tab(b))),
  )

  await openPopover()
  await group(a).getByRole('button', { name: 'Stop', exact: true }).click()
  await entry.filter({ hasText: /^1$/ }).waitFor({ timeout: 15_000 })
  const alive = (await list(b.project)).find((server) => server.code === null)
  const stopped = (await list(a.project)).every((server) => server.code !== null)
  const response = alive?.url ? await fetch(alive.url) : undefined
  await step(
    'Desde B, Stop de A detiene solo A y B sigue respondiendo',
    (await visible(tab(b))) &&
      stopped &&
      response?.ok === true &&
      (await response.text()).includes(b.heading),
  )
}
