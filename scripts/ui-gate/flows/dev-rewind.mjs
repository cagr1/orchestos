import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

// Dev: Edit on a user message works like Chat — in place, no dialog, discards nothing until sent.
export default async function devRewind({ page, api, step, shot, cleanup }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-dev-rewind-'))
  let projectId
  cleanup(async () => {
    if (!projectId) return
    const purged = await api(`/api/projects/${encodeURIComponent(projectId)}/purge`, {
      method: 'POST',
    })
    if (!purged.ok) throw new Error('dev-rewind fixture purge failed')
  })
  cleanup(async () =>
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }),
  )
  writeFileSync(join(projectRoot, 'README.md'), '# dev-rewind\n')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['add', 'README.md'], projectRoot)
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'fixture',
    ],
    projectRoot,
  )
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', projectRoot], process.cwd())
  // A real, short Haiku turn: Dev sessions with a project do not go through the chat fixture adapter.
  writeFileSync(
    join(projectRoot, 'orchestos.config.yaml'),
    [
      'config_version: 1',
      'roles:',
      ...['orchestrator', 'executor', 'reviewer', 'auxiliary'].flatMap((role) => [
        `  ${role}:`,
        '    agent: claude',
        '    model: claude-haiku-5-5',
        '    effort: low',
      ]),
      'models: {}',
      '',
    ].join('\n'),
  )
  const project = (await api('/api/projects')).data.find((row) => row.path === projectRoot)
  if (!project) throw new Error('dev-rewind fixture not registered')
  projectId = project.id
  const created = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orchestos-project-id': projectId },
    body: JSON.stringify({ projectId, agent: 'claude', mode: 'code', title: 'Dev rewind' }),
  })
  if (!created.ok) throw new Error(JSON.stringify(created))
  const sessionId = created.data.id
  await page.evaluate(
    ({ projectId, sessionId }) => {
      localStorage.setItem('orchestos-last-dev', JSON.stringify({ projectId, sessionId }))
      localStorage.removeItem('orchestos-dev-session-tabs')
    },
    { projectId, sessionId },
  )
  // A restored session accepts a message before its session list has loaded.
  let releaseLists
  const listsHeld = new Promise((resolve) => {
    releaseLists = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/chat/sessions' && url.searchParams.get('project') === 'none',
    async (route) => {
      await listsHeld
      await route.continue().catch(() => {})
    },
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(projectRoot), exact: true }).click()
  const composer = page.locator('[data-composer-region] textarea:visible').last()
  await composer.waitFor()
  const chatPost = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/chat',
      { timeout: 240_000 },
    )
  async function send(text) {
    const done = chatPost()
    await composer.fill(text)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await (await done).finished()
  }
  setTimeout(releaseLists, 3_000)
  const accepted = page.waitForRequest(
    (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/chat',
    { timeout: 20_000 },
  )
  await Promise.all([accepted, send('Reply only: one')])
  await send('Reply only: two')
  const editButtons = page.getByRole('button', { name: 'Edit', exact: true })
  // Actions show on hover, like Copy.
  await page.getByText('Reply only: one', { exact: true }).last().hover()
  await step(
    'the first Dev user message is editable',
    await editButtons.first().isVisible(),
    'hover',
  )
  const editor = page.getByRole('textbox', { name: 'Edit message', exact: true })
  await page.getByText('Reply only: two', { exact: true }).hover()
  await editButtons.last().click()
  await editor.waitFor()
  await shot('dev-inline-editor')
  const rows = await api(`/api/chat/sessions/${sessionId}/messages?project=${projectId}`)
  await step(
    'opening the Dev editor asks nothing and discards nothing',
    (await page.getByRole('dialog').count()) === 0 && rows.data.length === 4,
    String(rows.data.length),
  )
  await editor.fill('Reply only: three')
  const resent = chatPost()
  await editor.press('Enter')
  await page.getByText('Reply only: two', { exact: true }).waitFor({ state: 'detached' })
  await (await resent).finished()
  const after = await api(`/api/chat/sessions/${sessionId}/messages?project=${projectId}`)
  await step(
    'sending the Dev edit replaces the message and its reply',
    after.data.length === 4 && after.data[2].content === 'Reply only: three',
    JSON.stringify(after.data.map((row) => row.content)),
  )
  await shot('dev-rewind-resent')
}
