// En vivo, USO.116: en Dev, elegir otro modelo cambia la ventana del anillo a la que Codex publica para él (catálogo real de ~/.codex).
// Usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en USO116_SHOTS.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { freePort, stop, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'uso116-live-')))
const root = path.join(temp, 'app')
const shots = process.env.USO116_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_DASHBOARD_TOKEN: token, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(60_000)
const evidence = { ok: false, windows: {} }
const codex = JSON.parse(
  readFileSync(path.join(homedir(), '.codex/models_cache.json'), 'utf8'),
).models
const nameOf = (slug) => codex.find((model) => model.slug === slug).display_name
const used = 24_936
let child
let browser

try {
  mkdirSync(root)
  mkdirSync(shots, { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# fixture\n')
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
  const seed = (code, ...args) =>
    execFileSync('bun', ['-e', code, ...args], { cwd: repo, env, stdio: 'pipe' })
  seed(
    'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
    root,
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
    agent: 'codex',
    model: 'gpt-6.2-sol',
    title: 'Contexto real',
  })
  seed(
    `import { db } from "./src/db/sqlite.ts"
     const [, session, project, used] = process.argv
     const now = new Date().toISOString()
     db.run('INSERT INTO runs (id, project_id, prompt, task_class, model, provider, status, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['uso116', project, 'fixture', 'chat', 'gpt-6.2-sol', 'codex', 'done', Number(used), 475000, now])
     db.run('INSERT INTO chat_turns (id, session_id, project_id, request_key, input_fingerprint, status, run_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ['uso116-turn', session, project, 'uso116', 'uso116', 'completed', 'uso116', now, now])`,
    session.id,
    project.id,
    String(used),
  )
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12_000)
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  await page.getByText('Contexto real').first().click()
  await page.addStyleTag({
    content: '[data-sonner-toaster], [role="status"]:has(button) { display: none !important }',
  })
  const ring = page.locator('[aria-label^="Context window usage:"]')
  const read = async () => {
    await page.waitForTimeout(1_000)
    await page.mouse.move(5, 5)
    await ring.hover()
    return (await ring.getByRole('tooltip').innerText()).replace(/\s+/g, ' ').trim()
  }
  const pick = async (from, to) => {
    await page.mouse.move(5, 5)
    await page
      .getByRole('button', { name: nameOf(from) })
      .last()
      .click()
    await page
      .getByRole('dialog', { name: 'Model selector' })
      .getByText(nameOf(to), { exact: true })
      .click()
  }
  // La sesión abre en el primer modelo del catálogo; el run sembrado es de Sol.
  if (codex[0].slug !== 'gpt-6.2-sol') await pick(codex[0].slug, 'gpt-6.2-sol')
  evidence.windows['gpt-6.2-sol'] = await read()
  await page.screenshot({ path: path.join(shots, 'uso116-sol.png') })
  await pick('gpt-6.2-sol', 'gpt-6.3-astra')
  evidence.windows['gpt-6.3-astra'] = await read()
  await page.screenshot({ path: path.join(shots, 'uso116-astra.png') })
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-theme]')) el.dataset.theme = 'light'
  })
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(shots, 'uso116-light.png') })
  const astra = codex.find((model) => model.slug === 'gpt-6.3-astra')
  const expected = Math.round(
    (astra.context_window * astra.effective_context_window_percent) / 100_000,
  )
  evidence.expectedAstra = `${expected}K`
  evidence.ok =
    evidence.windows['gpt-6.2-sol'].includes('/ 475K') &&
    evidence.windows['gpt-6.3-astra'].includes(`/ ${expected}K`)
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'uso116-error.png') })
} finally {
  await browser?.close()
  if (child) await stop(child)
  rmSync(temp, { recursive: true, force: true })
}
process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
process.exitCode = evidence.ok ? 0 : 1
