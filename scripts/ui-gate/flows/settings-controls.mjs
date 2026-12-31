import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { run } from '../lib.mjs'

// PUL.14 — storage and keys are stubbed: the gate never scans real sessions or shows real keys.
export default async function settingsControls({
  page,
  api,
  step,
  shot,
  cleanup,
  visible,
  expectHttpError,
}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ui-settings-controls-')))
  writeFileSync(join(root, 'README.md'), '# Settings controls gate\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  const project = ((await api('/api/projects')).data ?? []).find((item) => item.path === root)
  if (!project) throw new Error(`project not registered: ${root}`)
  const name = basename(root)
  cleanup(async () => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.evaluate(() => localStorage.removeItem('orchestos-theme'))
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })

  const retention = []
  const key = { set: false, masked: '' }
  await page.route('**/api/settings', (route) =>
    route.fulfill({
      json: {
        OPENROUTER_API_KEY: { set: true, masked: 'sk-or-••••0000', env: true },
        ANTHROPIC_API_KEY: key,
        OPENAI_API_KEY: key,
        OLLAMA_HOST: key,
        _ollama: key,
        _ollamaUrl: { set: true, masked: 'http://localhost:11434' },
      },
    }),
  )
  await page.route(/\/api\/storage(\?.*)?$/, (route) =>
    route.fulfill({
      json: { tools: [], totalBytes: 0, reclaimableBytes: 0, retentionDays: 0 },
    }),
  )
  await page.route('**/api/storage/retention', (route) => {
    const { days } = route.request().postDataJSON()
    retention.push(days)
    return route.fulfill({ json: { retentionDays: days } })
  })
  await page.route('**/api/system/reset', (route) => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/health*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), costLast7d: null } })
  })

  const sidebar = page
    .locator('aside')
    .filter({ has: page.getByRole('button', { name: 'Back to app', exact: true }) })
  const open = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByText('Loading live settings…', { exact: true }).waitFor({ state: 'hidden' })
  }
  const go = (label) => sidebar.getByRole('button', { name: label }).first().click()
  const search = async (query, option) => {
    await page.getByRole('textbox', { name: 'Search settings', exact: true }).click()
    const palette = page.getByRole('dialog', { name: /Search settings/ })
    await palette.getByRole('combobox').fill(query)
    await palette.getByRole('option', { name: option, exact: true }).click()
  }

  for (const [theme, suffix] of [
    ['orchestos', 'dark'],
    ['light', 'light'],
  ]) {
    await page.evaluate((value) => localStorage.setItem('orchestos-theme', value), theme)

    expectHttpError(/\/api\/models\/catalog$/)
    await page.route('**/api/models/catalog', (route) =>
      route.fulfill({ status: 500, json: { error: 'down' } }),
    )
    await open()
    await go('Model routing')
    await step(
      `${suffix}: a failed load shows Retry and no controls`,
      (await visible(page.getByRole('button', { name: 'Retry', exact: true }))) &&
        (await page
          .locator('[data-role-card], [data-settings-anchor="routing-default"]')
          .count()) === 0,
    )
    await shot(`load-error-${suffix}`)
    await page.unroute('**/api/models/catalog')
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await step(
      `${suffix}: Retry brings the page back, naming its project`,
      (await visible(page.locator('[data-settings-page]').getByText(name, { exact: true }))) &&
        (await page.locator('[data-settings-error]').count()) === 0,
    )
    await shot(`model-routing-${suffix}`)

    await search('reviewer', 'Reviewer')
    await step(
      `${suffix}: searching a collapsed role expands it`,
      await visible(page.locator('[data-settings-anchor="routing-reviewer"]')),
    )
    await page.getByText('Task rules (0)').click()
    await step(
      `${suffix}: Task rules states the order`,
      await visible(page.getByText('File matches beat skill matches', { exact: false })),
    )
    await shot(`task-rules-${suffix}`)

    await search('dictation', 'Dictation')
    await step(
      `${suffix}: dictation is searchable`,
      await visible(page.locator('[data-settings-anchor="chat-dictation"]')),
    )
    await search('close tab', 'Close tab')
    await step(
      `${suffix}: shortcuts are searchable`,
      await visible(page.locator('[data-settings-anchor="keybinding-close-tab"]')),
    )

    await go('General')
    await step(
      `${suffix}: "No" is described as hiding code tools`,
      (await page.getByRole('button', { name: /^"No" hides code tools/ }).count()) === 1,
    )
    await shot(`general-${suffix}`)

    await go('Notifications')
    const sound = page.getByRole('switch', { name: 'Play a sound' })
    const hadSound = await sound.isChecked()
    if (hadSound) await sound.click()
    await step(
      `${suffix}: Send test is off without permission or sound`,
      await page.getByRole('button', { name: 'Send test' }).isDisabled(),
    )
    await shot(`notifications-${suffix}`)
    if (hadSound) await sound.click()

    await go('Providers')
    await page.getByRole('button', { name: 'Add CLI' }).click()
    await step(
      `${suffix}: an untouched CLI has no warnings`,
      (await page.getByText('Command required').count()) === 0,
    )
    await page.getByLabel('Name', { exact: true }).last().fill('My CLI')
    await step(
      `${suffix}: a half-filled CLI says why it is not saved`,
      await visible(page.getByText('Command required')),
    )
    await page.getByText('Command required').scrollIntoViewIfNeeded()
    await shot(`custom-cli-${suffix}`)

    await go('API keys')
    const row = page.locator('[data-api-key-row="openrouter"]')
    await step(
      `${suffix}: an environment key says so and offers no replacement`,
      (await visible(row.getByText('From environment'))) &&
        (await row.getByRole('button').count()) === 0,
    )
    await step(
      `${suffix}: the Ollama URL in use is shown`,
      (await page.locator('#ollama-url').inputValue()) === 'http://localhost:11434',
    )
    await shot(`api-keys-${suffix}`)

    await go(/Health/)
    await step(
      `${suffix}: unknown cost is a dash`,
      await visible(page.getByText('—', { exact: true })),
    )
    await shot(`health-${suffix}`)

    await go('Storage')
    const auto = page.getByRole('radiogroup', { name: 'Auto-clean' })
    const before = retention.length
    await auto.getByRole('radio', { name: '30 d' }).click()
    const dialog = page.getByRole('dialog', { name: 'Auto-clean after 30 days' })
    await step(
      `${suffix}: turning Auto-clean on asks first`,
      (await visible(dialog)) && retention.length === before,
    )
    await shot(`auto-clean-confirm-${suffix}`)
    for (let press = 0; press < 3; press++) await page.keyboard.press('Tab')
    await step(
      `${suffix}: focus stays inside the confirmation`,
      (await dialog.locator(':focus').count()) === 1,
    )
    await dialog.getByRole('button', { name: 'Auto-clean' }).click()
    await auto.getByRole('radio', { name: '30 d', checked: true }).waitFor()
    await auto.getByRole('radio', { name: '7 d' }).click()
    const shorter = page.getByRole('dialog', { name: 'Auto-clean after 7 days' })
    await step(`${suffix}: a shorter age asks again`, await visible(shorter))
    await shorter.getByRole('button', { name: 'Cancel' }).click()
    await auto.getByRole('radio', { name: 'Off' }).click()
    await auto.getByRole('radio', { name: 'Off', checked: true }).waitFor()
    await step(
      `${suffix}: turning it off does not ask`,
      (await dialog.count()) === 0 && retention.slice(before).join() === '30,0',
    )

    await go('Danger zone')
    await page.locator('[data-settings-anchor="reset"]').getByRole('button').click()
    await page.getByRole('button', { name: 'Confirm Reset' }).click()
    await step(
      `${suffix}: the reset notice names the project`,
      await visible(page.getByText(`${name} reset`, { exact: true })),
    )

    await go(name)
    await step(
      `${suffix}: Base branch explains itself`,
      (await page.getByRole('button', { name: /^Tasks start from this branch/ }).count()) === 1,
    )
    await shot(`project-general-${suffix}`)
    await page.locator('[data-project-tab]', { hasText: 'Danger zone' }).click()
    await page.getByRole('button', { name: 'Delete project data' }).click()
    await step(
      `${suffix}: Delete project data says it leaves the list`,
      await visible(page.getByText('removes it from the list', { exact: false })),
    )
    await shot(`delete-project-${suffix}`)
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  }
  // "In model picker" also rules the agents offered for a new chat.
  const offered = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Chat', exact: true }).click()
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /Codex/ }).first().waitFor()
    return await dialog.getByRole('button', { name: /Claude/ }).count()
  }
  const before = await offered()
  await api('/api/clis', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ hiddenClis: ['claude'] }),
  })
  await step(
    'a CLI off in the picker is not offered for a new chat',
    before === 1 && (await offered()) === 0,
    `before=${before}`,
  )
  await shot('new-chat-hidden')
}
