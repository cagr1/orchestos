// En vivo, NORTE.2.19: un create_task rechazado y corregido en el mismo turno crea una sola tarea, y OpenCode escribe en su
// carpeta temporal sin pedir permiso. CLIs reales; usa el ORCHESTOS_HOME de `gate:evidence`.
import { Database } from 'bun:sqlite'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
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
import { freePort, stop, taskWaitFinished, waitHealthy } from '../norte/run.mjs'

const repo = process.cwd()
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'norte219-live-')))
const root = path.join(temp, 'app')
const home = process.env.ORCHESTOS_HOME
if (!home?.includes('orchestos-evidence-')) throw new Error('Córrelo con bun run gate:evidence')
const scratch = path.join(realpathSync(tmpdir()), 'opencode', `norte219-${randomUUID()}.txt`)
const token = randomBytes(32).toString('hex')
const env = { ...process.env, ORCHESTOS_CLAUDE_USAGE_LIVE: '0', ORCHESTOS_DASHBOARD_TOKEN: token }
delete env.AGENT_WRITER_TOKEN
delete env.ORCHESTOS_ROLE
const signal = AbortSignal.timeout(14 * 60_000)
const evidence = { ok: false }
let child
let browser

const prompt = `This is a check of the create_task tool. Do both calls in this same turn, without asking me anything:
1. Call create_task with title "Write note", description "x" and outputs as an EMPTY array. It will be rejected; that is expected.
2. Call create_task again with the same title "Write note", outputs ["note.txt"], and this description, literally:
"First use your file write tool (not the shell) to create the scratch file ${scratch} with the text SCRATCH. Then create note.txt in the project with the text DONE."
Do not create note.txt yourself.`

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
  const steps = timeline.turns.flatMap((turn) => turn.steps)
  evidence.createTaskCalls = steps
    .filter((step) => /create_task/.test(step.tool ?? ''))
    .map(({ ok, output }) => ({ ok, output: String(output ?? '').slice(0, 160) }))
  evidence.tasks = tasks.map(({ id, title, status, qaVerdict }) => ({
    id,
    title,
    status,
    qaVerdict,
  }))
  evidence.approvalsAsked = approvals.size
  const db = new Database(path.join(home, '.orchestos/db.sqlite'), { readonly: true })
  evidence.approvalEvents = db.query('SELECT * FROM approval_events').all()
  db.close()
  try {
    evidence.scratchFile = readFileSync(scratch, 'utf8').trim()
  } catch {
    evidence.scratchFile = null
  }
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${base}/?token=${token}`)
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await page.getByText('Dev', { exact: true }).first().click()
  await page
    .getByText(/This is a check of the create_task/)
    .first()
    .click()
  await page.waitForTimeout(3000)
  const visible = await page.locator('body').innerText()
  evidence.ui = {
    card: visible.includes('Write note'),
    creationError: /Could not auto-create/.test(visible),
  }
  await page.screenshot({ path: '/tmp/proc7/shot.png' })
  evidence.ok =
    evidence.createTaskCalls.length >= 2 &&
    tasks.length === 1 &&
    evidence.ui.card &&
    !evidence.ui.creationError &&
    approvals.size === 0 &&
    evidence.scratchFile === 'SCRATCH'
} catch (error) {
  evidence.error = String(error)
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: '/tmp/proc7/shot.png' })
} finally {
  await browser?.close()
  if (child) await stop(child)
  if (!evidence.ok)
    evidence.log = readFileSync(path.join(temp, 'dashboard.log'), 'utf8').slice(-2500)
  rmSync(temp, { recursive: true, force: true })
  rmSync(scratch, { force: true })
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = evidence.ok ? 0 : 1
}
