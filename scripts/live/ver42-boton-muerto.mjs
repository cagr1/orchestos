// En vivo, VER.4.2: una tarea real sobre una web con un botón sin efecto termina bien y el panel lo dice.
// `bun run gate:evidence -- --label ver42-clicks -- bun scripts/live/ver42-boton-muerto.mjs`. Capturas en VER42_SHOTS.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { freePort, stop, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'ver42-live-')))
const root = path.join(temp, 'app')
if (!process.env.ORCHESTOS_HOME?.includes('orchestos-evidence-'))
  throw new Error('Córrelo con bun run gate:evidence')
const shots = process.env.VER42_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0', ORCHESTOS_DASHBOARD_TOKEN: token }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(9 * 60_000)
const evidence = { ok: false }
const html = (script) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bistro</title></head>
<body><h1>Bistro on the corner</h1><button id="menu">Menu</button>
<nav id="nav" hidden><a href="#lunch">Lunch dishes</a> <a href="#dinner">Dinner dishes</a></nav>
<section id="lunch"><h2>Lunch</h2></section><section id="dinner"><h2>Dinner</h2></section>
<footer>2026</footer><script>${script}</script></body></html>
`
let child
let browser

try {
  mkdirSync(path.join(root, '.orchestos'), { recursive: true })
  const role = (name, agent, model) =>
    `  ${name}:\n    agent: ${agent}\n    model: ${model}\n    effort: low\n`
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    `config_version: 1\nroles:\n${role('orchestrator', 'claude', 'claude-sonnet-5-6')}${role('executor', 'claude', 'claude-haiku-5-5')}${role('reviewer', 'claude', 'claude-sonnet-5-6')}models: {}\n`,
  )
  writeFileSync(
    path.join(root, '.orchestos/tasks.yaml'),
    'version: 1\nproject: app\ntasks:\n  - { id: menu, title: Menu button, description: A Menu button that opens the navigation, executor: openrouter, input: [], output: [index.html], acceptance_criteria: [{ kind: file, text: page exists, path: index.html }], depends_on: [], status: done, retry_count: 0 }\n',
  )
  writeFileSync(path.join(root, 'index.html'), html(''))
  writeFileSync(path.join(root, '.gitignore'), '.orchestos/\n')
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', ...args],
      { cwd: root, stdio: 'pipe' },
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
    const data = await response.json()
    return data.data ?? data
  }
  const project = (await api('/api/projects')).find((item) => item.path === root)
  headers['x-orchestos-project-id'] = project.id
  const runTask = async (id, description) => {
    await api('/api/tasks', { id, description, output: ['index.html'] })
    await api(`/api/tasks/${id}/run`, {})
    for (;;) {
      await Bun.sleep(1000)
      const task = (await api('/api/tasks')).tasks.find((item) => item.id === id)
      if (!['pending', 'running', 'in_progress'].includes(task.status) && task.runId) {
        const run = (await api('/api/runs')).find((item) => item.id === task.runId)
        return { status: task.status, deadClicks: run?.deadClicks, screenshots: run?.screenshots }
      }
    }
  }
  evidence.broken = await runTask(
    'phone',
    'In index.html change the footer text to "2026 · 555 0100". Change nothing else.',
  )
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  // Solo se fuerza que haya versión nueva: lo que se mide es dónde cae el aviso.
  await page.route('**/api/dashboard/build*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), behind: 1 } })
  })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByText('Dev', { exact: true }).first().click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
  await page.locator('[data-task-row][data-task-id="phone"]').click()
  const box = page.locator('[data-task-detail][data-task-id="phone"]')
  await box.getByText('Dead buttons', { exact: true }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(shots, 'ver42-dead.png') })
  await page.locator('[data-dashboard-update-entry]').waitFor({ timeout: 10_000 })
  const thumb = box.locator('img[data-screenshot-source*="1280"]').first()
  await thumb.click()
  const zoomed = page.locator('dialog[open] img')
  evidence.zoom = await zoomed.evaluate((img) => [img.clientWidth, img.naturalWidth])
  await page.screenshot({ path: path.join(shots, 'ver42-zoom.png') })
  await page.keyboard.press('Escape')
  await zoomed.waitFor({ state: 'detached', timeout: 5_000 })
  evidence.panelStays = await box.isVisible()
  evidence.panel = (await box.innerText()).replace(/\s+/g, ' ')
  // Playwright falla si otro elemento recibe el clic.
  await box.getByRole('button', { name: 'Close task detail' }).click({ timeout: 5_000 })
  await box.waitFor({ state: 'detached', timeout: 5_000 })
  evidence.ok =
    evidence.zoom[0] > 1000 &&
    evidence.panelStays &&
    evidence.broken.status === 'done' &&
    JSON.stringify(evidence.broken.deadClicks?.map(({ label, width }) => [label, width])) ===
      '[["Menu",390],["Menu",1280]]' &&
    /Dead buttons Menu ?390px · 1280px/.test(evidence.panel)
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'ver42-error.png') })
} finally {
  await browser?.close()
  if (child) await stop(child)
  const dashboardLog = path.join(temp, 'dashboard.log')
  if (!evidence.ok && existsSync(dashboardLog))
    evidence.log = readFileSync(dashboardLog, 'utf8').slice(-2500)
  rmSync(temp, { recursive: true, force: true })
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = evidence.ok ? 0 : 1
}
