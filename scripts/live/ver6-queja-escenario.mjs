// En vivo, VER.6.1: una queja deja un escenario; una tarea posterior con el botón aún roto lo muestra fallido, y arreglado, pasado.
// CLIs y navegador reales: `bun run gate:evidence -- --label ver6-live -- bun scripts/live/ver6-queja-escenario.mjs`. Capturas en VER6_SHOTS.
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
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'ver6-live-')))
const root = path.join(temp, 'app')
if (!process.env.ORCHESTOS_HOME?.includes('orchestos-evidence-'))
  throw new Error('Córrelo con bun run gate:evidence')
const shots = process.env.VER6_SHOTS ?? tmpdir()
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
  const session = await api('/api/chat/sessions', {
    projectId: project.id,
    agent: 'claude',
    mode: 'code',
  })
  await api('/api/chat', {
    sessionId: session.id,
    message:
      'The Menu button you finished does nothing when I click it: the links to the dishes never show up. Do not fix it now and do not create tasks: just answer in one line.',
    requestKey: randomUUID(),
    effort: 'low',
    approvalMode: 'auto-edit',
    fileIds: [],
  })
  let timeline
  do {
    await Bun.sleep(500)
    timeline = await api(`/api/chat/sessions/${session.id}/timeline`)
  } while (!timeline.turns.length || !timeline.turns.every((turn) => turn.settled))
  evidence.notice = /Escape recorded: [^"]*/.exec(JSON.stringify(timeline))?.[0]
  evidence.report = JSON.stringify(timeline).match(/.{0,200}report_escape.{0,1500}/)?.[0]
  if (!evidence.notice?.includes('Scenario added'))
    throw new Error(`no scenario: ${evidence.notice}`)

  if (process.env.VER6_COMPLAINT_ONLY) throw new Error('complaint only')

  const runTask = async (id, description) => {
    await api('/api/tasks', { id, description, output: ['index.html'] })
    await api(`/api/tasks/${id}/run`, {})
    for (;;) {
      await Bun.sleep(1000)
      const task = (await api('/api/tasks')).tasks.find((item) => item.id === id)
      if (!['pending', 'running', 'in_progress'].includes(task.status) && task.runId) {
        const run = (await api('/api/runs')).find((item) => item.id === task.runId)
        return { status: task.status, scenarios: run?.scenarios, screenshots: run?.screenshots }
      }
    }
  }
  evidence.broken = await runTask(
    'phone',
    'In index.html change the footer text to "2026 · 555 0100". Change nothing else.',
  )
  writeFileSync(
    path.join(root, 'index.html'),
    readFileSync(path.join(root, 'index.html'), 'utf8').replace(
      '<script></script>',
      "<script>document.getElementById('menu').onclick=()=>{document.getElementById('nav').hidden=false}</script>",
    ),
  )
  git('commit', '-qam', 'fix menu')
  evidence.fixed = await runTask(
    'hours',
    'In index.html change the h1 text to "Bistro on the corner, open daily". Change nothing else.',
  )

  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByText('Dev', { exact: true }).first().click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
  const panel = async (id) => {
    await page.locator(`[data-task-row][data-task-id="${id}"]`).click()
    const box = page.locator(`[data-task-detail][data-task-id="${id}"]`)
    await box.getByText(/^Scenarios \d/).waitFor({ timeout: 10_000 })
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(shots, `ver6-${id}.png`) })
    return box
  }
  const failed = await panel('phone')
  evidence.failedPanel = (await failed.innerText()).replace(/\s+/g, ' ')
  // VER.4.3: cada captura cuelga de su fallo y no se repite en la galería.
  const names = (images) =>
    images.evaluateAll((all) => all.filter((img) => img.naturalWidth > 0).map((img) => img.alt))
  const failure = /^(scenario|click)-/
  await failed.locator('li img[alt^="click-"]').first().waitFor({ timeout: 10_000 })
  evidence.shotsInFailures = (await names(failed.locator('li img'))).sort()
  evidence.shotsInGallery = (await names(failed.locator('img:not(li img)'))).filter((name) =>
    failure.test(name),
  )
  // El aviso de actualización puede tapar el botón de cerrar.
  await page.keyboard.press('Escape')
  const passed = await panel('hours')
  evidence.passedPanel = (await passed.innerText()).replace(/\s+/g, ' ')
  await passed.getByRole('button', { name: 'Remove', exact: true }).click()
  await passed.locator('s').waitFor({ timeout: 5_000 })
  await page.screenshot({ path: path.join(shots, 'ver6-removed.png') })
  evidence.escapesAfterRemove = (await api('/api/usage')).escapes.find(
    (row) => row.projectId === project.id,
  )?.escaped
  // El Revisor suma los suyos: el total varía.
  const passedOf = (text) => {
    const [, passed, total] = /Scenarios (\d+)\/(\d+)/.exec(text) ?? []
    return total ? passed === total : undefined
  }
  evidence.ok =
    evidence.broken.status === 'done' &&
    evidence.broken.scenarios?.[0]?.status === 'fail' &&
    evidence.broken.screenshots.some((name) => name.startsWith('scenario-')) &&
    JSON.stringify(evidence.shotsInFailures) ===
      JSON.stringify(evidence.broken.screenshots.filter((name) => failure.test(name)).sort()) &&
    evidence.shotsInFailures.some((name) => name.startsWith('scenario-')) &&
    evidence.shotsInGallery.length === 0 &&
    evidence.fixed.status === 'done' &&
    evidence.fixed.scenarios?.[0]?.status === 'pass' &&
    passedOf(evidence.failedPanel) === false &&
    passedOf(evidence.passedPanel) === true &&
    evidence.escapesAfterRemove === 1
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'ver6-error.png') })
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
