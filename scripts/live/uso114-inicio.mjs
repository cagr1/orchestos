// En vivo, USO.114: la página de inicio con un servidor lanzado a mano, el dashboard real (4242) como otro proyecto y sitios públicos visitados.
// Usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en USO114_SHOTS.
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
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'uso114-live-')))
const root = path.join(temp, 'app')
const shots = process.env.USO114_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_DASHBOARD_TOKEN: token, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(4 * 60_000)
const evidence = { ok: false }
const visits = [
  'https://lucide.dev/icons/',
  'https://www.wikipedia.org/',
  'https://www.iana.org/',
  'https://example.com/',
]
// El checkout que sirve el 4242.
const main = execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8' })
  .split('\n')[0]
  .slice(9)
let site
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
  writeFileSync(
    path.join(root, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>Volcán Café</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Ccircle cx='5' cy='5' r='5' fill='orangered'/%3E%3C/svg%3E"><h1>Volcán</h1>`,
  )
  writeFileSync(path.join(root, 'package.json'), '{"scripts":{"dev":"vite"}}')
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
      'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); for (const root of process.argv.slice(1)) await ensureProject(root)',
      root,
      main,
    ],
    { cwd: repo, env, stdio: 'pipe' },
  )
  site = spawn('python3', ['-m', 'http.server', String(await freePort()), '--bind', '127.0.0.1'], {
    cwd: root,
    stdio: 'ignore',
  })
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
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const shot = (name) => page.screenshot({ path: path.join(shots, `uso114-${name}.png`) })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  const active = panel.locator('[data-preview-active]')
  const frame = active.frameLocator('iframe[title="Preview"]')
  for (const url of visits) {
    const address = active.locator('[data-dev-browser-address]')
    await address.fill(url)
    await address.press('Enter')
    await frame.locator('body *').first().waitFor({ state: 'attached', timeout: 25_000 })
    await page.waitForTimeout(2_500)
  }
  const plus = page.getByRole('button', { name: 'New browser tab', exact: true })
  // El aviso de versión nueva tapa la captura.
  await page.addStyleTag({
    content: '[data-sonner-toaster], [role="status"]:has(button) { display: none !important }',
  })
  const opened = Date.now()
  await plus.click()
  const start = active.getByRole('toolbar', { name: 'Browser start page' })
  await start.getByText('Volcán Café').waitFor({ timeout: 15_000 })
  evidence.shownMs = Date.now() - opened
  await start.getByText('running in other projects').click()
  await page.waitForTimeout(1_500)
  evidence.rows = await start.locator('[data-local-site]').allInnerTexts()
  evidence.cards = await start.locator('[data-start-card]').allInnerTexts()
  evidence.icons = await start
    .locator('[data-start-card] img, [data-local-site] img')
    .evaluateAll((list) => list.filter((img) => img.naturalWidth > 0).length)
  await shot('dark')
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-theme]')) el.dataset.theme = 'light'
  })
  await page.waitForTimeout(300)
  await shot('light')
  await page.getByRole('button', { name: 'Split layout', exact: true }).click()
  await page.waitForTimeout(500)
  await shot('split')
  await start.getByText('Volcán Café').click()
  await frame.getByRole('heading', { name: 'Volcán' }).waitFor({ timeout: 10_000 })
  evidence.ok =
    evidence.rows[0].includes('Volcán Café') &&
    evidence.rows.some((row) => row.includes(':4242')) &&
    evidence.cards.length === visits.length
} catch (error) {
  evidence.error = String(error?.stack ?? error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'uso114-error.png') })
} finally {
  await browser?.close()
  if (child) await stop(child)
  site?.kill()
  rmSync(temp, { recursive: true, force: true })
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
  process.exitCode = evidence.ok ? 0 : 1
}
