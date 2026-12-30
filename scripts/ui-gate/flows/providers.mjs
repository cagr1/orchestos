import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { run } from '../lib.mjs'

export default async function providers({ page, api, step, shot, cleanup, restartDashboard }) {
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-ui-providers-'))
  const home = join(fixture, 'home')
  const binary = join(fixture, 'claude')
  mkdirSync(home)
  writeFileSync(
    join(home, '.claude.json'),
    JSON.stringify({
      oauthAccount: {
        emailAddress: 'carlos@example.test',
        organizationType: 'claude_pro',
      },
    }),
  )
  // A deterministic CLI probe: no real provider or account is invoked by this flow.
  writeFileSync(
    binary,
    `#!/bin/sh
case "$1" in
--version) echo "Claude fixture 1.2.3";;
--help) echo "  --model <model> (e.g. 'sonnet', 'opus')";;
auth) echo '{"loggedIn":true,"authMethod":"oauth_token","subscriptionType":"pro"}';;
esac
`,
    { mode: 0o755 },
  )
  const codexBinary = join(fixture, 'codex')
  const grokBinary = join(fixture, 'grok')
  writeFileSync(grokBinary, '#!/bin/sh\nexit 99\n', { mode: 0o755 })
  writeFileSync(
    codexBinary,
    `#!/bin/sh
case "$1" in
--version) echo "Codex fixture 1.2.3";;
login) echo "Not logged in" >&2; exit 1;;
esac
`,
    { mode: 0o755 },
  )
  const preload = join(fixture, 'probe.ts')
  writeFileSync(
    preload,
    `
import { systemCliDiscoveryProbe } from ${JSON.stringify(resolve('src/run/executors/cli-discovery.ts'))}
import { systemCliHealthProbe } from ${JSON.stringify(resolve('src/run/executors/cli-health.ts'))}
import { systemProviderProbe } from ${JSON.stringify(resolve('src/dashboard/handlers/providers.ts'))}
const discovery = { home: ${JSON.stringify(home)}, loginPath: () => null,
  env: { ...process.env, PATH: ${JSON.stringify(fixture)} },
  which: (binary, searchPath) => binary === 'claude' ? ${JSON.stringify(binary)} : binary === 'codex' ? ${JSON.stringify(codexBinary)} : binary === 'grok' ? Bun.which(binary, { PATH: searchPath }) : null }
Object.assign(systemCliDiscoveryProbe, discovery)
Object.assign(systemCliHealthProbe, discovery)
Object.assign(systemProviderProbe, discovery, { env: { ...process.env, CODEX_HOME: ${JSON.stringify(join(home, '.codex'))} } })
`,
  )
  const previousOptions = process.env.BUN_OPTIONS
  const root = join(fixture, 'project')
  mkdirSync(root)
  writeFileSync(join(root, 'README.md'), '# Providers fixture\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', resolve('src/cli.ts'), 'init', root], process.cwd())
  writeFileSync(
    join(root, 'orchestos.config.yaml'),
    'roles:\n  executor: { agent: claude, model: sonnet }\n',
  )
  const project = ((await api('/api/projects')).data ?? []).find((entry) => entry.path === root)
  if (!project) throw new Error('Provider fixture project was not registered')
  const headers = { 'x-orchestos-project-id': project.id }
  const visibility = (await api('/api/clis')).data.hiddenClis ?? []
  cleanup(async () => {
    if (previousOptions === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previousOptions
    await restartDashboard()
    try {
      await api('/api/clis', {
        method: 'PUT',
        body: JSON.stringify({ hiddenClis: visibility }),
        headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': project.id },
      })
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
        method: 'POST',
      })
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
  process.env.BUN_OPTIONS = `${previousOptions ?? ''} --preload=${preload}`.trim()
  await restartDashboard()
  const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  const open = async (section) => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await page.getByRole('button', { name: basename(root), exact: true }).click()
    const started = Date.now()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const sidebar = page
      .locator('aside')
      .filter({ has: page.getByRole('button', { name: 'Back to app', exact: true }) })
    await sidebar.getByRole('button', { name: section, exact: true }).click()
    await page.getByText('Loading live settings…', { exact: true }).waitFor({ state: 'hidden' })
    return Date.now() - started
  }
  let usagePending = false
  await page.route('**/api/usage', async (route) => {
    usagePending = true
    await new Promise((resolve) => setTimeout(resolve, 8_000))
    await route.continue().catch(() => {})
    usagePending = false
  })
  await page.route('**/api/providers', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000))
    await route.continue().catch(() => {})
  })
  const settingsReadyMs = await open('General')
  await step(
    'General and navigation load while Usage is still pending (delayed 8 s)',
    usagePending && (await page.getByText('Language', { exact: true }).isVisible()),
    `settingsReadyMs=${settingsReadyMs} usagePending=${usagePending}`,
  )
  await page.getByRole('button', { name: 'Providers', exact: true }).click()
  await step(
    'Providers shows a header loading indicator without an empty Installed group',
    (await page.locator('[data-page-header]').getByRole('status').isVisible()) &&
      (await page.getByText('Installed (0)', { exact: true }).count()) === 0,
  )
  const claude = page.locator('[data-provider-id="claude"]')
  const codex = page.locator('[data-provider-id="codex"]')
  const gemini = page.locator('[data-provider-id="gemini"]')
  await claude.waitFor()
  const openAvailable = () => page.locator('[data-providers-available] > summary').click()
  await openAvailable()
  await page.unroute('**/api/providers')
  await page.unroute('**/api/usage')
  await step(
    'installed Claude and missing Gemini are grouped separately',
    (await claude.getAttribute('data-provider-installed')) === 'true' &&
      (await gemini.getAttribute('data-provider-installed')) === 'false' &&
      (await gemini.getByRole('link', { name: /How to install|Cómo instalar/ }).isVisible()),
  )
  const chatModels = ((await api('/api/chat/cli-models')).data ?? []).find(
    (entry) => entry.id === 'claude',
  )?.models
  const modelCount = chatModels?.length ?? 0
  const providerSnapshot = (await api('/api/providers', { headers })).data
  const catalogEntries = [
    ['grok', 'Grok Build', 'grok', 'https://docs.grok.com/build/overview'],
    ['minimax', 'MiniMax Code', 'mcode', 'https://github.com/MiniMax-AI/minimax-code'],
    ['muse', 'Muse Code', 'muse', 'https://dev.meta.ai/docs/muse-code'],
    ['cursor', 'Cursor CLI', 'cursor-agent', 'https://cursor.com/cli'],
    ['copilot', 'GitHub Copilot CLI', 'copilot', 'https://github.com/github/copilot-cli'],
    [
      'antigravity',
      'Antigravity CLI',
      'agy',
      'https://antigravity.google/docs/getting-started/?tab=cli',
    ],
    ['qwen', 'Qwen Code', 'qwen', 'https://github.com/QwenLM/qwen-code'],
    ['mistral', 'Mistral Vibe', 'vibe', 'https://github.com/mistralai/mistral-vibe'],
    ['factory', 'Factory Droid', 'droid', 'https://docs.factory.com/droid-cli/quickstart'],
    ['amp', 'Amp', 'amp', 'https://ampcode.com/docs/cli'],
  ]
  await step(
    'the catalog lists exactly ten entries',
    (await page.locator('[data-cli-catalog-id]').count()) === 10,
  )
  for (const [id, label, command, installUrl] of catalogEntries) {
    const row = page.locator(`[data-cli-catalog-id="${id}"]`)
    const entry = providerSnapshot.catalog?.find((cli) => cli.id === id)
    const svgMark = id === 'grok' ? 'grok.svg' : id === 'copilot' ? 'cli-copilot.svg' : null
    const logo = row.locator(svgMark ? '[style*="mask-image"]' : 'img')
    const branded = await logo.evaluate(async (icon, expected) => {
      if (icon instanceof HTMLImageElement) {
        await icon.decode()
        return icon.src.endsWith(`/${expected}`)
      }
      const url = getComputedStyle(icon).maskImage.match(/^url\("?([^")]+)"?\)$/)?.[1]
      if (!url?.endsWith(`/${expected}`)) return false
      const image = new Image()
      image.src = url
      await image.decode()
      return true
    }, svgMark ?? `cli-${id}.png`)
    await step(
      `catalog ${id} shows its mark, command or installation link and detected state`,
      branded &&
        (await row.getByText(label, { exact: true }).count()) === 1 &&
        // Instalado: va arriba con su comando; disponible: rejilla plegada con su enlace.
        (await row.getAttribute('data-cli-catalog-installed')) === String(id === 'grok') &&
        (id === 'grok'
          ? (await row.getByText(command, { exact: true }).count()) === 1
          : (await row
              .getByRole('link', { name: /How to install|Cómo instalar/ })
              .getAttribute('href')) === installUrl) &&
        entry?.command === command &&
        entry?.installUrl === installUrl &&
        entry?.installed === (id === 'grok'),
      JSON.stringify(entry),
    )
  }
  await step(
    'catalog has no agent selectors or switches',
    (await page.locator('[data-cli-catalog-id]').getByRole('switch').count()) === 0 &&
      (await page
        .locator('[data-cli-catalog-id] select, [data-cli-catalog-id] [role="combobox"]')
        .count()) === 0,
  )
  await page.locator('[data-providers-available]').evaluate((heading) => {
    heading.scrollIntoView({ block: 'start' })
  })
  await shot('providers-catalog')
  const claudeText = await claude.innerText()
  const codexText = await codex.innerText()
  await step(
    'version, masked account, plan and model count are shown',
    /1.2.3/.test(await claude.innerText()) &&
      !/Claude fixture/.test(await claude.innerText()) &&
      /c•••@example.test/.test(await claude.innerText()) &&
      !/carlos@example.test/.test(await claude.innerText()) &&
      /pro/.test(await claude.innerText()) &&
      modelCount > 0 &&
      new RegExp(`\\b${modelCount} (models|modelos)`).test(await claude.innerText()),
    JSON.stringify({ card: claudeText, providers: providerSnapshot, modelCount }),
  )
  await step(
    'Providers has no model selectors',
    (await page.locator('[data-provider-id] select').count()) === 0 &&
      (await codex.getAttribute('data-provider-installed')) === 'true',
  )
  await step(
    'missing session offers a copyable login command',
    /Signed out|Sin sesión/.test(await codex.innerText()) &&
      (await codex.getByText('codex login', { exact: true }).isVisible()) &&
      (await codex.getByRole('button', { name: /Copy command|Copiar comando/ }).isVisible()),
    JSON.stringify({ card: codexText, providers: providerSnapshot }),
  )
  await open('Model routing')
  const customize = page.getByRole('button', { name: 'Customize', exact: true })
  if (await customize.count()) await customize.click()
  const executorModel = page
    .locator('[data-settings-anchor="routing-executor"]')
    .getByLabel('Executor · Mechanical model', { exact: true })
  await executorModel.click()
  const modelSearch = page.getByPlaceholder('Filter models...')
  const choices = modelSearch.locator('..').getByRole('button')
  const chosen = chatModels.find((model) => model.id !== 'sonnet')
  if (!chosen) throw new Error('Claude model catalog has no alternative option')
  await modelSearch.fill(chosen.id)
  const saved = page.waitForResponse(
    (res) => res.url().endsWith('/api/config') && res.request().method() === 'PUT',
  )
  await choices.filter({ hasText: chosen.name }).first().click()
  if (!(await saved).ok()) throw new Error('Executor model save failed')
  await open('Model routing')
  await step(
    'Executor model persists after reload in Model routing',
    squash(await executorModel.innerText()) === squash(chosen.name) &&
      (await api('/api/config', { headers })).data.roleAssignments.executor.model === chosen.id,
  )
  await open('Providers')
  await openAvailable()
  await shot('providers')
  rmSync(grokBinary)
  const refreshed = page.waitForResponse((res) => res.url().includes('/api/providers?refresh=1'))
  await page.getByRole('button', { name: /Refresh providers|Refrescar providers/ }).click()
  const refreshedResponse = await refreshed
  await step('refresh requests a fresh provider probe', refreshedResponse.ok())
  await page.locator('[data-cli-catalog-id="grok"][data-cli-catalog-installed="false"]').waitFor()
  await step(
    'refresh updates catalog detection after removing grok from PATH',
    (await refreshedResponse.json()).catalog.find((cli) => cli.id === 'grok')?.installed === false,
  )
  const hidden = page.waitForResponse(
    (res) => res.url().endsWith('/api/clis') && res.request().method() === 'PUT',
  )
  await claude.getByRole('switch').uncheck()
  if (!(await hidden).ok()) throw new Error('Visibility save failed')
  await open('Providers')
  await step(
    'picker visibility persists after reload',
    !(await claude.getByRole('switch').isChecked()) &&
      (await api('/api/clis')).data.hiddenClis.includes('claude'),
  )
  await open('Model routing')
  const executor = page.locator('[data-settings-anchor="routing-executor"]')
  await step(
    'Model routing shares Executor model and retains hidden current agent',
    squash(await executorModel.innerText()) === squash(chosen.name) &&
      /Claude/.test(await executor.getByLabel('Executor · Mechanical agent').innerText()),
  )
  const reviewer = page.locator('[data-settings-anchor="routing-reviewer"]')
  await reviewer.getByLabel('Reviewer agent').click()
  await step(
    'hidden CLI is absent from other role pickers after reload',
    (await reviewer.getByRole('button', { name: 'claude', exact: true }).count()) === 0 &&
      (await reviewer.getByRole('button', { name: 'gemini', exact: true }).count()) === 0,
  )
  await shot('providers-hidden-routing')
  // No project task is run: this flow verifies configuration and its real UI consumer.
  await step(
    'Executor role remains assigned on disk',
    /agent: claude/.test(readFileSync(join(root, 'orchestos.config.yaml'), 'utf8')),
  )
}
