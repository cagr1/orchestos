import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { run } from '../lib.mjs'

// USO.74.2 — a reply that changes files can be undone and redone, and editing an earlier message asks about them.
export default async function chatUndo({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
  expectHttpError,
}) {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-undo-'))
  const probe = mkdtempSync(join(tmpdir(), 'orchestos-undo-probe-'))
  const preload = join(probe, 'probe.ts')
  // A message ending in "write <word>" edits the project; anything else only answers.
  writeFileSync(
    preload,
    `
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
import { readCliModelCatalogsCached } from ${JSON.stringify(resolve('src/dashboard/chat-cli-models.ts'))}
await readCliModelCatalogsCached({ read: async () => [] })
const adapter = cliChatAdapterFor('claude')!
adapter.validateModel = () => null
let replies = 0
adapter.runTurn = async (input) => {
  const word = input.message.match(/write (\\w+)$/)?.[1]
  if (word) {
    writeFileSync(join(input.cwd, 'a.txt'), word + '\\n')
    writeFileSync(join(input.cwd, word + '.txt'), word)
    rmSync(join(input.cwd, 'gone.txt'), { force: true })
  }
  replies += 1
  return { text: 'Reply ' + replies, model: 'fixture', resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, usd: 0, readAudit: { status: 'unverified', reason: 'fixture' } }
}
`,
  )
  const previous = process.env.BUN_OPTIONS
  let projectId
  cleanup(async () => {
    if (previous === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previous
    await restartDashboard()
    if (projectId) {
      const purged = await api(`/api/projects/${encodeURIComponent(projectId)}/purge`, {
        method: 'POST',
      })
      if (!purged.ok) throw new Error('chat-undo fixture purge failed')
    }
    for (const path of [root, probe])
      rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })
  process.env.BUN_OPTIONS = `${previous ?? ''} --preload=${preload}`.trim()
  await restartDashboard()

  const file = (name) =>
    existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null
  writeFileSync(join(root, 'a.txt'), 'base\n')
  writeFileSync(join(root, 'gone.txt'), 'bye\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  writeFileSync(
    join(root, 'orchestos.config.yaml'),
    [
      'config_version: 1',
      'roles:',
      ...['orchestrator', 'executor', 'reviewer', 'auxiliary'].flatMap((role) => [
        `  ${role}:`,
        '    agent: claude',
        '    model: fixture',
      ]),
      'models: {}',
      '',
    ].join('\n'),
  )
  run('git', ['add', '-A'], root)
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
    root,
  )
  projectId = (await api('/api/projects')).data.find((row) => row.path.endsWith(basename(root))).id
  const created = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orchestos-project-id': projectId },
    body: JSON.stringify({ projectId, agent: 'claude', mode: 'code', title: 'Undo gate' }),
  })
  if (!created.ok) throw new Error(JSON.stringify(created))
  const sessionId = created.data.id
  await page.route('**/api/chat/cli-models', (route) =>
    route.fulfill({
      json: [
        {
          id: 'claude',
          chat: true,
          installed: true,
          models: [{ id: 'fixture', name: 'Fixture', short: 'Fixture' }],
          efforts: [],
        },
      ],
    }),
  )
  async function open(theme) {
    await page.evaluate(
      ({ projectId, sessionId, theme }) => {
        localStorage.setItem('orchestos-theme', theme)
        localStorage.setItem('orchestos-last-dev', JSON.stringify({ projectId, sessionId }))
        localStorage.removeItem('orchestos-dev-session-tabs')
      },
      { projectId, sessionId, theme },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
  }
  await open('orchestos')
  const composer = page.locator('[data-composer-region] textarea:visible').last()
  await composer.waitFor()
  const chatPost = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/chat',
      { timeout: 60_000 },
    )
  async function send(text, reply) {
    const done = chatPost()
    await composer.fill(text)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await (await done).finished()
    await page.getByText(reply, { exact: true }).waitFor()
  }
  const rows = page.locator('[data-turn-changes]')
  const dialog = page.getByRole('dialog')

  await send('write one', 'Reply 1')
  await rows.getByText('3 files changed').waitFor()
  await step('the reply shows what it changed', (await rows.count()) === 1, 'one row')
  await shot('undo-row-dark')

  await rows.getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog.waitFor()
  await step(
    'the dialog lists each file with its effect',
    (await dialog.locator('li').count()) === 3 &&
      (await dialog.getByText('deleted', { exact: true }).count()) === 1 &&
      (await dialog.getByText('restored', { exact: true }).count()) === 2,
    await dialog.innerText(),
  )
  await shot('undo-dialog-dark')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await step('Escape closes without touching files', file('a.txt') === 'one\n', 'a.txt')
  await rows.getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click()
  await rows.getByText('3 files restored').waitFor()
  await step(
    'Undo restores the folder',
    file('a.txt') === 'base\n' && file('gone.txt') === 'bye\n' && file('one.txt') === null,
    JSON.stringify([file('a.txt'), file('gone.txt'), file('one.txt')]),
  )
  await shot('undo-restored-dark')
  await rows.getByRole('button', { name: 'Redo', exact: true }).click()
  await rows.getByText('3 files changed').waitFor()
  await step(
    'Redo brings the changes back without asking',
    file('a.txt') === 'one\n' && file('gone.txt') === null && file('one.txt') === 'one',
    JSON.stringify([file('a.txt'), file('gone.txt'), file('one.txt')]),
  )

  writeFileSync(join(root, 'a.txt'), 'by hand\n')
  await rows.getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog.getByText('edited later').waitFor()
  await shot('undo-edited-later-dark')
  await open('light')
  await rows.getByText('3 files changed').waitFor()
  await shot('undo-row-light')
  await rows.getByRole('button', { name: 'Undo', exact: true }).click()
  await dialog.getByText('edited later').waitFor()
  await shot('undo-edited-later-light')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await step('Cancel keeps the hand edit', file('a.txt') === 'by hand\n', 'a.txt')

  const editor = page.getByRole('textbox', { name: 'Edit message', exact: true })
  async function edit(from, to) {
    await page.getByText(from, { exact: true }).hover()
    await page.getByRole('button', { name: 'Edit', exact: true }).last().click()
    await editor.fill(to)
    await editor.press('Enter')
    await dialog.waitFor()
  }
  await send('write two', 'Reply 2')
  await edit('write two', 'just answer')
  await step(
    'editing asks, with Keep changes focused',
    await dialog
      .getByRole('button', { name: 'Keep changes', exact: true })
      .evaluate((button) => button === document.activeElement),
    await dialog.innerText(),
  )
  await shot('undo-edit-dialog-light')
  let done = chatPost()
  await dialog.getByRole('button', { name: 'Keep changes', exact: true }).click()
  await (await done).finished()
  await page.getByText('Reply 3', { exact: true }).waitFor()
  await step('Keep changes leaves the files', file('a.txt') === 'two\n', String(file('a.txt')))

  await send('write three', 'Reply 4')
  const changesUrl = '**/api/chat/sessions/*/changes?**'
  expectHttpError(/\/changes\?/)
  await page.route(changesUrl, (route) =>
    route.fulfill({ status: 500, json: { error: 'Preview failed' } }),
  )
  await page.getByText('write three', { exact: true }).hover()
  await page.getByRole('button', { name: 'Edit', exact: true }).last().click()
  await editor.fill('only answer')
  await editor.press('Enter')
  await page.getByText('Preview failed').first().waitFor()
  await step(
    'a failed preview keeps the edit and sends nothing',
    (await editor.inputValue()) === 'only answer' &&
      file('a.txt') === 'three\n' &&
      (await page.getByText('write three', { exact: true }).count()) === 0 &&
      (await page.getByText('Reply 4', { exact: true }).count()) === 1,
    await editor.inputValue(),
  )
  await page.unroute(changesUrl)
  await editor.press('Escape')
  await editor.waitFor({ state: 'detached' })
  await edit('write three', 'only answer')
  done = chatPost()
  await dialog.getByRole('button', { name: 'Undo changes', exact: true }).click()
  await (await done).finished()
  await page.getByText('Reply 5', { exact: true }).waitFor()
  await step(
    'Undo changes restores the files before resending',
    file('a.txt') === 'two\n' && file('three.txt') === null,
    JSON.stringify([file('a.txt'), file('three.txt')]),
  )
  await shot('undo-edit-resent-light')
  await page.evaluate(() => localStorage.setItem('orchestos-theme', 'orchestos'))
}
