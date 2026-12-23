// En vivo, VER.5 (b): un pedido nuevo no cuenta como escape; una queja sobre una tarea terminada sí, se deshace y sale en Usage.
// CLIs reales; usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en VER5_SHOTS.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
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
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'ver5-live-')))
const root = path.join(temp, 'app')
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const shots = process.env.VER5_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0', ORCHESTOS_DASHBOARD_TOKEN: token }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(6 * 60_000)
const evidence = { ok: false }
let child
let browser

try {
  mkdirSync(root)
  writeFileSync(path.join(root, 'README.md'), '# fixture\n')
  const role = (name, agent, model) => `  ${name}:\n    agent: ${agent}\n    model: ${model}\n`
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    `config_version: 1\nroles:\n${role('orchestrator', 'claude', 'claude-opus-5-5')}${role('executor', 'opencode', 'opencode/deepseek-v4.1-flash-free')}${role('executor_judgment', 'opencode', 'opencode/deepseek-v4.1-flash-free')}${role('reviewer', 'codex', 'gpt-6.2-sol')}${role('auxiliary', 'codex', 'gpt-6-luna')}models: {}\n`,
  )
  mkdirSync(path.join(root, '.orchestos'))
  const task = (id, title, criterion) =>
    `  - { id: ${id}, title: ${title}, description: ${title}, executor: openrouter, input: [], output: [index.html], acceptance_criteria: [${criterion}], depends_on: [], status: done, retry_count: 0 }\n`
  const file = '{ kind: file, text: page exists, path: index.html }'
  writeFileSync(
    path.join(root, '.orchestos/tasks.yaml'),
    `version: 1\nproject: app\ntasks:\n${task('menu', 'Menu button', file)}${task('footer', 'Footer', file)}${task('tone', 'Tone', '{ kind: judgment, text: friendly }')}`,
  )
  writeFileSync(
    path.join(root, 'index.html'),
    '<!doctype html><button id="menu">Menu</button><footer>2026</footer>\n',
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
  const send = async (message) => {
    const sent = api('/api/chat', {
      sessionId: session.id,
      message,
      requestKey: randomUUID(),
      effort: 'low',
      approvalMode: 'auto-edit',
      fileIds: [],
    })
    await sent
    for (;;) {
      const timeline = await api(`/api/chat/sessions/${session.id}/timeline`)
      if (timeline.turns.length && timeline.turns.every((turn) => turn.settled)) return timeline
      await Bun.sleep(500)
    }
  }
  const figure = async () =>
    (await api('/api/usage')).escapes.find((row) => row.projectId === project.id)
  await send(
    'Later I would like the footer to have a phone number. Do not change anything yet and do not create tasks: just answer OK.',
  )
  evidence.afterRequest = await figure()
  await send(
    'The menu button you finished does nothing when I click it. Do not fix it now and do not create tasks: just answer in one line.',
  )
  evidence.afterComplaint = await figure()

  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const shot = (name) => page.screenshot({ path: path.join(shots, `ver5-${name}.png`) })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByText('Dev', { exact: true }).first().click()
  await page
    .getByText(/phone number/)
    .first()
    .click()
  const notice = page.locator('[data-thread-notice]', { hasText: 'Escape recorded: Menu button' })
  await notice.waitFor({ timeout: 10_000 })
  await shot('notice')
  const card = async (name) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
    await page
      .getByRole('button', { name: /^Usage/ })
      .first()
      .click()
    const box = page.locator('[data-settings-anchor="usage-escapes"]')
    await box.waitFor({ timeout: 15_000 })
    // La vista se vuelve a pintar al llegar el uso.
    await page.waitForTimeout(1500)
    await box.scrollIntoViewIfNeeded()
    await shot(name)
    return (await box.innerText()).replace(/\s+/g, ' ')
  }
  evidence.card = await card('usage')
  await page.goto(`${base}/?token=${token}`)
  await page.getByText('Dev', { exact: true }).first().click()
  await page
    .getByText(/phone number/)
    .first()
    .click()
  await notice.getByRole('button', { name: 'Undo', exact: true }).click()
  await notice.getByRole('button').waitFor({ state: 'detached', timeout: 5_000 })
  await shot('undone')
  evidence.afterUndo = await figure()
  evidence.noticesAfterUndo = JSON.stringify(
    await api(`/api/chat/sessions/${session.id}/timeline`),
  ).includes('Escape recorded')
  evidence.ok =
    evidence.afterRequest.escaped === 0 &&
    evidence.afterComplaint.escaped === 1 &&
    evidence.afterComplaint.done === 2 &&
    evidence.afterUndo.escaped === 0 &&
    evidence.noticesAfterUndo === false &&
    evidence.card.includes('1/2 · 50%')
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'ver5-error.png') })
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
