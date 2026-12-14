import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [destination, ...flags] = process.argv.slice(2)
if (!destination || flags.some((flag) => flag !== '--smoke')) {
  console.error('Uso: node scripts/live/norte2-ensayo.mjs <out> [--smoke]')
  process.exit(1)
}
const repo = fileURLToPath(new URL('../../', import.meta.url))
const out = path.resolve(destination)
const smoke = flags.includes('--smoke')
const { chromium } = createRequire(path.join(repo, 'package.json'))('playwright')
const started = Date.now()
const result = { phases: {}, totalMs: 0 }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
mkdirSync(out, { recursive: true })
const tmp = mkdtempSync(path.join(tmpdir(), 'norte2-'))
const root = path.join(tmp, 'cafe-alto')
const env = {
  ...process.env,
  ORCHESTOS_HOME: path.join(tmp, 'home'),
  ORCHESTOS_CLAUDE_USAGE_LIVE: '0',
}
let dash
let browser
let page
let log
let project
let composer
let base
const token = randomBytes(32).toString('hex')

async function api(route, init = {}) {
  const response = await fetch(base + route, {
    ...init,
    signal: AbortSignal.timeout(5000),
    headers: {
      'x-orchestos-token': token,
      ...(project ? { 'x-orchestos-project-id': project.id } : {}),
      ...init.headers,
    },
  })
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${route}: ${response.status}`)
  return response.json()
}

async function until(check, deadline, description) {
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await sleep(Math.min(500, Math.max(0, deadline - Date.now())))
  }
  throw new Error(`Timeout: ${description}`)
}

async function capture(phase, name) {
  const filename = `${name}.png`
  try {
    await page.screenshot({ path: path.join(out, filename), timeout: 5000 })
    phase.screenshots.push(filename)
  } catch (error) {
    phase.screenshotError = String(error)
  }
}

// Al fallar una fase: requests del navegador que no terminaron y si la página aún alcanza al servidor.
const inflight = new Map()
async function diagnose() {
  const now = Date.now()
  const pending = [...inflight.values()].map((r) => ({ ...r, openMs: now - r.at }))
  const health = await page
    .evaluate(async () => {
      const t = Date.now()
      const r = await Promise.race([
        fetch('/api/health').then((x) => x.status),
        new Promise((res) => setTimeout(() => res('hang'), 10000)),
      ])
      return { r, ms: Date.now() - t }
    })
    .catch((error) => ({ r: String(error) }))
  return { pending, health }
}

async function phase(name, limit, run) {
  const entry = { ms: 0, ok: false, error: null, screenshots: [] }
  result.phases[name] = entry
  const start = Date.now()
  const deadline = start + limit
  const remaining = () => {
    const ms = deadline - Date.now()
    if (ms <= 0) throw new Error(`Timeout: fase ${name}`)
    return ms
  }
  try {
    await run(entry, deadline, remaining)
    entry.ok = true
  } catch (error) {
    entry.error = String(error)
    entry.diagnosis = await diagnose()
  } finally {
    entry.ms = Date.now() - (name === 'B' && entry.enterAt ? entry.enterAt : start)
    // Terminales repetidas (ensayo 6): lo que el servidor guarda y lo que la barra muestra.
    entry.devProcesses = await api('/api/dev-processes')
      .then((list) =>
        list.map(({ command, origin, code, url }) => ({ command, origin, code, url })),
      )
      .catch((error) => String(error))
    entry.terminalTabs = await page
      ?.locator('[data-process-tab], [data-terminal-tab]')
      .allInnerTexts()
      .catch((error) => String(error))
    await capture(entry, name)
    console.log(JSON.stringify({ phase: name, ...entry }))
  }
}

async function send(entry, remaining, message) {
  if (message) await composer.fill(message, { timeout: remaining() })
  const request = page
    .waitForRequest(
      (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/chat',
      { timeout: Math.min(5000, remaining()) },
    )
    .then(
      () => true,
      () => false,
    )
  entry.enterAt = Date.now()
  await composer.press('Enter', { timeout: remaining() })
  // Codo a codo: mandar con el agente trabajando o con un adjunto subiendo deja el mensaje en cola
  // (Queued/Pending) y sale después; eso es un envío aceptado, no un Enter perdido.
  const held = page
    .locator('[data-queued-message], [data-pending-message]')
    .first()
    .waitFor({ state: 'visible', timeout: Math.min(5000, remaining()) })
    .then(
      () => true,
      () => false,
    )
  const accepted = await new Promise((resolve) => {
    let pending = 2
    const settle = (ok) => (ok ? resolve(true) : --pending === 0 && resolve(false))
    request.then(settle)
    held.then((ok) => {
      if (ok) entry.queued = true
      settle(ok)
    })
  })
  entry.enterFailed = !accepted
  if (entry.enterFailed) {
    const fallback = page
      .waitForRequest(
        (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/chat',
        { timeout: Math.min(5000, remaining()) },
      )
      .then(
        () => true,
        () => false,
      )
    await page
      .getByRole('button', { name: 'Send message', exact: true })
      .click({ timeout: remaining() })
    if (!(await fallback)) throw new Error('El botón tampoco envió POST /api/chat')
  }
}

async function previewText(text, exact = false) {
  const frame = page.frameLocator('iframe[title="Preview"]')
  if (!exact)
    return frame
      .getByText(text)
      .first()
      .isVisible()
      .catch(() => false)
  // Un título partido en líneas (`<br>`, `<em>`) no lo halla getByText exacto: se compara su texto visible.
  const headings = await frame
    .locator('h1, h2, h3')
    .allInnerTexts()
    .catch(() => [])
  return headings.some((heading) => heading.replace(/\s+/g, ' ').trim() === text)
}

try {
  mkdirSync(root, { recursive: true })
  execFileSync(
    'bun',
    [
      '-e',
      'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
      root,
    ],
    { cwd: repo, env, stdio: 'pipe', timeout: 30_000 },
  )
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    [
      'config_version: 1',
      'roles:',
      ...['orchestrator', 'executor', 'reviewer', 'auxiliary'].flatMap((role) => [
        `  ${role}:`,
        '    agent: codex',
        `    model: ${['orchestrator', 'executor'].includes(role) ? 'gpt-6-luna' : 'gpt-6.1-sol'}`,
        '    effort: medium',
      ]),
      'models: {}',
      '',
    ].join('\n'),
  )
  const port = await new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const assigned = server.address().port
      server.close((error) => (error ? reject(error) : resolve(assigned)))
    })
  })
  base = `http://127.0.0.1:${port}`
  log = openSync(path.join(out, 'dashboard.log'), 'a')
  dash = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--port', String(port)], {
    cwd: repo,
    env: { ...env, ORCHESTOS_DASHBOARD_TOKEN: token },
    detached: true,
    stdio: ['ignore', log, log],
  })
  let spawnError
  dash.once('error', (error) => {
    spawnError = error
  })
  await until(
    async () => {
      if (spawnError) throw spawnError
      if (dash.exitCode !== null) throw new Error(`Dashboard exit ${dash.exitCode}`)
      return api('/api/health').then(
        () => true,
        () => false,
      )
    },
    Date.now() + 30_000,
    'dashboard health',
  )
  const projects = await api('/api/projects')
  project = (Array.isArray(projects) ? projects : (projects.data ?? projects.projects)).find(
    (row) => row.path === root,
  )
  if (!project) throw new Error('Proyecto no registrado por ensureProject')
  const created = await api('/api/chat/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, agent: 'codex', mode: 'code', title: 'NORTE.2' }),
  })
  const sessionId = created.data?.id ?? created.id ?? created.session?.id
  if (!sessionId) throw new Error('Sesión sin ID')
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('request', (req) =>
    inflight.set(req, { method: req.method(), url: req.url().replace(base, ''), at: Date.now() }),
  )
  // Con respuesta, el servidor ya contestó: \`requestfinished\` no llega si la página no lee el cuerpo (NORTE.2.13).
  page.on('response', (res) => inflight.delete(res.request()))
  page.on('requestfailed', (req) => inflight.delete(req))
  page.setDefaultTimeout(10_000)
  await page.goto(`${base}/#t=${token}`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(
    ({ projectId, sessionId }) => {
      localStorage.setItem('orchestos-last-dev', JSON.stringify({ projectId, sessionId }))
      localStorage.removeItem('orchestos-dev-session-tabs')
    },
    { projectId: project.id, sessionId },
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  inflight.clear()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: 'cafe-alto', exact: true }).click()
  composer = page.locator('[data-composer-region] textarea:visible').last()
  await composer.waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  await page
    .getByRole('button', { name: 'Select element', exact: true })
    .waitFor({ state: 'visible' })
  if (smoke) {
    result.smoke = { ok: true, error: null, screenshots: [] }
    await capture(result.smoke, 'smoke')
  } else {
    // Carlos (12-10): una web que no está en 15 min es un problema; el ensayo falla rápido, no espera 1 h.
    await phase('A', 15 * 60_000, async (entry, deadline, remaining) => {
      try {
        await send(
          entry,
          remaining,
          'Crea desde cero una landing para "Café Alto", cafetería de especialidad: hero con título, menú con 6 cafés y precios, y contacto. Vite + React. Déjala corriendo para verla en el Browser.',
        )
        await until(
          async () => {
            entry.proposedTaskInsteadOfEdit ||= (await page.locator('[data-task-id]').count()) > 0
            return previewText('Café Alto')
          },
          deadline,
          'Preview Café Alto',
        )
        entry.previewMs = Date.now() - entry.enterAt
        entry.withinTarget = entry.previewMs < 15 * 60_000
      } finally {
        entry.proposedTaskInsteadOfEdit ||= (await page.locator('[data-task-id]').count()) > 0
        entry.browserUrl = await page
          .locator('iframe[title="Preview"]')
          .getAttribute('src', { timeout: 1000 })
          .catch(() => null)
        entry.gitExists = existsSync(path.join(root, '.git'))
      }
    })
    if (result.phases.A.ok) {
      await phase('B', 3 * 60_000, async (entry, deadline, remaining) => {
        await page
          .getByRole('button', { name: 'Select element', exact: true })
          .click({ timeout: remaining() })
        await page
          .frameLocator('iframe[title="Preview"]')
          .locator('h1')
          .first()
          .click({ timeout: remaining() })
        await page
          .getByLabel('Feedback 1')
          .fill('Cambia este título exactamente a: Café Alto, tostado en casa', {
            timeout: remaining(),
          })
        await page
          .getByRole('button', { name: 'Add to chat', exact: true })
          .click({ timeout: remaining() })
        await capture(entry, 'B-composer')
        await send(entry, remaining)
        await until(
          () => previewText('Café Alto, tostado en casa', true),
          deadline,
          'Preview título cambiado',
        )
        entry.changeMs = Date.now() - entry.enterAt
        entry.withinTarget = entry.changeMs < 2 * 60_000
      })
    } else {
      result.phases.B = { ms: 0, ok: false, error: 'Requiere A ok', skipped: true, screenshots: [] }
    }
    if (result.phases.A.ok)
      await phase('C', 10 * 60_000, async (entry, deadline, remaining) => {
        const before = await api('/api/tasks')
        const previous = new Set((before.tasks ?? []).map((task) => task.id))
        await send(
          entry,
          remaining,
          'Crea una tarea para agregar una sección de testimonios con 3 testimonios.',
        )
        const card = await until(
          async () => {
            for (const item of await page.locator('[data-task-id]').all()) {
              if (!previous.has(await item.getAttribute('data-task-id'))) return item
            }
            return false
          },
          deadline,
          'tarjeta de tarea',
        )
        entry.taskId = await card.getAttribute('data-task-id')
        const initialize = page.getByRole('button', { name: 'Initialize git', exact: true })
        entry.gitBeforeTask = existsSync(path.join(root, '.git'))
        entry.uso59Failed = !entry.gitBeforeTask && (await initialize.isVisible())
        if (entry.uso59Failed) {
          await capture(entry, 'C-initialize-git')
          await initialize.click({ timeout: remaining() })
          await initialize.waitFor({ state: 'hidden', timeout: remaining() })
        }
        const control = await until(
          async () => {
            for (const name of ['Approve & Run', 'Commit & Run', 'Run']) {
              const button = card.getByRole('button', { name, exact: true })
              if (await button.isVisible()) return button
            }
            // La tarea puede arrancar sola al crearse: entonces no hay control que pulsar.
            const response = await api('/api/tasks')
            const row = response.tasks?.find((task) => task.id === entry.taskId)
            return row && !['pending', 'proposed'].includes(row.status) ? 'auto' : false
          },
          deadline,
          'control de lanzamiento',
        )
        entry.launchControl = control === 'auto' ? 'auto' : await control.innerText()
        if (control !== 'auto') await control.click({ timeout: remaining() })
        const task = await until(
          async () => {
            const response = await api('/api/tasks')
            if (response.error) throw new Error(response.error)
            const task = response.tasks?.find((row) => row.id === entry.taskId)
            if (!task) return false
            entry.status = task.status
            entry.retryCount = task.retryCount
            entry.qaVerdict = task.qaVerdict
            entry.launch = task.launch
            return ['done', 'failed_permanent', 'paused'].includes(task.status) &&
              task.launch?.settled
              ? task
              : false
          },
          deadline,
          'tarea terminal',
        )
        if (task.status !== 'done' || task.qaVerdict !== 'pass') {
          throw new Error(`Tarea ${task.status}; QA ${task.qaVerdict ?? 'missing'}`)
        }
        if (entry.uso59Failed) throw new Error('USO.59: fue necesario Initialize git')
      })
  }
} catch (error) {
  result.error = String(error)
  if (page) await capture({ screenshots: [] }, 'error')
} finally {
  await browser?.close().catch((error) => {
    result.cleanupError = String(error)
  })
  if (dash?.pid) {
    try {
      process.kill(-dash.pid, 'SIGTERM')
    } catch (error) {
      if (error.code !== 'ESRCH') result.cleanupError = String(error)
    }
    await sleep(2000)
    try {
      process.kill(-dash.pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') result.cleanupError = String(error)
    }
  }
  if (log !== undefined) closeSync(log)
  result.totalMs = Date.now() - started
  writeFileSync(path.join(out, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result))
  console.log('tmp', tmp)
  process.exitCode =
    result.error || result.cleanupError || Object.values(result.phases).some((entry) => !entry.ok)
      ? 1
      : 0
}
