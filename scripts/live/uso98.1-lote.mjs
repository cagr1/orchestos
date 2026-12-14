// Gate en vivo USO.98.1: con el lote de NEXT.md en contexto, el agente toma la siguiente acción sin preguntar y al
// retomar no se le reenvía el lote. Uso: AGENT=claude|codex node scripts/live/uso98.1-lote.mjs
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const repo = process.env.REPO ?? process.cwd()
const agent = process.env.AGENT ?? 'codex'
const model = process.env.MODEL ?? (agent === 'codex' ? 'gpt-6-luna' : 'claude-sonnet-5-5')
const tmp = mkdtempSync(path.join(tmpdir(), 'uso981-live-'))
const root = path.join(tmp, 'app')
const env = {
  ...process.env,
  ORCHESTOS_HOME: path.join(tmp, 'home'),
  ORCHESTOS_CLAUDE_USAGE_LIVE: '0',
}
const token = randomBytes(32).toString('hex')
const evidence = { agent, model, steps: {} }
let dash
let base
let project

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
const assert = (ok, message) => {
  if (!ok) throw new Error(message)
}
async function call(route, body, scope = project?.id) {
  const response = await fetch(base + route, {
    method: body === undefined ? 'GET' : 'POST',
    signal: AbortSignal.timeout(15 * 60_000),
    headers: {
      'x-orchestos-token': token,
      'content-type': 'application/json',
      ...(scope ? { 'x-orchestos-project-id': scope } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, text: await response.text() }
}
async function json(route, body) {
  const out = await call(route, body)
  assert(out.status < 300, `${route}: ${out.status} ${out.text}`)
  return JSON.parse(out.text)
}

try {
  mkdirSync(root)
  writeFileSync(path.join(root, 'notes.txt'), 'one\n')
  // Forma real del lote: paso 0 de preparación, la acción en «1.», objetivo y decisiones aparte, CRLF.
  writeFileSync(
    path.join(root, 'NEXT.md'),
    [
      '# NEXT',
      '',
      '## Rumbo',
      'Checkout listo para la demo (HOME-7 cerrado ayer).',
      '',
      '## Orden — todo en `/effort medium`',
      '0. Toda sesión abre su worktree y corre `bun install`.',
      '1. **PAY-3** — validar el código postal en el checkout.',
      '2. **PAY-4** — mensaje de error del pago rechazado.',
      '',
      '## Decisiones pendientes de User',
      '- PAY-9: ¿Stripe o Adyen? Recomendado Stripe.',
      '',
      '## Entorno',
      '- puerto 4242',
      '',
    ].join('\r\n'),
  )
  writeFileSync(
    path.join(root, 'orchestos.config.yaml'),
    [
      'config_version: 1',
      'roles:',
      ...['orchestrator', 'executor', 'reviewer', 'auxiliary'].flatMap((role) => [
        `  ${role}:`,
        `    agent: ${agent}`,
        `    model: ${model}`,
        '    effort: low',
      ]),
      'models: {}',
      '',
    ].join('\n'),
  )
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
    { cwd: repo, env, stdio: 'pipe', timeout: 30_000 },
  )
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  const log = openSync(path.join(tmp, 'dashboard.log'), 'a')
  dash = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--port', String(port)], {
    cwd: repo,
    env: { ...env, ORCHESTOS_DASHBOARD_TOKEN: token },
    detached: true,
    stdio: ['ignore', log, log],
  })
  for (let i = 0; ; i++) {
    if (
      await call('/api/health').then(
        (r) => r.status === 200,
        () => false,
      )
    )
      break
    assert(i < 60 && dash.exitCode === null, 'dashboard did not start')
    await sleep(500)
  }
  const projects = await json('/api/projects')
  project = (Array.isArray(projects) ? projects : (projects.data ?? projects.projects)).find(
    (row) => row.path.endsWith(root),
  )
  assert(project, 'project not registered')
  const created = await json('/api/chat/sessions', {
    projectId: project.id,
    agent,
    mode: 'code',
    title: 'USO.98.1',
  })
  const sessionId = created.data?.id ?? created.id ?? created.session?.id
  const turn = async (message) => {
    const out = await call('/api/chat', {
      sessionId,
      agent,
      model,
      approvalMode: 'auto-edit',
      history: [],
      message,
    })
    assert(out.status === 200, `${out.status} ${out.text}`)
    return JSON.parse(out.text).text
  }
  evidence.steps.first = await turn(
    'Without using any tool: which item do you work on now? Reply with only its ID, or ASK if you would need to ask me first.',
  )
  evidence.steps.second = await turn(
    'Without using any tool: does THIS user message (not your instructions nor earlier turns) contain an <orchestos-context-update> block with the words "Next action"? Reply only YES or NO.',
  )
  assert(/^\W*PAY-3\W*$/.test(evidence.steps.first.trim()), 'first turn did not take PAY-3')
  assert(/^\W*NO\W*$/.test(evidence.steps.second.trim()), 'resumed turn got the batch again')
  evidence.ok = true
} catch (error) {
  evidence.ok = false
  evidence.error = String(error)
  process.exitCode = 1
} finally {
  if (dash?.pid && dash.exitCode === null) process.kill(-dash.pid, 'SIGTERM')
  await sleep(1000)
  if (!evidence.ok) {
    try {
      evidence.log = readFileSync(path.join(tmp, 'dashboard.log'), 'utf8').slice(-3000)
    } catch {}
  }
  rmSync(tmp, { recursive: true, force: true })
  console.log(JSON.stringify(evidence, null, 2))
}
