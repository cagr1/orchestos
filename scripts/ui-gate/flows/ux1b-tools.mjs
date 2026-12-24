import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

export default async function ux1bTools({ page, api, step, visible, cleanup, shot }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ux1b-')))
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
  writeFileSync(join(root, 'index.html'), '<!doctype html><h1>ux1b-page</h1>')
  mkdirSync(join(root, 'nested'))
  writeFileSync(join(root, 'nested', 'fixture.txt'), 'UX.1b')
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
    await visible(preview.getByRole('heading', { name: 'ux1b-page' }), 60_000),
  )

  await page.setViewportSize({ width: 1024, height: 800 })
  const strip = page.locator('[data-dev-session-tabs]')
  const tools = page.getByRole('tablist', { name: 'Dev tools' })
  const browser = tools.getByRole('tab', { name: 'Browser' })
  const terminal = tools.getByRole('tab', { name: 'Terminal' })
  const files = tools.getByRole('tab', { name: 'Files' })
  const diff = tools.getByRole('tab', { name: 'Diff' })
  const history = tools.getByRole('tab', { name: 'History' })
  const shell = page.getByRole('region', { name: 'Project terminal' })
  const frame = panel.locator('iframe[title="Preview"]')
  const selected = async (tab) => (await tab.getAttribute('aria-selected')) === 'true'
  const focused = (tab) => tab.evaluate((element) => element === document.activeElement)
  const shellSockets = []
  page.on('websocket', (socket) => {
    if (!socket.url().includes('kind=shell')) return
    const connection = { closed: false }
    shellSockets.push(connection)
    socket.on('close', () => {
      connection.closed = true
    })
  })
  await step(
    'Browser solo aparece en el selector y el recurso inicial está montado',
    (await strip.getByRole('tab', { name: 'Browser', exact: true }).count()) === 0 &&
      (await selected(browser)),
  )
  await frame.evaluate((node) => {
    const state = { node, mounts: 1, loads: 0 }
    window.ux1bFrame = state
    node.addEventListener('load', () => {
      state.loads += 1
    })
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const added of change.addedNodes) {
          if (!(added instanceof Element)) continue
          if (added.matches('iframe[title="Preview"]')) state.mounts += 1
          state.mounts += added.querySelectorAll('iframe[title="Preview"]').length
        }
      }
    })
    observer.observe(node.closest('[data-dev-browser-workspace]'), {
      childList: true,
      subtree: true,
    })
  })
  await terminal.click()
  const terminalInput = shell.locator('.xterm-helper-textarea')
  await terminalInput.waitFor()
  await shell.getByRole('status', { name: 'Iniciando terminal' }).waitFor({ state: 'hidden' })
  await terminalInput.pressSequentially('export UX1B_CONTINUITY=retained; echo ux1b-ready')
  await terminalInput.press('Enter')
  await shell
    .locator('.xterm-rows > div')
    .filter({ hasText: /^ux1b-ready$/ })
    .waitFor()
  await files.click()
  await step(
    'Archivos conserva sus accesos y oculta la URL',
    (await visible(page.locator('[data-dev-inspector]:visible'))) && !(await panel.isVisible()),
  )
  await page.getByText('nested', { exact: true }).click()
  const nestedFile = page.locator('[data-explorer-file="nested/fixture.txt"]')
  await nestedFile.waitFor()
  await browser.click()
  await step(
    'Volver con ratón conserva el nodo, un montaje y cero recargas',
    await frame.evaluate((node) => {
      const { node: original, mounts, loads } = window.ux1bFrame
      return original === node && mounts === 1 && loads === 0
    }),
  )
  await shot('browser-1024')
  await page.setViewportSize({ width: 979, height: 800 })
  await shot('browser-979')

  await browser.focus()
  for (const [key, expected] of [
    ['ArrowRight', terminal],
    ['ArrowRight', files],
    ['ArrowRight', diff],
    ['ArrowRight', history],
    ['ArrowRight', browser],
    ['ArrowLeft', history],
    ['Home', browser],
    ['End', history],
    ['Home', browser],
  ]) {
    await page.keyboard.press(key)
    await step(
      `${key} mueve foco y selección`,
      (await focused(expected)) &&
        (await selected(expected)) &&
        (await tools.getByRole('tab', { selected: true }).count()) === 1 &&
        (await tools.locator('button[tabindex="0"]').count()) === 1,
    )
  }
  await step(
    'El teclado conserva el mismo iframe sin nuevos montajes ni cargas',
    await frame.evaluate((node) => {
      const { node: original, mounts, loads } = window.ux1bFrame
      return original === node && mounts === 1 && loads === 0
    }),
  )
  await files.click()
  await step('Archivos conserva la carpeta expandida', await visible(nestedFile))
  await terminal.click()
  await terminalInput.focus()
  await terminalInput.pressSequentially('echo "$UX1B_CONTINUITY"')
  await terminalInput.press('Enter')
  const output = shell.locator('.xterm-rows > div').filter({ hasText: /^retained$/ })
  await step(
    'La misma conexión conserva el proceso de Terminal',
    (await visible(output)) && shellSockets.length === 1 && !shellSockets[0].closed,
    JSON.stringify({ connections: shellSockets }),
  )
  await shot('terminal-979')
  await page.getByRole('button', { name: 'Toggle right panel' }).click()
  await step(
    'Ocultar no deja nada a la derecha',
    !(await panel.isVisible()) && !(await nestedFile.isVisible()) && !(await selected(files)),
  )
  await files.click()
  await step(
    'Archivos conserva su carpeta expandida',
    (await selected(files)) && (await visible(nestedFile)) && !(await panel.isVisible()),
  )
}
