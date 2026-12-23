import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

export default async function explorerProjectSwitch({
  page,
  api,
  step,
  shot,
  cleanup,
  hidden,
  expectHttpError,
  note,
}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-explorer-switch-')))
  const projects = []
  cleanup(async () => {
    for (const project of projects) {
      const result = await api(`/api/projects/${project.id}/purge`, { method: 'POST' })
      if (!result.ok) throw new Error(`fixture purge failed: ${result.status}`)
    }
    const remaining = (await api('/api/projects')).data
    if (remaining.some((row) => projects.some((project) => row.id === project.id)))
      throw new Error('explorer fixture remains registered')
    rmSync(root, { recursive: true, force: true })
    if (existsSync(root)) throw new Error('explorer fixture remains on disk')
  })
  for (const name of ['project-a', 'project-b']) {
    const path = join(root, name)
    mkdirSync(join(path, 'shared'), { recursive: true })
    mkdirSync(join(path, 'vanishing'))
    writeFileSync(join(path, 'shared', `${name}-child.txt`), name)
    writeFileSync(join(path, `${name}.txt`), name)
    if (name === 'project-a') {
      for (const reserved of ['constructor', '__proto__']) {
        mkdirSync(join(path, reserved))
        writeFileSync(join(path, reserved, 'inner.txt'), reserved)
      }
    }
    run('git', ['init', '-q'], path)
    run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', path], process.cwd())
    const project = (await api('/api/projects')).data.find((row) => row.path === path)
    if (!project) throw new Error(`fixture not registered: ${name}`)
    projects.push(project)
  }
  const [a, b] = projects
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const select = (project) =>
    page.getByRole('button', { name: basename(project.path), exact: true }).click()
  const file = (path) => page.locator(`[data-explorer-file="${path}"]`)
  const inspector = page.locator('#dev-tool-panel-files')
  const folder = (name) => inspector.getByText(name, { exact: true })
  const search = inspector.getByPlaceholder('Find files', { exact: true })
  await select(a)
  await file('project-a.txt').waitFor()
  await folder('shared').click()
  await file('shared/project-a-child.txt').waitFor()
  for (const reserved of ['constructor', '__proto__']) {
    await folder(reserved).click()
    await file(`${reserved}/inner.txt`).waitFor()
  }
  await step(
    'reserved folder names expand and show their files',
    (await file('constructor/inner.txt').isVisible()) &&
      (await file('__proto__/inner.txt').isVisible()) &&
      (await page.getByRole('alert').count()) === 0,
  )
  writeFileSync(join(a.path, 'carta.html'), 'new')
  writeFileSync(join(a.path, 'shared', 'menu-data.js'), 'new')
  await file('carta.html').waitFor({ timeout: 10_000 })
  await file('shared/menu-data.js').waitFor({ timeout: 10_000 })
  rmSync(join(a.path, 'carta.html'))
  await file('carta.html').waitFor({ state: 'detached', timeout: 10_000 })
  await step(
    'files written or removed on disk show up without reloading and keep folders open',
    (await file('shared/project-a-child.txt').isVisible()) &&
      (await file('constructor/inner.txt').isVisible()),
  )
  await search.fill('project-a')
  await select(b)
  await file('project-b.txt').waitFor()
  await step(
    'a new project starts with its own tree, expansion and search',
    (await search.inputValue()) === '' &&
      (await file('project-a.txt').count()) === 0 &&
      (await file('shared/project-b-child.txt').count()) === 0 &&
      (await page.getByRole('alert').count()) === 0,
  )
  await folder('shared').click()
  await file('shared/project-b-child.txt').waitFor()
  await shot('project-b-tree')

  await select(a)
  await step(
    'returning to a project restores its file search',
    (await search.inputValue()) === 'project-a',
  )
  await search.clear()
  await step(
    'returning also restores expanded folders',
    await file('shared/project-a-child.txt').isVisible(),
  )
  await select(b)

  // The listing from before the deletion: otherwise the poll may remove the row before the click.
  const rootTree = /\/api\/explorer\/tree\?path=$/
  const stale = await api('/api/explorer/tree?path=', {
    headers: { 'x-orchestos-project-id': b.id },
  })
  await page.route(rootTree, (route) => route.fulfill({ json: stale.data }))
  rmSync(join(b.path, 'vanishing'), { recursive: true })
  expectHttpError(/\/api\/explorer\/tree\?path=vanishing$/)
  await folder('vanishing').click()
  const childError = page.getByRole('alert').filter({ hasText: /404/ })
  await childError.waitFor()
  await step(
    'child error stays beside its folder and preserves the rest of the tree',
    (await file('project-b.txt').isVisible()) &&
      (await file('shared/project-b-child.txt').isVisible()) &&
      (await childError.locator('..').getByRole('button', { name: 'vanishing' }).count()) === 1,
  )
  await shot('child-error')
  await page.unroute(rootTree)
  await folder('vanishing').waitFor({ state: 'detached', timeout: 10_000 })
  mkdirSync(join(b.path, 'vanishing'))
  writeFileSync(join(b.path, 'vanishing', 'back.txt'), 'back')
  await file('vanishing/back.txt').waitFor({ timeout: 15_000 })
  await step(
    'a deleted folder leaves the tree and loads again once recreated',
    (await childError.count()) === 0,
  )

  expectHttpError(/\/api\//)
  rmSync(b.path, { recursive: true })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const missing = page.getByRole('alert').filter({ hasText: /^Folder not found$/ })
  await missing.waitFor()
  await step(
    'missing active project shows one short error and remains registered',
    (await missing.count()) === 1 &&
      (await page.getByRole('button', { name: basename(b.path), exact: true }).isVisible()) &&
      (await api('/api/projects')).data.some((row) => row.id === b.id),
  )
  await shot('missing-project-b')
  const missingGitResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/project/git') &&
      response.request().headers()['x-orchestos-project-id'] === b.id,
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const missingGit = await missingGitResponse
  await missing.waitFor()
  await step(
    'missing project git status returns 410 without a request error in the composer',
    missingGit.status() === 410 && (await page.getByText(/Request failed/).count()) === 0,
  )
  const recoveredResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/project/git') &&
      response.request().headers()['x-orchestos-project-id'] === a.id,
  )
  await select(a)
  const recovered = await recoveredResponse
  if (!recovered.ok()) {
    const direct = await api('/api/explorer/tree?path=', {
      headers: { 'x-orchestos-project-id': a.id },
    })
    note(
      'project A recovery diagnostic',
      JSON.stringify({
        project: a,
        exists: existsSync(a.path),
        browserStatus: recovered.status(),
        browserBody: await recovered.text(),
        browserHeaders: recovered.headers(),
        direct,
      }),
    )
    throw new Error(`project A git status returned HTTP ${recovered.status()}`)
  }
  await page
    .getByText('This folder is not a git repository. Agents need git to run tasks.', {
      exact: true,
    })
    .waitFor()
  await file('project-a.txt').waitFor()
  await step(
    'chat does not show a cached 410 after returning to project A',
    (await page.getByText(/Request failed \(410\)/).count()) === 0,
  )
  await folder('shared').click()
  await file('shared/project-a-child.txt').waitFor()
  await step(
    'switching back recovers the complete project A tree',
    (await hidden(missing)) && (await folder('vanishing').isVisible()),
  )
  await shot('project-a-recovered')
}
