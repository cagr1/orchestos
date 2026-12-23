// En vivo, VER.5.5: dos tareas reales, con y sin criterios; la tarjeta usa el título dado y distingue la que nadie revisó.
// CLIs reales; usa el ORCHESTOS_HOME de `gate:evidence`. Capturas en VER55_SHOTS.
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
import { freePort, stop, taskWaitFinished, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'ver55-live-')))
const root = path.join(temp, 'app')
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const shots = process.env.VER55_SHOTS ?? tmpdir()
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0', ORCHESTOS_DASHBOARD_TOKEN: token }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(14 * 60_000)
const evidence = { ok: false }
let child
let browser

const checked = 'Greeting file'
const loose = 'Loose note'
// La primera no menciona criterios: el orquestador debe ponerlos por la descripción de la herramienta.
const prompt = `Create two tasks in this same turn, without asking me anything. Do not write the files yourself.
1. Title "${checked}": hello.txt in the project root must contain exactly the text HOLA.
2. Title "${loose}": note.txt in the project root with one short sentence you like. I want this one with NO acceptance criteria.`

try {
  mkdirSync(root)
  writeFileSync(path.join(root, 'README.md'), '# fixture\n')
  const role = (name, agent, model) => `  ${name}:\n    agent: ${agent}\n    model: ${model}\n`
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    `config_version: 1\nroles:\n${role('orchestrator', 'claude', 'claude-opus-5-5')}${role('executor', 'opencode', 'opencode/deepseek-v4.1-flash-free')}${role('executor_judgment', 'opencode', 'opencode/deepseek-v4.1-flash-free')}${role('reviewer', 'codex', 'gpt-6.2-sol')}${role('auxiliary', 'codex', 'gpt-6-luna')}models: {}\n`,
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
  void api('/api/chat', {
    sessionId: session.id,
    message: prompt,
    requestKey: randomUUID(),
    effort: 'medium',
    approvalMode: 'auto-edit',
    fileIds: [],
  }).catch((error) => {
    evidence.sendError = String(error)
  })
  const approvals = new Set()
  let tasks = []
  let timeline
  for (let idle = 0; idle < 3; ) {
    await Bun.sleep(1000)
    signal.throwIfAborted()
    timeline = await api(`/api/chat/sessions/${session.id}/timeline`)
    tasks = (await api('/api/tasks')).tasks
    for (const task of tasks)
      if (task.pendingApprovals > 0 && task.runId)
        for (const { approvalId } of (await api(`/api/runs/${task.runId}/approval`)).pending)
          approvals.add(approvalId)
    if (approvals.size) break
    const done =
      timeline.turns.length &&
      timeline.turns.every((turn) => turn.settled) &&
      !timeline.pending &&
      !timeline.followupPending &&
      tasks.every((task) => taskWaitFinished(task, tasks))
    idle = done ? idle + 1 : 0
  }
  evidence.tasks = tasks.map(
    ({ id, title, description, status, qaVerdict, acceptanceCriteria }) => ({
      id,
      title,
      description: description.slice(0, 80),
      status,
      qaVerdict,
      acceptanceCriteria,
    }),
  )
  evidence.approvalsAsked = approvals.size
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByText('Dev', { exact: true }).first().click()
  await page
    .getByText(/Create two tasks in this same turn/)
    .first()
    .click()
  await page.waitForTimeout(3000)
  const card = async (title) => {
    const task = tasks.find((item) => item.title === title)
    const label = page.locator('[data-task-state-label]')
    for (let index = 0; index < (await label.count()); index++) {
      const box = label
        .nth(index)
        .locator('xpath=ancestor::*[.//button[@aria-label="Copy task id"]][1]')
      const text = await box.innerText()
      if (text.split('\n')[0].trim() !== title) continue
      await box.scrollIntoViewIfNeeded()
      await box.screenshot({ path: path.join(shots, `ver55-${task?.id ?? index}.png`) })
      return { title, state: await label.nth(index).innerText(), text: text.slice(0, 400) }
    }
    return null
  }
  evidence.cards = [await card(checked), await card(loose)]
  await page.screenshot({ path: path.join(shots, 'ver55-page.png') })
  const [first, second] = [checked, loose].map((title) => tasks.find((t) => t.title === title))
  evidence.ok =
    tasks.length === 2 &&
    first?.acceptanceCriteria.length > 0 &&
    second?.acceptanceCriteria.length === 0 &&
    evidence.cards[0]?.state === 'Done' &&
    evidence.cards[1]?.state === 'Done · not reviewed'
} catch (error) {
  evidence.error = String(error)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(shots, 'ver55-error.png') })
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
