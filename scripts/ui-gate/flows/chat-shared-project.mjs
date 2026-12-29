import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { run } from '../lib.mjs'

// CUPO.1.9.8 — two chats editing the same project at once say so, without looking like a failure.
export default async function chatSharedProject({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
}) {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-shared-'))
  const probe = mkdtempSync(join(tmpdir(), 'orchestos-shared-probe-'))
  const preload = join(probe, 'probe.ts')
  // Each reply edits one file and stays open until its `release-<word>` file exists.
  writeFileSync(
    preload,
    `
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
import { readCliModelCatalogsCached } from ${JSON.stringify(resolve('src/dashboard/chat-cli-models.ts'))}
await readCliModelCatalogsCached({ read: async () => [] })
const adapter = cliChatAdapterFor('claude')!
adapter.validateModel = () => null
adapter.runTurn = async (input) => {
  const word = input.message.match(/write (\\w+)$/)?.[1]
  const target = join(input.cwd, word + '.txt')
  writeFileSync(target, word)
  input.onStep({ type: 'tool_use', label: 'Write', toolUseId: word, target })
  input.onStep({ type: 'tool_use', label: 'tool_result', toolUseId: word, ok: true })
  while (!existsSync(join(${JSON.stringify(probe)}, 'release-' + word))) await Bun.sleep(100)
  input.onStep({ type: 'step_finish', label: 'step_finish' })
  return { text: 'Done ' + word, model: 'fixture', resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, usd: 0, readAudit: { status: 'unverified', reason: 'fixture' } }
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
      if (!purged.ok) throw new Error('chat-shared-project fixture purge failed')
    }
    for (const path of [root, probe])
      rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })
  process.env.BUN_OPTIONS = `${previous ?? ''} --preload=${preload}`.trim()
  await restartDashboard()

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
  const headers = { 'content-type': 'application/json', 'x-orchestos-project-id': projectId }
  async function chat(title) {
    const created = await api('/api/chat/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ projectId, agent: 'claude', mode: 'code', title }),
    })
    if (!created.ok) throw new Error(JSON.stringify(created))
    return created.data.id
  }
  const menu = await chat('Fix the menu')
  const footer = await chat('Redo the footer')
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
  async function open(sessionId, title, theme) {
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
    await page.locator('[data-composer-region] textarea:visible').last().waitFor()
    // The name of a busy project also carries its activity.
    await page
      .getByRole('button', { name: basename(root) })
      .first()
      .click()
    await page.getByText(title, { exact: true }).first().click()
  }
  const notice = page.locator('[data-thread-notice="shared-project"]')
  const send = (sessionId, message) =>
    api('/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionId, message, agent: 'claude', model: 'fixture' }),
    })
  const wrote = async (word) => {
    for (let i = 0; !existsSync(join(root, `${word}.txt`)); i++) {
      if (i > 200) throw new Error(`${word}.txt was never written`)
      await page.waitForTimeout(100)
    }
  }

  const first = send(menu, 'write one')
  await wrote('one')
  await open(menu, 'Fix the menu', 'orchestos')
  await page.locator('[data-thread-working]').first().waitFor()
  await step('a chat editing alone gets no notice', (await notice.count()) === 0, 'menu')
  const second = send(footer, 'write two')
  await wrote('two')
  await open(footer, 'Redo the footer', 'orchestos')
  await notice.waitFor()
  await step(
    'the second chat to edit names the other one, once',
    (await notice.count()) === 1 &&
      (await notice.innerText()) === 'Also editing this project: Fix the menu',
    await notice.first().innerText(),
  )
  await step(
    'the live reply does not say it failed',
    (await page.locator('[data-thread-working]').getByText('Failed').count()) === 0,
    await page.locator('[data-thread-working]').first().innerText(),
  )
  await shot('shared-project-dark')
  await open(footer, 'Redo the footer', 'light')
  await notice.waitFor()
  await shot('shared-project-light')
  writeFileSync(join(probe, 'release-one'), '')
  await first
  await open(menu, 'Fix the menu', 'light')
  await page.getByText('Done one', { exact: true }).waitFor()
  await step(
    'the first chat learns it too, without editing again',
    (await notice.count()) === 1 &&
      (await notice.innerText()) === 'Also editing this project: Redo the footer',
    String(await notice.count()),
  )
  await open(footer, 'Redo the footer', 'light')
  writeFileSync(join(probe, 'release-two'), '')
  await second
  await page.getByText('Done two', { exact: true }).waitFor()
  const third = send(footer, 'write three')
  await wrote('three')
  await open(footer, 'Redo the footer', 'light')
  await page.locator('[data-thread-working]').first().waitFor()
  writeFileSync(join(probe, 'release-three'), '')
  await third
  await page.getByText('Done three', { exact: true }).waitFor()
  await step(
    'once the other chat ends, a new edit does not repeat it',
    (await notice.count()) === 1,
    String(await notice.count()),
  )
  await page.evaluate(() => localStorage.setItem('orchestos-theme', 'orchestos'))
}
