import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run, writeGateRoles } from '../lib.mjs'

const samples = {
  'app.ts': `import { readFile } from 'node:fs/promises'

export interface User {
  id: number
  name: string
}

/** Loads users and keeps the active ones. */
export async function activeUsers(path: string): Promise<User[]> {
  const raw = JSON.parse(await readFile(path, 'utf8')) as { users: User[] }
  return raw.users.filter((user) => user.id > 0 && /\\w+/.test(user.name))
}
`,
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Demo</title>
    <style>
      body { margin: 0; color: #333; }
    </style>
  </head>
  <body class="page" data-mode="dark">
    <h1 id="title">Hello</h1>
    <script>
      document.getElementById('title').textContent = 'Hi ' + (1 + 2)
    </script>
  </body>
</html>
`,
  'style.css': `body { color: #abc; }
html { display: block; }
`,
  'main.py': `from dataclasses import dataclass


@dataclass
class Point:
    x: float
    y: float

    def scale(self, factor: float) -> "Point":
        # Returns a new point
        return Point(self.x * factor, self.y * factor)


if __name__ == "__main__":
    print([Point(1, 2).scale(n) for n in range(3)])
`,
}

export default async function editorLanguages({ page, api, step, shot, cleanup }) {
  page.setDefaultTimeout(15_000)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ui-editor-languages-')))
  writeFileSync(join(root, '.gitignore'), '.orchestos/\n')
  for (const [name, text] of Object.entries(samples)) writeFileSync(join(root, name), text)
  run('git', ['init', '-q'], root)
  run('git', ['add', '.'], root)
  run(
    'git',
    ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.test', 'commit', '-qm', 'fixture'],
    root,
  )
  writeFileSync(
    join(root, 'app.ts'),
    samples['app.ts']
      .replace('  name: string\n', '  name: string\n  email?: string\n')
      .replace('user.id > 0', 'user.id >= 0'),
  )
  writeFileSync(join(root, 'style.css'), 'html { display: block; }\n')
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  writeGateRoles(root)
  const project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('editor fixture missing')
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  const session = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ projectId: project.id, agent: 'codex', title: 'Editor fixture' }),
  })
  if (!session.ok) throw new Error('editor session missing')
  const capture = async (theme) => {
    await page.evaluate(
      ({ projectId, sessionId, theme }) => {
        localStorage.setItem('orchestos-theme', theme)
        localStorage.removeItem('orchestos-appearance')
        localStorage.setItem('orchestos-last-dev', JSON.stringify({ projectId, sessionId }))
      },
      { projectId: project.id, sessionId: session.data.id, theme },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    for (const name of Object.keys(samples)) {
      await page.getByRole('button', { name: 'Files', exact: true }).click()
      await page.locator(`[data-explorer-file="${name}"]`).dblclick()
      const editor = page.locator(`[data-file-editor] [aria-label="${name}"]`)
      await editor.waitFor()
      await page.waitForTimeout(600)
      const colors = await editor.evaluate(
        (el) =>
          new Set([...el.querySelectorAll('span')].map((span) => getComputedStyle(span).color))
            .size,
      )
      await step(`${theme} ${name} has syntax colors`, colors >= 4, `${colors} colors`)
      if (name === 'index.html') {
        // CSS dentro de <style> con la paleta CSS de VS Code: selector dorado (oscuro) o granate (claro).
        const selector = await editor
          .locator('.cm-line span', { hasText: /^body$/ })
          .first()
          .evaluate((el) => getComputedStyle(el).color)
        const expected = theme === 'light' ? 'rgb(128, 0, 0)' : 'rgb(215, 186, 125)'
        await step(
          `${theme} CSS selector in <style> uses the CSS palette`,
          selector === expected,
          selector,
        )
      }
      if (name === 'app.ts') {
        const bg = (selector) =>
          page
            .locator(selector)
            .first()
            .evaluate((el) => getComputedStyle(el).backgroundColor)
        const editorBg = await bg('[data-file-editor] .cm-editor')
        const asideBg = await bg('aside, [data-orca-right-inspector]')
        await step(
          `${theme} editor background differs from aside`,
          editorBg !== asideBg,
          `${editorBg} vs ${asideBg}`,
        )
        const footer = (await page.locator('[data-dev-file-panel] footer').innerText()).trim()
        await step(`${theme} footer shows the full path`, footer === `${root}/app.ts`, footer)
      }
      await shot(`${theme}-${name.replace('.', '-')}`)
    }
    await page.getByRole('button', { name: 'Diff', exact: true }).click()
    await page.locator('[data-diff-file="app.ts"]').click()
    await page.locator('[data-dev-diff-panel] .cm-editor').first().waitFor()
    await page.waitForTimeout(600)
    const changedText = page.locator('[data-dev-diff-panel] .cm-changedText').first()
    const charBg = (await changedText.count())
      ? await changedText.evaluate((el) => getComputedStyle(el).backgroundColor)
      : 'none'
    await step(
      `${theme} diff highlights the changed characters`,
      /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/.test(charBg),
      charBg,
    )
    const deletedColors = await page
      .locator('[data-dev-diff-panel] .cm-deletedChunk', { hasText: 'return' })
      .first()
      .evaluate(
        (el) =>
          new Set([...el.querySelectorAll('span')].map((span) => getComputedStyle(span).color))
            .size,
      )
    await step(
      `${theme} deleted lines keep syntax colors`,
      deletedColors >= 3,
      `${deletedColors} colors`,
    )
    await page.locator('[data-diff-file="style.css"]').click()
    const cssDeleted = page
      .locator('[data-dev-diff-panel] .cm-deletedChunk', { hasText: 'body' })
      .locator('span', { hasText: /^body$/ })
      .first()
    await cssDeleted.waitFor()
    const cssColor = await cssDeleted.evaluate((el) => getComputedStyle(el).color)
    const cssExpected = theme === 'light' ? 'rgb(128, 0, 0)' : 'rgb(215, 186, 125)'
    await step(`${theme} deleted CSS keeps the CSS palette`, cssColor === cssExpected, cssColor)
    await page.locator('[data-diff-file="app.ts"]').click()
    await shot(`${theme}-diff-unified`)
    await page.getByRole('button', { name: 'Split', exact: true }).click()
    await page.waitForTimeout(600)
    await shot(`${theme}-diff-split`)
    await page.getByRole('button', { name: 'Unified', exact: true }).click()
  }
  for (const theme of ['orchestos', 'graphite', 'carbon', 'light']) await capture(theme)
}
