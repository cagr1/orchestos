// En vivo, NORTE.2.16: un Update real (pull, build, reinicio) devuelve los servidores de los proyectos; el agente no abre el
// sitio de otro proyecto por un puerto guardado; las notas entre herramientas van en el idioma del usuario. Usa `gate:evidence`.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { freePort, waitHealthy } from '../norte/run.mjs'

const source = process.cwd()
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'norte216-live-')))
const app = path.join(temp, 'orchestos')
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0', ORCHESTOS_DASHBOARD_TOKEN: token }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(9 * 60_000)
const evidence = { ok: false }
let browser
let port
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=gate', '-c', 'user.email=gate@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
const listener = (at) => {
  try {
    return execFileSync('lsof', ['-nP', '-t', `-iTCP:${at}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
      .trim()
      .split('\n')[0]
  } catch {
    return null
  }
}

function site(name) {
  const root = path.join(temp, name)
  mkdirSync(root)
  const page = `<!doctype html><title>SITIO ${name}</title><h1>SITIO ${name}</h1>`
  const files = {
    'index.html': page,
    'build.mjs':
      "import { cpSync, mkdirSync } from 'node:fs'\nmkdirSync('dist', { recursive: true })\ncpSync('index.html', 'dist/index.html')\n",
    'server.mjs':
      "import { readFileSync } from 'node:fs'\nimport { createServer } from 'node:http'\nconst port = Number(process.env.PORT)\ncreateServer((_, res) => res.setHeader('content-type', 'text/html').end(readFileSync('index.html'))).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port + '/'))\n",
    'package.json': JSON.stringify({
      name: name.toLowerCase(),
      type: 'module',
      scripts: { dev: 'node server.mjs', build: 'node build.mjs' },
    }),
    '.gitignore': 'node_modules\ndist\n',
    'orchestos.config.yaml': `config_version: 1\nroles:\n${['orchestrator', 'executor', 'reviewer', 'auxiliary'].map((role) => `  ${role}:\n    agent: claude\n    model: claude-sonnet-5-6\n`).join('')}models: {}\n`,
  }
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text)
  mkdirSync(path.join(root, 'node_modules'))
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture')
  return root
}

try {
  // Copia de este árbol, con lo no commiteado, un commit por detrás de su `origin`.
  git(source, 'clone', '-q', '--shared', '--no-checkout', source, app)
  git(app, 'checkout', '-q', '-B', 'master', git(source, 'rev-parse', 'HEAD'))
  const changed = git(source, 'ls-files', '-z', '-m', '-o', '--exclude-standard').split('\0')
  for (const file of changed.filter(Boolean))
    if (existsSync(path.join(source, file)))
      cpSync(path.join(source, file), path.join(app, file), { recursive: true })
  git(app, 'add', '-A')
  git(app, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'bajo prueba')
  const before = git(app, 'rev-parse', 'HEAD')
  git(app, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'version nueva')
  const bare = path.join(temp, 'origin.git')
  git(temp, 'clone', '-q', '--bare', app, bare)
  git(app, 'reset', '-q', '--hard', before)
  git(app, 'remote', 'set-url', 'origin', bare)
  git(app, 'fetch', '-q', 'origin')
  symlinkSync(path.join(source, 'node_modules'), path.join(app, 'node_modules'))
  execFileSync('bun', ['run', 'build:app'], { cwd: app, env, stdio: 'pipe' })

  const roots = { A: site('A'), B: site('B') }
  execFileSync(
    'bun',
    [
      '-e',
      'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); for (const root of process.argv.slice(1)) await ensureProject(root)',
      roots.A,
      roots.B,
    ],
    { cwd: app, env, stdio: 'pipe' },
  )
  port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const log = openSync(path.join(temp, 'dashboard.log'), 'a')
  const child = spawn('bun', ['src/cli.ts', 'dashboard', '--no-open', '--port', String(port)], {
    cwd: app,
    env,
    detached: true,
    stdio: ['ignore', log, log],
  })
  const headers = { 'x-orchestos-token': token, Origin: base, 'content-type': 'application/json' }
  await waitHealthy(`${base}/api/health`, child, headers, signal)
  const api = async (route, project, method = 'GET', body) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...headers, ...(project ? { 'x-orchestos-project-id': project } : {}) },
      body: body && JSON.stringify(body),
      signal,
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${route}: ${response.status} ${text}`)
    return response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text
  }
  const projects = await api('/api/projects')
  const id = (root) => projects.find((item) => item.path === root).id
  const [a, b] = [id(roots.A), id(roots.B)]
  const live = async (project) =>
    (await api('/api/dev-processes', project)).filter((entry) => entry.code === null && entry.url)
  const up = async (project) => {
    for (;;) {
      signal.throwIfAborted()
      const [entry] = await live(project).catch(() => [])
      if (entry) return entry
      await Bun.sleep(200)
    }
  }
  for (const project of [a, b])
    await api('/api/dev-processes', project, 'POST', { command: 'npm run dev' })
  const first = { A: await up(a), B: await up(b) }

  browser = await chromium.launch()
  const heading = (page) => page.frameLocator('iframe[title="Preview"]').getByRole('heading')
  const openBrowserTab = async (page) => {
    await page.getByText('Dev', { exact: true }).first().click()
    await page.getByText('A', { exact: true }).first().click()
    const tab = page.getByRole('tab', { name: 'Browser', exact: true })
    if (await tab.count()) await tab.first().click()
    else await page.getByRole('button', { name: 'Browser', exact: true }).first().click()
  }
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await page.goto(`${base}/?token=${token}`)
    // La pregunta de bienvenida sale una sola vez.
    await page
      .getByRole('button', { name: 'I write code', exact: true })
      .click({ timeout: 5_000 })
      .catch(() => {})
    await openBrowserTab(page)
    await page.waitForTimeout(3_000)
    if (!(await heading(page).isVisible()))
      await page.getByText('dev', { exact: true }).last().click()
    await heading(page).waitFor({ timeout: 30_000 })
    return page
  }
  const page = await open()
  // Otra ventana: no pulsa Update, así que nadie la recarga.
  const other = await open()

  // 1. Update real, con su botón.
  const startedAt = (await api('/api/dashboard/build')).startedAt
  await page.getByRole('button', { name: 'Update', exact: true }).first().click()
  for (;;) {
    signal.throwIfAborted()
    const info = await api('/api/dashboard/build').catch(() => null)
    if (info && info.startedAt !== startedAt) break
    await Bun.sleep(200)
  }
  const back = Date.now()
  const second = { A: await up(a), B: await up(b) }
  evidence.update = {
    headMoved: git(app, 'rev-parse', 'HEAD') !== before,
    secondsToServers: (Date.now() - back) / 1000,
    ports: { before: [first.A.port, first.B.port], after: [second.A.port, second.B.port] },
    newProcesses: first.A.pid !== second.A.pid && first.B.pid !== second.B.pid,
    onePerProject: (await live(a)).length === 1 && (await live(b)).length === 1,
  }
  await page.waitForTimeout(8_000)
  await openBrowserTab(page)
  const read = (at) =>
    heading(at)
      .textContent({ timeout: 15_000 })
      .catch(() => null)
  evidence.update.browserTab = await read(page)
  evidence.update.otherWindow = await read(other)
  await other.screenshot({ path: '/tmp/norte216-otra.png' })
  await page.screenshot({ path: '/tmp/norte216-update.png' })

  // 2 y 3. A queda sin servidor y con el puerto de B guardado; pedido en español con varios pasos.
  await api(`/api/dev-processes/${second.A.id}/stop`, a, 'POST')
  writeFileSync(path.join(home, '.orchestos/previews', a, 'url'), `${second.B.url}\n`)
  const session = await api('/api/chat/sessions', a, 'POST', {
    projectId: a,
    agent: 'claude',
    mode: 'code',
  })
  const reply = await api('/api/chat', a, 'POST', {
    sessionId: session.id,
    message:
      'abre la pagina de este proyecto con tu herramienta de preview y dime que titulo ves. despues lee server.mjs y build.mjs y explicame en una frase que hace cada uno. antes de cada paso escribe una nota corta de lo que vas a hacer',
    requestKey: randomUUID(),
    effort: 'medium',
    approvalMode: 'auto-edit',
    fileIds: [],
  })
  const timeline = await api(`/api/chat/sessions/${session.id}/timeline`, a)
  const steps = timeline.turns.flatMap((turn) => turn.steps)
  const opened = steps.filter((step) => /preview_navigate/.test(step.tool ?? ''))
  evidence.ownSite = {
    savedPortBelongsTo: 'B',
    opened: opened.map((step) => String(step.output ?? '').slice(0, 300)),
  }
  const texts = timeline.messages.filter((m) => m.role === 'assistant').map((m) => m.content)
  evidence.language = { reply: reply.text, messages: texts }
  const prose = [reply.text, ...texts].join('\n').replace(/`[^`]*`/g, '')
  evidence.language.english =
    prose.match(/\b(the|and|with|now|this|let me|reading|opening)\b/gi) ?? []

  // Cierre normal: los servidores no deben volver.
  process.kill(Number(listener(port)), 'SIGTERM')
  for (let i = 0; i < 100 && listener(port); i++) await Bun.sleep(100)
  evidence.normalClose = {
    serverStopped: !listener(second.B.port),
    nothingSaved: !existsSync(path.join(home, '.orchestos/dev-servers-restart.json')),
  }
  const { update, ownSite, language, normalClose } = evidence
  evidence.ok =
    update.headMoved &&
    update.newProcesses &&
    update.onePerProject &&
    String(update.ports.before) === String(update.ports.after) &&
    update.browserTab === 'SITIO A' &&
    update.otherWindow === 'SITIO A' &&
    ownSite.opened.length > 0 &&
    ownSite.opened.some((text) => text.includes('SITIO A')) &&
    !ownSite.opened.some((text) => text.includes('SITIO B')) &&
    language.english.length === 0 &&
    normalClose.serverStopped &&
    normalClose.nothingSaved
} catch (error) {
  evidence.error = String(error)
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: '/tmp/norte216-fallo.png' })
} finally {
  await browser?.close()
  const owner = port && listener(port)
  if (owner) {
    process.kill(Number(owner), 'SIGTERM')
    await Bun.sleep(3_000)
  }
  if (!evidence.ok)
    for (const file of [
      path.join(temp, 'dashboard.log'),
      path.join(home, '.orchestos/dashboard.log'),
    ])
      if (existsSync(file))
        evidence[path.dirname(file) === temp ? 'log' : 'restartLog'] = readFileSync(
          file,
          'utf8',
        ).slice(-1500)
  rmSync(temp, { recursive: true, force: true })
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = evidence.ok ? 0 : 1
}
