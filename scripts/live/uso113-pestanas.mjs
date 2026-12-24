// En vivo, USO.113: tres sitios públicos en pestañas, una parte de cada uno y un turno de un Claude real que las nombra.
// Usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en USO113_SHOTS.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { freePort, stop, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'uso113-live-')))
const root = path.join(temp, 'app')
const shots = process.env.USO113_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_DASHBOARD_TOKEN: token, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(4 * 60_000)
const evidence = { ok: false }
const sites = [
  { url: 'https://example.com/', pick: 'p' },
  { url: 'https://www.wikipedia.org/', pick: 'h1' },
  { url: 'https://www.iana.org/', pick: 'h1, h2' },
]
let child
let browser

try {
  mkdirSync(root)
  writeFileSync(path.join(root, 'README.md'), '# fixture\n')
  const role = (name, agent, model) => `  ${name}:\n    agent: ${agent}\n    model: ${model}\n`
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    `config_version: 1\nroles:\n${role('orchestrator', 'claude', 'claude-opus-5-5')}${role('executor', 'codex', 'gpt-6-luna')}${role('reviewer', 'codex', 'gpt-6.2-sol')}${role('auxiliary', 'codex', 'gpt-6-luna')}models: {}\n`,
  )
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', ...args],
      {
        cwd: root,
        stdio: 'pipe',
      },
    )
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'fixture')
  execFileSync(
    'bun',
    [
      '-e',
      'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
      root,
    ],
    { cwd: repo, env, stdio: 'pipe' },
  )
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const log = openSync(path.join(temp, 'dashboard.log'), 'a')
  child = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--no-open', '--port', String(port)], {
    cwd: repo,
    env,
    detached: true,
    stdio: ['ignore', log, log],
  })
  const headers = { 'x-orchestos-token': token, Origin: base, 'content-type': 'application/json' }
  await waitHealthy(`${base}/api/health`, child, headers, signal)
  const api = async (route, body) => {
    const response = await fetch(base + route, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error(`${route}: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const project = (await api('/api/projects')).find((item) => item.path === root)
  headers['x-orchestos-project-id'] = project.id
  const session = await api('/api/chat/sessions', {
    projectId: project.id,
    agent: 'claude',
    mode: 'code',
  })

  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const shot = (name) => page.screenshot({ path: path.join(shots, `uso113-${name}.png`) })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  const active = panel.locator('[data-preview-active]')
  const frame = active.frameLocator('iframe[title="Preview"]')
  const tabs = panel.locator('[data-preview-tab]')
  for (const [index, site] of sites.entries()) {
    if (index) await panel.getByRole('button', { name: 'New browser tab', exact: true }).click()
    const address = active.locator('[data-dev-browser-address]')
    await address.fill(site.url)
    await address.press('Enter')
    const target = frame.locator(site.pick).first()
    await target.waitFor({ timeout: 25_000 })
    await page.waitForTimeout(1_500)
    site.text = (await target.innerText()).trim().replace(/\s+/g, ' ')
  }
  for (const [index, site] of sites.entries()) {
    await tabs.nth(index).click()
    await page.waitForTimeout(400)
    await active.getByRole('button', { name: 'Select element', exact: true }).click()
    await frame.locator(site.pick).first().click()
    await page.waitForTimeout(1_500)
  }
  evidence.tabs = await tabs.allInnerTexts()
  evidence.parts = await page.locator('[data-browser-selection] > div').allInnerTexts()
  await shot('dark')
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-theme]')) el.dataset.theme = 'light'
  })
  await page.waitForTimeout(300)
  await shot('light')

  const box = page.locator('[data-composer-region] textarea').first()
  await box.fill(
    'Do not use tools or edit files. For each selected part answer one line: its page URL and its text.',
  )
  await box.press('Enter')
  while (true) {
    signal.throwIfAborted()
    const reply = await api(`/api/chat/sessions/${session.id}/messages`)
    const list = Array.isArray(reply) ? reply : (reply.messages ?? [])
    const answer = list.filter((item) => item.role === 'assistant').at(-1)
    if (answer?.content && sites.every(({ url }) => answer.content.includes(new URL(url).host))) {
      evidence.answer = answer.content
      evidence.sent = list.filter((item) => item.role === 'user').length
      break
    }
    await page.waitForTimeout(1_000)
  }
  evidence.sites = sites
  await page.waitForTimeout(1_000)
  evidence.partsAfter = await page.locator('[data-browser-selection] > div').count()
  await shot('answered')
  evidence.ok =
    evidence.tabs.length === 3 &&
    evidence.parts.length === 3 &&
    evidence.sent === 1 &&
    evidence.partsAfter === 0
} catch (error) {
  evidence.error = String(error?.stack ?? error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'uso113-error.png') })
} finally {
  await browser?.close()
  if (child) await stop(child)
  rmSync(temp, { recursive: true, force: true })
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
  process.exitCode = evidence.ok ? 0 : 1
}
