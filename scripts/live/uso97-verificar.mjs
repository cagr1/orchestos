// Gate en vivo USO.97. Uso: AGENT=codex|claude [MODEL=...] node scripts/live/uso97-verificar.mjs  (gasta turnos reales)
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const repo = process.env.REPO ?? process.cwd()
const agent = process.env.AGENT ?? 'codex'
const model = process.env.MODEL ?? (agent === 'codex' ? 'gpt-6-luna' : 'claude-sonnet-5-5')
const tmp = mkdtempSync(path.join(tmpdir(), 'pr97-live-'))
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
  const files = {
    'package.json': JSON.stringify({ scripts: { dev: 'bun server.ts', test: 'bun test' } }),
    'bun.lock': '',
    'sum.ts': 'export const sum = (a: number, b: number) => a - b\n',
    'sum.test.ts':
      "import { expect, test } from 'bun:test'\nimport { sum } from './sum.ts'\ntest('sum', () => expect(sum(2, 3)).toBe(5))\n",
    'server.ts':
      "const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(String(process.pid)) })\nconsole.log('http://localhost:' + s.port + '/')\n",
    'orchestos.config.yaml': [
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
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(root, name), content)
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
    title: 'USO.97',
  })
  const sessionId = created.data?.id ?? created.id ?? created.session?.id
  assert(sessionId, 'no session id')

  const started = await call('/api/dev-processes', { command: 'bun run dev', origin: 'agent' })
  const url = started.text.match(/http:\/\/localhost:\d+\//)?.[0]
  assert(url, `preview did not start: ${started.text}`)
  const preview = async () => ({ url, pid: await (await fetch(url)).text(), dashboard: dash.pid })
  const before = await preview()
  evidence.before = before

  const turn = async (name, message, expected) => {
    const out = await call('/api/chat', {
      sessionId,
      agent,
      model,
      approvalMode: 'auto-edit',
      history: [],
      message,
    })
    const timeline = await call(`/api/chat/sessions/${sessionId}/timeline`)
    evidence.steps[name] = {
      status: out.status,
      reply: out.text.slice(0, 2000),
      toolInTimeline: timeline.text.includes('verify_project'),
    }
    assert(out.status === 200, `${name}: ${out.status} ${out.text}`)
    assert(out.text.includes(expected), `${name}: reply lacks "${expected}"`)
    assert(JSON.stringify(await preview()) === JSON.stringify(before), `${name}: preview changed`)
  }
  await turn(
    'fail',
    'Call the verify_project tool with check "test". Do not edit anything. Reply with the first line of its result verbatim.',
    'exited with code 1',
  )
  await turn(
    'fix',
    'Fix sum.ts, then call verify_project with check "test" again. Reply with the first line of its result verbatim.',
    'exited with code 0',
  )
  assert(readFileSync(path.join(root, 'sum.ts'), 'utf8').includes('a + b'), 'sum.ts not fixed')

  const body = { check: 'test', sessionId }
  const negatives = {
    noTurn: [await call('/api/verification', body), 403],
    otherProject: [await call('/api/verification', body, 'not-this-project'), null],
    command: [await call('/api/verification', { ...body, command: 'echo pwned' }), 400],
  }
  for (const [name, [out, status]] of Object.entries(negatives)) {
    evidence.steps[name] = out
    assert(status ? out.status === status : out.status >= 400, `${name}: ${out.status}`)
  }
  evidence.after = await preview()
  evidence.ok = true
} catch (error) {
  evidence.ok = false
  evidence.error = String(error)
  process.exitCode = 1
} finally {
  if (project && dash?.exitCode === null) {
    const list = await json('/api/dev-processes').catch(() => [])
    for (const entry of list.processes ?? list)
      await call(`/api/dev-processes/${entry.id}/stop`, {}).catch(() => {})
  }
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
