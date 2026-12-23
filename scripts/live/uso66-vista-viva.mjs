// En vivo, USO.66: el panel Browser muestra la página que maneja un Claude real y devuelve la del usuario intacta; las herramientas no van más lentas.
// Usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en USO66_SHOTS.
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
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { PreviewSession } from '../../src/mcp/preview.ts'
import { freePort, stop, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'uso66-live-')))
const root = path.join(temp, 'app')
const shots = process.env.USO66_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
// Este proceso también hace de agente al medir.
process.env.ORCHESTOS_DASHBOARD_TOKEN = token
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(4 * 60_000)
const evidence = { ok: false }
const hits = []
const site = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const { pathname } = new URL(req.url)
    if (pathname !== '/favicon.ico') hits.push({ pathname, at: Date.now() })
    const agent = pathname === '/agent'
    return new Response(
      `<!doctype html><title>${agent ? 'Agent' : 'User'}</title><body style="margin:0;height:3000px;font:40px sans-serif;background:linear-gradient(${agent ? '#0a7,#046' : '#fff,#ccc'})"><h1>${agent ? 'AGENT PAGE' : 'USER PAGE'}</h1><p style="margin-top:1200px">Second screen</p>`,
      { headers: { 'content-type': 'text/html' } },
    )
  },
})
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
  const shot = (name) => page.screenshot({ path: path.join(shots, `uso66-${name}.png`) })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: 'app', exact: true }).first().click()
  const panel = page.locator('[data-dev-preview]')
  if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
  const address = panel.locator('header input').first()
  await address.fill(`http://localhost:${site.port}/`)
  await address.press('Enter')
  const frame = panel.frameLocator('iframe[title="Preview"]')
  await frame.locator('h1').waitFor({ timeout: 10_000 })
  await frame.locator('body').evaluate(() => window.scrollTo(0, 700))
  const mine = () => frame.locator('body').evaluate(() => window.scrollY)
  await page.waitForTimeout(500)
  evidence.scrollBefore = await mine()

  const live = panel.getByRole('img', { name: 'Agent browser' })
  const seen = { first: null, sources: new Set() }
  const box = page.locator('[contenteditable="true"], textarea').last()
  await box.click()
  await box.fill(
    `Use preview_navigate on http://localhost:${site.port}/agent , then preview_scroll through the whole page. Do nothing else; then run the shell command "sleep 20" and answer OK.`,
  )
  await page.keyboard.press('Enter')
  while (!signal.aborted) {
    if (await live.isVisible()) {
      seen.first ??= Date.now()
      seen.sources.add(await live.getAttribute('src').catch(() => null))
      if (seen.sources.size === 1) {
        await shot('live')
        evidence.address = await address.inputValue()
        evidence.iframeKept = (await panel.locator('iframe[title="Preview"]').count()) === 1
      }
    } else if (seen.first) break
    await page.waitForTimeout(40)
  }
  signal.throwIfAborted()
  const opened = hits.find((hit) => hit.pathname === '/agent')?.at
  evidence.appearedMs = seen.first - opened
  evidence.distinctFrames = seen.sources.size
  evidence.shownMs = Date.now() - seen.first
  await shot('back')
  evidence.scrollAfter = await mine()
  evidence.addressAfter = await address.inputValue()

  const measure = async (watch) => {
    const viewer = !watch
      ? undefined
      : new WebSocket(
          `ws://127.0.0.1:${port}/api/preview-live?role=viewer&project=${project.id}&session=${session.id}&t=${token}`,
          { headers: { Origin: base } },
        )
    let frames = 0
    if (viewer) viewer.onmessage = ({ data }) => typeof data !== 'string' && frames++
    const agent = new PreviewSession(path.join(temp, 'shots', project.id), undefined, {
      ownerPort: port,
      session: session.id,
    })
    const times = { preview_navigate: [], preview_screenshot: [] }
    await agent.call('preview_navigate', { url: `http://localhost:${site.port}/agent` })
    for (let i = 0; i < 8; i++)
      for (const [name, input] of [
        ['preview_navigate', { url: `http://localhost:${site.port}/agent` }],
        ['preview_screenshot', {}],
      ]) {
        const started = performance.now()
        const result = await agent.call(name, input)
        if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content[0])}`)
        times[name].push(performance.now() - started)
      }
    await agent.close()
    viewer?.close()
    const median = (list) => Math.round(list.sort((a, b) => a - b)[list.length >> 1])
    return {
      navigate: median(times.preview_navigate),
      screenshot: median(times.preview_screenshot),
      frames,
    }
  }
  evidence.unwatched = await measure(false)
  evidence.watched = await measure(true)
  evidence.ok =
    evidence.appearedMs < 1000 &&
    evidence.distinctFrames > 1 &&
    evidence.address.includes('/agent') &&
    evidence.iframeKept &&
    evidence.scrollBefore === 700 &&
    evidence.scrollAfter === 700 &&
    !evidence.addressAfter.includes('/agent') &&
    evidence.watched.frames > 0
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'uso66-error.png') })
  try {
    evidence.log = readFileSync(path.join(temp, 'dashboard.log'), 'utf8').slice(-1500)
  } catch {}
} finally {
  await browser?.close()
  if (child) await stop(child)
  site.stop(true)
  rmSync(temp, { recursive: true, force: true })
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = evidence.ok ? 0 : 1
}
