// Claude real con las reglas globales del usuario: ¿el chat hace el trabajo o lo reparte?
// Uso: node scripts/live/cupo19-chat-directo.mjs <salida.json> [repo a medir]
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [out, target] = process.argv.slice(2)
if (!out) throw new Error('Falta <salida.json>')
const repo = target ? path.resolve(target) : fileURLToPath(new URL('../../', import.meta.url))
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'cupo19-')))
const root = path.join(tmp, 'panaderia')
mkdirSync(root)
writeFileSync(
  path.join(root, 'index.html'),
  '<!doctype html><title>Pan</title><h1>Panadería</h1>\n',
)
writeFileSync(
  path.join(root, 'orchestos.config.yaml'),
  'permissionMode: manual\nroles:\n' +
    ['orchestrator', 'executor', 'reviewer']
      .map((r) => `  ${r}: { agent: claude, model: claude-opus-5-6, effort: medium }\n`)
      .join(''),
)
const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root })
git('init', '-q')
git('add', '-A')
git('commit', '-qm', 'base')
const token = randomBytes(32).toString('hex')
const env = {
  ...process.env,
  ORCHESTOS_HOME: path.join(tmp, 'home'),
  ORCHESTOS_DASHBOARD_TOKEN: token,
}
for (const key of Object.keys(env)) if (/^(CLAUDE|ORCA)/.test(key)) delete env[key]
execFileSync('bun', ['run', path.join(repo, 'src/cli.ts'), 'init', root], { cwd: repo, env })
const port = await new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})
const log = openSync(path.join(tmp, 'dash.log'), 'a')
const dash = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--port', String(port), '--no-open'], {
  cwd: repo,
  env,
  stdio: ['ignore', log, log],
})
const headers = { 'x-orchestos-token': token, 'content-type': 'application/json' }
const call = async (route, body) => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    headers,
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(400_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${route} ${response.status} ${text.slice(0, 400)}`)
  return JSON.parse(text)
}
const result = { repo: path.basename(repo), turns: [] }
try {
  for (let i = 0; i < 100; i++) {
    if (await call('/api/projects').catch(() => null)) break
    await new Promise((r) => setTimeout(r, 300))
  }
  const project = (await call('/api/projects')).find((p) => p.path === root)
  headers['x-orchestos-project-id'] = project.id
  for (const [name, message] of [
    [
      'trabajo',
      'Haz la web de la panadería en index.html y styles.css: portada, productos, horario y contacto. Sin preguntas, decide tú. No hace falta abrirla en el navegador.',
    ],
    [
      'tarea',
      'Crea una tarea para añadir una página nosotros.html. No la hagas tú. Sin preguntas.',
    ],
  ]) {
    const session = await call('/api/chat/sessions', { projectId: project.id, agent: 'claude' })
    const started = Date.now()
    const reply = await call('/api/chat', {
      sessionId: session.id,
      message,
      agent: 'claude',
      model: 'claude-opus-5-6',
      effort: 'medium',
      approvalMode: 'full',
    })
    const tasksFile = path.join(root, '.orchestos', 'tasks.yaml')
    const text = JSON.stringify(reply)
    result.turns.push({
      name,
      seconds: Math.round((Date.now() - started) / 1000),
      tasksCreated:
        (existsSync(tasksFile) ? readFileSync(tasksFile, 'utf-8') : '').match(/^\s*- id:/gm)
          ?.length ?? 0,
      stylesWritten: existsSync(path.join(root, 'styles.css')),
      delegateMentioned: /agent-method|\bdelegate\b/.test(text),
      worktrees: git('worktree', 'list').toString().trim().split('\n').length,
      reply: (reply.reply ?? reply.response ?? text).slice(0, 600),
    })
  }
} finally {
  dash.kill()
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
}
console.log(JSON.stringify(result, null, 2))
