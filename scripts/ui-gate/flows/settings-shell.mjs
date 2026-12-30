import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { stringify as yamlStringify } from 'yaml'
import { chooseOption, run } from '../lib.mjs'

export default async function settingsShell({ page, api, step, shot, cleanup, expectHttpError }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-ui-settings-shell-')))
  writeFileSync(join(root, 'README.md'), '# Settings shell gate\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', join(process.cwd(), 'src/cli.ts'), 'init', root], process.cwd())
  writeFileSync(
    join(root, 'tasks.yaml'),
    yamlStringify({
      version: 1,
      project: basename(root),
      tasks: [
        {
          id: 'health-failed-task',
          description: 'Settings health failed task fixture',
          executor: 'openrouter',
          input: [],
          output: ['health.txt'],
          depends_on: [],
          acceptance_criteria: ['fixture remains failed'],
          status: 'failed',
        },
      ],
    }),
  )
  const project = ((await api('/api/projects')).data ?? []).find((item) => item.path === root)
  if (!project) throw new Error(`project not registered: ${root}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  const headers = { 'x-orchestos-project-id': project.id }
  const open = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByText('Loading live settings…', { exact: true }).waitFor({ state: 'hidden' })
  }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'shell', devDependencies: { vite: '7' } }),
  )
  await open()
  const sidebar = page
    .locator('aside')
    .filter({ has: page.getByRole('button', { name: 'Back to app', exact: true }) })
  for (const group of ['App', 'Agents', 'Observe', 'Protect', 'Projects']) {
    await step(
      `navigation group ${group}`,
      (await sidebar.getByText(group, { exact: true }).count()) === 1,
    )
  }
  await sidebar.getByRole('button', { name: /Health/ }).click()
  await page.getByText('Dependencies missing: Run npm install.').waitFor()
  const blockedRow = page.locator('[data-settings-row]', { hasText: /^Blocked tasks/ })
  await step(
    'health names the package manager and the blocked tasks',
    (await blockedRow.getByText('1 failed', { exact: true }).count()) === 1,
  )
  await shot('settings-health')
  await step(
    'failed blocked task offers View tasks',
    (await blockedRow.getByRole('button', { name: 'View tasks', exact: true }).count()) === 1,
  )
  await blockedRow.getByRole('button', { name: 'View tasks', exact: true }).click()
  await page.getByText('Settings health failed task fixture', { exact: true }).waitFor()
  await sidebar.getByRole('button', { name: 'Danger zone', exact: true }).click()
  await page.locator('[data-settings-anchor="reset"]').getByRole('button').click()
  await step(
    'Reset names the project it erases',
    (await page.locator('strong', { hasText: basename(root) }).count()) === 1,
  )
  await shot('settings-reset')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  for (const section of [
    'General',
    'Appearance',
    'Keybindings',
    'Terminal',
    'Providers',
    'Model routing',
    'Executor',
    'API keys',
    'Health',
    'Usage',
    'Danger zone',
  ]) {
    const button = sidebar.getByRole('button', { name: section, exact: true })
    await button.click()
    await step(
      `${section} has an icon and title only`,
      (await button.locator('svg').count()) === 1 &&
        (await page.locator('main [data-page-header] h1').count()) === 1 &&
        (await page.locator('main [data-page-header] > p').count()) === 0,
    )
  }
  await sidebar.getByRole('button', { name: 'API keys', exact: true }).click()
  const titleText = await page
    .getByRole('heading', { name: 'API keys', exact: true })
    .evaluate((title) => {
      const range = document.createRange()
      range.selectNodeContents(title)
      const { left, right, top, height } = range.getBoundingClientRect()
      return { left, right, y: top + height / 2 }
    })
  await page.mouse.move(titleText.left - 1, titleText.y)
  await page.mouse.down()
  await page.mouse.move(titleText.right + 1, titleText.y, { steps: 12 })
  await page.mouse.up()
  const selectedTitle = await page.evaluate(() => window.getSelection().toString().trim())
  await step('Settings title text can be selected by dragging', selectedTitle === 'API keys')
  await shot('settings-selected-title')
  await page.evaluate(() => window.getSelection().removeAllRanges())
  const openRouterRow = page.locator('[data-api-key-row="openrouter"]')
  const openRouterLogo = openRouterRow.locator('img:visible')
  const ollama = page.locator('[data-settings-anchor="api-ollama"]')
  const ollamaUrl = page.locator('[data-settings-anchor="api-ollama-url"]')
  const logoLoaded = (variant) =>
    openRouterLogo.evaluate(async (logo, expectedVariant) => {
      await logo.decode()
      return logo.src.endsWith(`openrouter-${expectedVariant}.svg`)
    }, variant)
  const ollamaMask = await ollama
    .locator('span[style*="mask-image"]')
    .evaluate((logo) => getComputedStyle(logo).maskImage)
  await step(
    'API keys uses the OpenRouter and Ollama marks',
    (await logoLoaded('cloud')) && ollamaMask.includes('ollama-icon.svg'),
  )
  await step(
    'Ollama URL has an input label and no duplicate icon',
    (await ollamaUrl.getByLabel('Ollama URL').count()) === 1 &&
      (await ollamaUrl.locator('svg, img, [style*="mask-image"]').count()) === 0,
  )
  await shot('settings-provider-icons')
  await sidebar.getByRole('button', { name: 'Appearance', exact: true }).click()
  const scale = page.getByLabel('Interface scale')
  await chooseOption(scale, '110%')
  await page.getByRole('button', { name: 'Reset', exact: true }).waitFor()
  const scaleGap = await scale.evaluate((trigger) => {
    const reset = [...trigger.closest('[data-settings-row]').querySelectorAll('button')].at(-1)
    return reset.getBoundingClientRect().left - trigger.getBoundingClientRect().right
  })
  await step(
    'Interface scale is spaced from Reset and remains selectable',
    scaleGap >= 7 && (await scale.textContent()) === '110%',
  )
  await chooseOption(scale, '100%')
  await shot('settings-interface-scale')
  await page.locator('[data-settings-anchor="theme-light"]').click()
  await sidebar.getByRole('button', { name: 'API keys', exact: true }).click()
  await step('OpenRouter uses its dark glyph in the light theme', await logoLoaded('ink'))
  await shot('settings-provider-icons-light')
  await sidebar.getByRole('button', { name: 'Terminal', exact: true }).click()
  const font = page.getByRole('combobox', { name: 'Font family' })
  const fontSize = await font.boundingBox()
  await step(
    'Terminal font picker fits the settings row',
    Boolean(fontSize && fontSize.width <= 168 && fontSize.height <= 40) &&
      (await font.click().then(() => page.getByRole('option').count())) === 6,
  )
  await page.keyboard.press('Escape')
  await shot('settings-terminal-font')
  await sidebar.getByRole('button', { name: 'Executor', exact: true }).click()
  const put = { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' } }
  await api('/api/config', { ...put, body: '{"apiMode":"agentic"}' })
  await open()
  await sidebar.getByRole('button', { name: 'Executor', exact: true }).click()
  const before = (await api('/api/config', { headers })).data.agenticMaxIterations
  const row = page.locator('[data-settings-anchor="executor-iterations"]')
  const increase = row.getByRole('button', { name: 'Increase iterations', exact: true })
  const [saved] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().endsWith('/api/config') && res.request().method() === 'PUT',
    ),
    increase.click(),
  ])
  await page.locator('[data-settings-saving]').waitFor({ state: 'hidden' })
  await step(
    'max iterations saves immediately',
    saved.ok() && (await api('/api/config', { headers })).data.agenticMaxIterations === before + 1,
  )
  await open()
  await sidebar.getByRole('button', { name: 'Executor', exact: true }).click()
  await step('max iterations survives reload', (await row.innerText()).includes(`${before + 1}`))
  await page.getByRole('textbox', { name: 'Search settings', exact: true }).click()
  const palette = page.getByRole('dialog', { name: /Search settings/ })
  await palette.getByRole('combobox').fill('iterations')
  await palette.getByRole('option', { name: 'Max iterations', exact: true }).click()
  await row.locator('[data-settings-highlight]').waitFor({ state: 'attached' })
  await step(
    'search highlights the matching Max iterations row',
    (await row.getByText('Max iterations', { exact: true }).count()) === 1 &&
      (await row.locator('[data-settings-highlight]').count()) === 1,
  )
  await shot('settings-iterations-highlight')
  const routeExecutor = (executor) =>
    api('/api/config', {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ roleAssignments: { executor } }),
    })
  await routeExecutor({ agent: 'codex', model: 'gpt-6-luna' })
  await open()
  await step(
    'Executor hides when a CLI executes',
    (await sidebar.getByRole('button', { name: 'Executor', exact: true }).count()) === 0,
  )
  await routeExecutor(null)
  await open()
  await sidebar.getByRole('button', { name: 'Executor', exact: true }).click()
  expectHttpError(/\/api\/config$/)
  await page.route('**/api/config', async (route) => {
    if (route.request().method() === 'PUT')
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'SET.1 save rejected' }),
      })
    else await route.continue()
  })
  await increase.click()
  await page.getByText('SET.1 save rejected', { exact: true }).waitFor()
  await page.locator('[data-settings-saving]').waitFor({ state: 'hidden' })
  await step(
    'save error shows reason and restores max iterations',
    (await row.innerText()).includes(`${before + 1}`) &&
      (await api('/api/config', { headers })).data.agenticMaxIterations === before + 1,
  )
  await page.unroute('**/api/config')
  const over = await api('/api/config', { ...put, body: '{"externalTimeoutMinutes":1441}' })
  const atCap = await api('/api/config', { ...put, body: '{"externalTimeoutMinutes":1440}' })
  await step(
    'legacy reviewer timeout is accepted within bounds and absent from Executor settings',
    over.status === 400 &&
      atCap.ok &&
      (await page.getByText('Timeout', { exact: true }).count()) === 0,
    `${over.status} · ${atCap.status}`,
  )
  // AUD.17 — a key with a line break never reaches .env; a valid key still saves; wrong types are 400.
  const post = { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' } }
  const keys = async () => JSON.stringify((await api('/api/settings', { headers })).data)
  const keysBefore = await keys()
  const bad = { OPENAI_API_KEY: 'sk-aud17\nANTHROPIC_API_KEY=injected' }
  const injected = await api('/api/settings', { ...post, body: JSON.stringify(bad) })
  const unchanged = (await keys()) === keysBefore
  cleanup(() => api('/api/settings', { ...post, body: '{"OPENAI_API_KEY":""}' }))
  const savedKey = await api('/api/settings', {
    ...post,
    body: '{"OPENAI_API_KEY":"sk-aud17-ui-0000"}',
  })
  const masked = (await api('/api/settings', { headers })).data.OPENAI_API_KEY?.masked
  const badTask = await api('/api/tasks', { ...post, body: '{"description":5,"output":["x"]}' })
  await step(
    'API key with a line break is rejected and a valid key still saves',
    injected.status === 400 &&
      unchanged &&
      savedKey.ok &&
      masked === 'sk-aud••••0000' &&
      badTask.status === 400,
    `${injected.status} ${JSON.stringify(injected.data)} · ${savedKey.status} ${masked} · ${badTask.status}`,
  )
  await sidebar.getByRole('button', { name: 'Model routing', exact: true }).click()
  await page.getByRole('button', { name: /Task rules/ }).click()
  await page.getByRole('button', { name: 'Add rule', exact: true }).click()
  await page.locator('[data-routing-rule][data-draft]').waitFor()
  await sidebar.getByRole('button', { name: 'Executor', exact: true }).click()
  await sidebar.getByRole('button', { name: 'Model routing', exact: true }).click()
  await step(
    'leaving an incomplete rule discards only its local draft',
    (await page.locator('[data-routing-rule]').count()) === 0 &&
      (await api('/api/config', { headers })).data.taskAgentRules.length === 0,
  )
  await step('global save bar is absent', (await page.locator('[data-unsaved-bar]').count()) === 0)
  // Abrir un agente espera la red; si mientras tanto se entra a Settings, la vista no vuelve sola.
  const session = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, agent: 'claude', title: 'Late answer' }),
  })
  const sessionId = session.data?.id ?? session.data?.session?.id
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const agentRow = page.locator(`[data-thread-id="${sessionId}"]`).first()
  if (!(await agentRow.isVisible()))
    await page.getByRole('button', { name: basename(root), exact: true }).click()
  await agentRow.waitFor()
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  let waiting = 0
  await page.route('**/api/chat/sessions?*', async (route) => {
    waiting += 1
    await held
    await route.continue()
  })
  await agentRow.click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await sidebar.waitFor()
  const heldRequests = waiting
  release()
  await page.waitForTimeout(1500)
  await page.unroute('**/api/chat/sessions?*')
  await step(
    'a late agent answer does not close Settings',
    heldRequests > 0 && (await sidebar.isVisible()),
    `held ${heldRequests}`,
  )
}
