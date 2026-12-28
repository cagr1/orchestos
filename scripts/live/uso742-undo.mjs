// Claude real edita un proyecto git temporal; Undo y Redo por API, comparando bytes.
// Uso: node scripts/live/uso742-undo.mjs <salida.json>
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [out] = process.argv.slice(2)
if (!out) throw new Error('Falta <salida.json>')
const repo = fileURLToPath(new URL('../../', import.meta.url))
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'uso742-')))
const root = path.join(tmp, 'panaderia')
mkdirSync(root)
const write = (name, text) => writeFileSync(path.join(root, name), text)
write('index.html', '<!doctype html><title>Pan</title><h1>Panadería</h1>\n')
write('viejo.txt', 'borrar\n')
write('notas.txt', 'base\n')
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
write('notas.txt', 'cambio mío sin commit\n')
write('index.html', '<!doctype html><title>Pan</title><h1>Panadería sin commit</h1>\n')
const files = () =>
  Object.fromEntries(
    readdirSync(root)
      .filter((name) => /\.(html|txt|css)$/.test(name))
      .map((name) => [
        name,
        createHash('sha256')
          .update(readFileSync(path.join(root, name)))
          .digest('hex'),
      ]),
  )
const same = (a, b) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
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
    signal: AbortSignal.timeout(300_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${route} ${response.status} ${text.slice(0, 400)}`)
  return JSON.parse(text)
}
const result = {}
try {
  for (let i = 0; i < 100; i++) {
    if (await call('/api/projects').catch(() => null)) break
    await new Promise((r) => setTimeout(r, 300))
  }
  const project = (await call('/api/projects')).find((p) => p.path === root)
  headers['x-orchestos-project-id'] = project.id
  const session = await call('/api/chat/sessions', { projectId: project.id, agent: 'claude' })
  const say = (message) =>
    call('/api/chat', {
      sessionId: session.id,
      message,
      agent: 'claude',
      model: 'claude-opus-5-6',
      effort: 'medium',
      approvalMode: 'full',
    })
  const before = files()
  await say(
    'Cambia el h1 de index.html a "Pan de hoy", crea styles.css con el fondo crema y borra viejo.txt. Nada más, sin abrir el navegador.',
  )
  const after = files()
  const list = await call(`/api/chat/sessions/${session.id}/messages`)
  const messages = Array.isArray(list) ? list : list.messages
  const reply = messages.findLast((m) => m.role === 'assistant')
  result.changes = reply.changes
  const route = `/api/chat/sessions/${session.id}`
  const run = async (action) => {
    const preview = await call(`${route}/changes?turn=${reply.turnId}&action=${action}`)
    await call(`${route}/${action}`, { turnId: reply.turnId, fingerprint: preview.fingerprint })
    return preview.files
  }
  result.agentChangedFiles = !same(before, after)
  result.undoFiles = await run('undo')
  result.undoIsByteExact = same(files(), before)
  result.redoFiles = await run('redo')
  result.redoIsByteExact = same(files(), after)
  await run('undo')
  const answer = await say(
    'Sin abrir ni listar archivos: ¿qué hice yo con tus cambios? Responde en una frase.',
  )
  result.agentKnows = answer.text ?? answer.reply
  result.stillUndone = same(files(), before)
  result.commits = git('rev-list', '--count', 'HEAD').toString().trim()
} finally {
  dash.kill()
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
}
console.log(JSON.stringify(result, null, 2))
