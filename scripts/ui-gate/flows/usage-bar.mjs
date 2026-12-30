import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { completedReply, knownTurnIds, run, writeGateRoles } from '../lib.mjs'

async function waitForRequest(requests, predicate, timeout = 15_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (requests.some(predicate)) return true
    await delay(100)
  }
  return false
}

async function waitForRequestAfter(requests, after, predicate, timeout = 5_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const match = requests.find(
      (entry) =>
        entry.observedAt > after && entry.observedAt <= deadline && predicate(entry.request),
    )
    if (match) return match
    await delay(100)
  }
  return null
}

export default async function usageBar({
  page,
  api,
  step,
  shot,
  note,
  visible,
  cleanup,
  statuslineHome,
}) {
  // Stop the previous document before registering a project it could discover while loading.
  // The request count below must belong to one app load, not both sides of a reload.
  const appUrl = page.url()
  await page.goto('about:blank')
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-13-5-'))
  writeFileSync(join(projectRoot, 'README.md'), '# UI.13.5\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['add', 'README.md', '.gitignore'], projectRoot)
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
  writeGateRoles(projectRoot)
  const projectList = await api('/api/projects')
  const project = (projectList.data ?? []).find((item) => item.path === projectRoot)
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    const projectsAfter = await api('/api/projects')
    await step(
      'no temporary UI projects remain after cleanup',
      !(projectsAfter.data ?? []).some((item) => item.path?.includes('/orchestos-ui-')),
      'temporary projects are cleaned after the flow',
    )
  })

  const statuslineDirectory = join(statuslineHome, 'claude-statusline')
  mkdirSync(statuslineDirectory, { recursive: true })
  const reset = Math.floor(Date.now() / 1000) + 3600
  const writeStatusline = (session, used) =>
    writeFileSync(
      join(statuslineDirectory, `${session}.json`),
      JSON.stringify({ rate_limits: { five_hour: { used_percentage: used, resets_at: reset } } }),
    )
  writeStatusline('old-session', 33)
  writeStatusline('new-session', 39)

  const requests = []
  page.on('request', (request) => {
    if (request.url().includes('/api/session/status'))
      requests.push({ request, observedAt: Date.now() })
  })
  await page.goto(appUrl, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectButton = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await step('temporary project is visible', await visible(projectButton), 'project in sidebar')
  if (await projectButton.isVisible()) await projectButton.click()
  const loaded = await waitForRequest(requests, () => true)
  await delay(3_000)
  const initialRequest = requests[0]?.request
  const initialHeaders = initialRequest?.headers() ?? {}
  await step(
    'one status request carries project id',
    loaded && requests.length === 1 && initialHeaders['x-orchestos-project-id'] === project.id,
    `requests=${requests.length}, header=${initialHeaders['x-orchestos-project-id'] ?? 'missing'}, expected=${project.id}`,
  )
  const quotaTooltip = async (button) => {
    await page.mouse.move(0, 0)
    await page.keyboard.press('Escape')
    await button.blur()
    await button.focus()
    await page.waitForFunction(
      (element) => Boolean(element.getAttribute('aria-describedby')),
      await button.elementHandle(),
    )
    const tooltipId = await button.getAttribute('aria-describedby')
    if (!tooltipId) throw new Error('Quota button has no tooltip reference after focus')
    const tooltip = page.locator(`[role="tooltip"][id="${tooltipId}"]`)
    await tooltip.waitFor({ state: 'visible' })
    const text = await tooltip.textContent()
    await page.keyboard.press('Escape')
    await button.blur()
    await tooltip.waitFor({ state: 'hidden' })
    return text
  }
  const claudeQuota = page.locator('footer button[data-quota-cli="claude"]')
  await step(
    'Claude quota uses newest session reading',
    await visible(claudeQuota.getByText('39%', { exact: true })),
    '39% used in status bar',
  )
  await step(
    'Claude quota bar shows the five-hour reset countdown',
    await visible(claudeQuota.getByText('1h 0m', { exact: true })),
    '1h 0m remaining until the fixture reset',
  )
  const quotaStatus = await api('/api/session/status', {
    headers: { 'x-orchestos-project-id': project.id },
  })
  const eligible = (quotaStatus.data?.clis ?? []).filter((cli) => cli.functional && cli.quotaSource)
  const quotaTitles = await page
    .locator('footer button[data-quota-cli]')
    .evaluateAll((buttons) => buttons.map((button) => button.dataset.quotaCli))
  await step(
    'quota bar lists only functional CLIs with a declared quota source',
    eligible.length > 0 &&
      quotaTitles.length === eligible.length &&
      eligible.every((cli) => quotaTitles.includes(cli.id)) &&
      !quotaTitles.includes('opencode'),
    JSON.stringify({ eligible: eligible.map((cli) => cli.id), quotaTitles }),
  )
  await shot('UI.46-quota-bar')
  const codexQuota = page.locator('button[data-quota-cli="codex"]')
  const resetCredits = quotaStatus.data?.clis?.find((cli) => cli.id === 'codex')?.rateLimits
    ?.resetCredits
  if (resetCredits?.available > 0) {
    await codexQuota.click()
    const row = page
      .locator('footer div.absolute')
      .getByText('Reset credits', { exact: true })
      .locator('..')
    await step(
      'Codex popover shows available reset credits',
      (await visible(row)) &&
        (await visible(row.getByText(String(resetCredits.available), { exact: true }))),
      `available=${resetCredits.available}`,
    )
    await shot('UI.63-reset-credits')
    await page.keyboard.press('Escape')
  } else {
    note('Codex reset credits: paso omitido', 'sin créditos')
  }

  const cacheHeaders = await page.evaluate(async () => {
    const [shell, bundle] = await Promise.all([fetch('/'), fetch('/app/dist/main.js')])
    return {
      shell: shell.headers.get('cache-control'),
      bundle: bundle.headers.get('cache-control'),
    }
  })
  await step(
    'app shell and bundle disable browser caching',
    /no-(cache|store)/.test(cacheHeaders.shell ?? '') &&
      cacheHeaders.bundle?.includes('no-cache') === true,
    `shell=${cacheHeaders.shell ?? 'missing'}, bundle=${cacheHeaders.bundle ?? 'missing'}`,
  )

  const refreshButton = page.getByRole('button', { name: 'Refresh usage', exact: true })
  const quota33 = claudeQuota.getByText('33%', { exact: true })
  const manualResponsePromise = page
    .waitForResponse(
      (response) =>
        response.url().includes('/api/session/status') && response.request().method() === 'GET',
    )
    .catch(() => null)
  await refreshButton.click()
  const manualResponse = await manualResponsePromise
  let saw33DuringRefresh = false
  let saw39DuringRefresh = false
  const manualRefreshDeadline = Date.now() + 2_000
  while (Date.now() < manualRefreshDeadline) {
    if (await quota33.isVisible().catch(() => false)) saw33DuringRefresh = true
    if (
      await claudeQuota
        .getByText('39%', { exact: true })
        .isVisible()
        .catch(() => false)
    )
      saw39DuringRefresh = true
    await delay(100)
  }
  await step(
    'manual usage refresh keeps the newest Claude quota',
    Boolean(manualResponse) && saw39DuringRefresh && !saw33DuringRefresh,
    `response=${Boolean(manualResponse)}, saw39=${saw39DuringRefresh}, saw33=${saw33DuringRefresh}`,
  )

  let scenarioSession = 0
  const refreshQuotaScenario = async (used, expectedTone, expectedClass) => {
    scenarioSession += 1
    writeStatusline(`quota-scenario-${scenarioSession}`, used)
    // The status endpoint intentionally serves cache entries for up to 10 seconds.
    await delay(10_500)
    const claudeButton = page.locator('button[data-quota-cli="claude"]')
    const quotaElements = claudeButton.locator('[data-quota-tone]')
    const deadline = Date.now() + 30_000
    let clicks = 0
    let response = null
    let rendered = false
    while (Date.now() < deadline && !rendered) {
      const responsePromise = page
        .waitForResponse(
          (item) => item.url().includes('/api/session/status') && item.request().method() === 'GET',
          { timeout: Math.max(1, deadline - Date.now()) },
        )
        .catch(() => null)
      await refreshButton.click()
      clicks += 1
      response = await responsePromise
      rendered = await page
        .waitForFunction(
          (expected) => {
            const elements = document
              .querySelector('button[data-quota-cli="claude"]')
              ?.querySelectorAll('[data-quota-tone]')
            return Boolean(
              elements?.length === 2 &&
                [...elements].every(
                  (element) => element.getAttribute('data-quota-tone') === expected,
                ),
            )
          },
          expectedTone,
          { timeout: Math.min(1_000, Math.max(1, deadline - Date.now())) },
        )
        .then(() => true)
        .catch(() => false)
      if (!rendered && Date.now() < deadline) await delay(1_000)
    }
    const bar = quotaElements.nth(0)
    const number = quotaElements.nth(1)
    const barTone = await bar.getAttribute('data-quota-tone')
    const numberTone = await number.getAttribute('data-quota-tone')
    const barClass = await bar.getAttribute('class')
    await step(
      `Claude footer quota color for ${used}% used`,
      Boolean(response) &&
        rendered &&
        barTone === expectedTone &&
        numberTone === expectedTone &&
        (!expectedClass || barClass?.split(/\s+/).includes(expectedClass)),
      `clicks=${clicks}, response=${Boolean(response)}, bar=${barTone}, number=${numberTone}, class=${barClass}`,
    )
  }
  await refreshQuotaScenario(50, 'caution', 'bg-yellow-400')
  await refreshQuotaScenario(70, 'warning', 'bg-orange-500')
  await refreshQuotaScenario(90, 'error', 'bg-app-error')

  await page.locator('button[data-quota-cli="claude"]').click()
  const fiveHourRow = page.locator('footer div.absolute div.space-y-3 > div.space-y-1').first()
  const popoverQuotaElements = fiveHourRow.locator('[data-quota-tone]')
  const popoverNumber = popoverQuotaElements.nth(0)
  const popoverBar = popoverQuotaElements.nth(1)
  const popoverNumberTone = await popoverNumber.getAttribute('data-quota-tone')
  const popoverBarTone = await popoverBar.getAttribute('data-quota-tone')
  const popoverBarClass = await popoverBar.getAttribute('class')
  await step(
    'Claude 5-hour popover quota shows error tone at 90% used',
    popoverNumberTone === 'error' &&
      popoverBarTone === 'error' &&
      popoverBarClass?.split(/\s+/).includes('bg-app-error'),
    `number=${popoverNumberTone}, bar=${popoverBarTone}, class=${popoverBarClass}`,
  )
  await page.keyboard.press('Escape')
  for (let session = 1; session <= scenarioSession; session += 1) {
    rmSync(join(statuslineDirectory, `quota-scenario-${session}.json`), { force: true })
  }
  await refreshQuotaScenario(39, 'normal', null)

  const codexTitleBeforeTurn = await quotaTooltip(codexQuota)
  await step(
    'Codex account quota is visible without a project session',
    /^Codex: \d+% 5-hour quota used$/.test(codexTitleBeforeTurn ?? ''),
    codexTitleBeforeTurn ?? 'Codex button title missing',
  )

  const requestsBeforeTurn = requests.length
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const codex = dialog.getByRole('button', { name: /Codex/ }).first()
  await step('Codex chat option visible', await visible(codex), 'Codex option')
  if (!(await codex.isVisible())) return
  await codex.click()
  const created = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/chat/sessions',
  )
  await page.getByRole('button', { name: 'Start Chat', exact: true }).click()
  const session = await (await created).json()
  const modelControl = page.locator('[data-composer-region] button[data-model-control]')
  await modelControl.click()
  const model = page.getByRole('button', { name: /gpt-6-luna/i }).first()
  await step('Luna model visible', await visible(model), 'gpt-6-luna')
  if (!(await model.isVisible())) return
  await model.click()
  await page.locator('[data-composer-region] [data-effort-control]').last().click()
  const medium = page.getByRole('menuitemradio', { name: /^medium$/i })
  await step('medium effort visible', await visible(medium), 'medium')
  if (!(await medium.isVisible())) return
  await medium.click()
  await page.locator('textarea:visible').last().fill('Responde únicamente: usage-bar-ok')
  const knownIds = await knownTurnIds(api, session.projectId, session.id)
  // Keep the refresh window anchored to the HTTP observation; settled determines completion.
  const responseAt = page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/chat' && response.request().method() === 'POST',
      { timeout: 180_000 },
    )
    .then(() => Date.now())
  await page.locator('textarea:visible').last().press('Enter')
  const reply = await completedReply(page, api, session.projectId, session.id, knownIds)
  const assistantResponse = reply.getByText('usage-bar-ok', { exact: true })
  const turnResponseAt = await responseAt
  const [turnFinished, refreshedAfterTurn] = await Promise.all([
    visible(assistantResponse, 5_000),
    waitForRequestAfter(requests, turnResponseAt, () => true, 5_000),
  ])
  await step(
    'usage refreshes after a real turn',
    Boolean(reply) &&
      turnFinished &&
      Boolean(refreshedAfterTurn) &&
      refreshedAfterTurn.observedAt > turnResponseAt &&
      refreshedAfterTurn.observedAt <= turnResponseAt + 5_000 &&
      requests.length > requestsBeforeTurn,
    `settledReply=${Boolean(reply)}, usage-bar-ok=${turnFinished}, refresh=${Boolean(refreshedAfterTurn)}, requests before=${requestsBeforeTurn}, after=${requests.length}, requestTimes=${requests.map((entry) => entry.observedAt).join(',')}, responseAt=${turnResponseAt}`,
  )

  const codexTitleAfterTurn = await quotaTooltip(codexQuota)
  await step(
    'Codex account quota remains visible after a real turn',
    /^Codex: \d+% 5-hour quota used$/.test(codexTitleAfterTurn ?? ''),
    codexTitleAfterTurn ?? 'Codex button title missing after turn',
  )

  rmSync(statuslineDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  mkdirSync(statuslineDirectory, { recursive: true })
  writeFileSync(
    join(statuslineDirectory, 'expired-session.json'),
    JSON.stringify({ rate_limits: { five_hour: { used_percentage: 80, resets_at: 1 } } }),
  )
  await delay(10_500)
  const expiredRefresh = page.waitForResponse(
    (response) =>
      response.url().includes('/api/session/status') && response.request().method() === 'GET',
    { timeout: 5_000 },
  )
  await refreshButton.click()
  await expiredRefresh
  await delay(4_000)
  const expiredRefreshAgain = page.waitForResponse(
    (response) =>
      response.url().includes('/api/session/status') && response.request().method() === 'GET',
    { timeout: 5_000 },
  )
  await refreshButton.click()
  await expiredRefreshAgain
  const expiredClaudeTitle = await quotaTooltip(page.locator('button[data-quota-cli="claude"]'))
  await step(
    'an expired Claude window is shown as fully available',
    /0% 5-hour quota used/.test(expiredClaudeTitle ?? ''),
    expiredClaudeTitle ?? 'Claude button title missing after expired reset',
  )
  await step(
    'Claude tooltip reports missing statusLine routing',
    (expiredClaudeTitle ?? '').includes('Claude statusLine is not routed through OrchestOS'),
    expiredClaudeTitle ?? 'Claude tooltip missing',
  )

  const stalePath = join(statuslineDirectory, 'expired-session.json')
  const staleObservedAt = new Date(Date.now() - 3_600_000)
  writeFileSync(
    stalePath,
    JSON.stringify({
      rate_limits: {
        five_hour: { used_percentage: 80, resets_at: Math.floor(Date.now() / 1000) - 1800 },
      },
    }),
  )
  utimesSync(stalePath, staleObservedAt, staleObservedAt)
  await delay(10_500)
  const staleRefresh = page.waitForResponse(
    (response) =>
      response.url().includes('/api/session/status') && response.request().method() === 'GET',
    { timeout: 10_000 },
  )
  await refreshButton.click()
  const staleResponse = await staleRefresh
  const stalePayload = await staleResponse.json()
  await page.waitForFunction(() =>
    document.querySelector('button[data-quota-cli="claude"]')?.textContent?.includes('—'),
  )
  const staleButton = page.locator('button[data-quota-cli="claude"]')
  const staleTitle = await quotaTooltip(staleButton)
  const staleClaude = stalePayload.clis?.find((cli) => cli.id === 'claude')
  const staleWindow = staleClaude?.rateLimits?.windows?.find((window) => window.id === 'five_hour')
  await step(
    'a Claude reading before its expired reset shows missing data instead of 100%',
    staleTitle?.includes('no data since') &&
      !staleTitle.includes('100%') &&
      (await staleButton.locator('div[style]').count()) === 0 &&
      staleWindow?.observedAt === staleObservedAt.toISOString(),
    `title=${staleTitle}, windowObservedAt=${staleWindow?.observedAt}, cliObservedAt=${staleClaude?.observedAt}`,
  )
}
