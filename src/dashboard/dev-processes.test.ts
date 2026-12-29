import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { db } from '../db/sqlite.ts'
import { mcpOfferKey, orchestosMcpServerCommand, runInTerminalApiTool } from '../mcp/adapters.ts'
import { RUN_IN_TERMINAL_RESPONSE } from '../mcp/run-in-terminal.ts'
import { handleMcpMessage } from '../mcp/server.ts'
import { loadOrCreateDashboardToken } from './auth-token.ts'
import {
  commandPort,
  describeDevStart,
  devCommand,
  devPortProbe,
  devProcessInfo,
  devStartWait,
  getDevProcess,
  listAllDevServers,
  listDevProcesses,
  projectDevCommand,
  projectServerCandidates,
  restartDevProcess,
  STATIC_SERVER_COMMAND,
  startDevProcess,
  stopDevProcess,
  stopDevProcesses,
  subscribeDevProcess,
  withDependencies,
  withPort,
} from './dev-processes.ts'
import { startServer } from './server.ts'

const roots: string[] = []
const realProbe = devPortProbe.inUse
let busyPorts = new Set<number>()
beforeEach(() => {
  devStartWait.ms = 0
  busyPorts = new Set()
  devPortProbe.inUse = async (port) => busyPorts.has(port)
})
afterEach(() => {
  devPortProbe.inUse = realProbe
})
const servers: { stop(force?: boolean): void }[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) server.stop(true)
  await stopDevProcesses()
  db.run("DELETE FROM projects WHERE id = 'uso63-process'")
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'uso63-'))
  roots.push(root)
  db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', [
    'uso63-process',
    root,
    '{}',
    '',
    new Date().toISOString(),
  ])
  return root
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 3000
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for process')
    await Bun.sleep(10)
  }
}
const waitCommand = (seconds: number) => `node -e "setTimeout(() => {}, ${seconds * 1000})" --`

test('project dev command prefers dev, falls back to start and installs missing dependencies', () => {
  const root = fixture()
  expect(projectDevCommand(root)).toBeNull()
  const manifest = (scripts: unknown) =>
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts }))
  manifest({})
  expect(projectDevCommand(root)).toBeNull()
  manifest({ dev: 'vite', start: 'other' })
  expect(projectDevCommand(root)).toBe('npm install && npm run dev')
  mkdirSync(join(root, 'node_modules'))
  expect(projectDevCommand(root)).toBe('npm run dev')
  manifest({ dev: '  ', start: 'vite' })
  expect(projectDevCommand(root)).toBe('npm run start')
  manifest({ dev: 'vite' })
  for (const [lock, pm] of [
    ['yarn.lock', 'yarn'],
    ['pnpm-lock.yaml', 'pnpm'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
  ]) {
    writeFileSync(join(root, lock!), '')
    expect(projectDevCommand(root)).toBe(`${pm} run dev`)
  }
  writeFileSync(join(root, 'package.json'), '{')
  expect(projectDevCommand(root)).toBeNull()
})

test('USO.106: launch configurations come first and repeated commands only appear once', () => {
  const root = fixture()
  mkdirSync(join(root, '.claude'))
  mkdirSync(join(root, 'node_modules'))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { dev: 'vite', start: 'vite', preview: 'vite preview' } }),
  )
  const launchPath = join(root, '.claude', 'launch.json')
  writeFileSync(
    launchPath,
    JSON.stringify({
      configurations: [
        { name: 'Frontend', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], port: 3000 },
        { name: 'Duplicate', runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'] },
        {
          name: 'Docs',
          runtimeExecutable: 'node',
          runtimeArgs: ['serve files.js', '--port', '8080'],
        },
        { name: 'Invalid', runtimeExecutable: 'node', runtimeArgs: [8080] },
      ],
    }),
  )
  expect(projectServerCandidates(root)).toEqual([
    { id: 'launch:0', label: 'Frontend', command: 'npm run dev', source: 'launch' },
    {
      id: 'launch:2',
      label: 'Docs',
      command: "node 'serve files.js' --port 8080",
      source: 'launch',
    },
    { id: 'script:start', label: 'start', command: 'npm run start', source: 'script' },
    { id: 'script:preview', label: 'preview', command: 'npm run preview', source: 'script' },
  ])
  expect(projectDevCommand(root)).toBe('npm run dev')

  writeFileSync(launchPath, '{')
  expect(projectServerCandidates(root).map(({ label }) => label)).toEqual([
    'dev',
    'start',
    'preview',
  ])
})

test('USO.106: serves root and one level of subfolders, skipping hidden and generated directories', () => {
  const root = fixture()
  writeFileSync(join(root, 'index.html'), '')
  for (const name of [
    'replica-propia',
    "owner's site",
    'node_modules',
    '.git',
    '.hidden',
    'dist',
    'build',
    'nested/leaf',
  ]) {
    const directory = join(root, name)
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'index.html'), '')
  }
  mkdirSync(join(root, 'app'))
  writeFileSync(
    join(root, 'app', 'package.json'),
    JSON.stringify({ scripts: { dev: 'vite', start: 'vite' } }),
  )
  const candidates = projectServerCandidates(root)
  expect(candidates.map(({ label }) => label)).toEqual([
    basename(root),
    'app',
    "owner's site",
    'replica-propia',
  ])
  expect(candidates.map(({ command }) => command)).toEqual([
    STATIC_SERVER_COMMAND,
    "cd 'app' && npm install && npm run dev",
    `cd 'owner'\\''s site' && ${STATIC_SERVER_COMMAND}`,
    `cd 'replica-propia' && ${STATIC_SERVER_COMMAND}`,
  ])
  writeFileSync(join(root, 'package.json'), '{}')
  expect(projectServerCandidates(root)).toEqual(candidates.slice(1))
})

test('USO.106: returns at most eight distinct candidates in discovery order', () => {
  const root = fixture()
  for (let i = 0; i < 10; i++) {
    const directory = join(root, `site-${i}`)
    mkdirSync(directory)
    writeFileSync(join(directory, 'index.html'), '')
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { start: 'vite' } }))
  expect(projectServerCandidates(root).map(({ label }) => label)).toEqual([
    'start',
    'site-0',
    'site-1',
    'site-2',
    'site-3',
    'site-4',
    'site-5',
    'site-6',
  ])
})

test('command API requires a project and preview origin survives POST and GET with strict validation', async () => {
  const root = fixture()
  const { server } = startServer(0)
  servers.push(server)
  const base = `http://127.0.0.1:${server.port}/api/dev-processes`
  const headers = {
    'x-orchestos-token': loadOrCreateDashboardToken(),
    'x-orchestos-project-id': 'uso63-process',
  }
  expect(await (await fetch(`${base}/command`, { headers })).json()).toEqual({
    command: null,
    candidates: [],
  })
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  expect(await (await fetch(`${base}/command`, { headers })).json()).toEqual({
    command: 'npm install && npm run dev',
    candidates: [
      { id: 'script:dev', label: 'dev', command: 'npm install && npm run dev', source: 'script' },
    ],
  })
  expect(
    (
      await fetch(`${base}/command?project=none`, {
        headers: { 'x-orchestos-token': headers['x-orchestos-token'] },
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await fetch(base, {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: 'sleep 30', origin: 'preview' }),
      })
    ).status,
  ).toBe(200)
  expect(await (await fetch(base, { headers })).json()).toMatchObject([
    { command: 'sleep 30', origin: 'preview', code: null },
  ])
  expect(
    (
      await fetch(base, {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: 'sleep 30', origin: 'preview', unknown: true }),
      })
    ).status,
  ).toBe(400)
})

test('shell command uses the platform login-command form', () => {
  expect(devCommand('echo hi', 'darwin', ['/bin/zsh', '-l'])).toEqual([
    '/bin/zsh',
    '-lc',
    'echo hi',
  ])
  const script = (command: string, shell = 'C:\\v1.0\\powershell.exe') => {
    const args = devCommand(command, 'win32', [shell, '-NoLogo'])
    expect(args.slice(0, -1)).toEqual([shell, '-NoLogo', '-Command'])
    const [allowNpm, rest] = args.at(-1)!.split(/(?<=-Force \}); /)
    expect(allowNpm).toContain("-eq 'Restricted'")
    return rest
  }
  expect(script('a && b', 'pwsh')).toBe('a && b')
  expect(script('npm install && npm run dev')).toBe('npm install; if ($?) { npm run dev }')
  expect(script('a && b "x && y; z" && c; d')).toBe(
    'a; if ($?) { b "x && y; z"; if ($?) { c } }; d',
  )
  expect(script('a && b # nota && c\nd')).toBe('a; if ($?) { b }; d')
  for (const same of ['echo "a `" && b"', 'echo x # n && m\necho y', "echo foo`;bar '&&'"])
    expect(script(same)).toBe(same)
  expect(devCommand('echo hi', 'win32', ['cmd.exe'])).toEqual([
    'cmd.exe',
    '/d',
    '/s',
    '/c',
    'echo hi',
  ])
})
test('detects the first local URL in ANSI Vite output and clears it on Restart', async () => {
  const root = fixture()
  const { entry } = await startDevProcess('uso63-process', root, {
    command: `printf '\\033[32m  Local: http://localhost:5173/\\033[0m\\nhttps://127.0.0.1:3000/\\n'; sleep 30`,
  })
  await until(() => entry.url !== undefined)
  expect(devProcessInfo(entry)).toMatchObject({ url: 'http://localhost:5173/', port: 5173 })
  expect(await stopDevProcess(entry, async () => true)).toEqual({ portFree: true })
  await until(() => entry.code !== null)
  await restartDevProcess(entry)
  expect(entry.url).toBeUndefined()
  expect(devProcessInfo(entry).port).toBeUndefined()
})
test('ignores output without a local URL', async () => {
  const { entry } = await startDevProcess('uso63-process', fixture(), {
    command: 'printf "Ready on port 5173 https://example.com:3000/\\n"',
  })
  await until(() => entry.code !== null)
  expect(devProcessInfo(entry).url).toBeUndefined()
  expect(await stopDevProcess(entry)).toEqual({ portFree: true })
})
test('Stop polls the injected port probe until free and reports a busy port after 3 seconds', async () => {
  const { entry } = await startDevProcess('uso63-process', fixture(), { command: 'sleep 30' })
  entry.url = 'http://localhost:5173/'
  const ports: number[] = []
  expect(
    await stopDevProcess(entry, async (port) => {
      ports.push(port)
      return ports.length === 2
    }),
  ).toEqual({ portFree: true })
  expect(ports).toEqual([5173, 5173])
  expect(await stopDevProcess(entry, async () => false)).toEqual({ portFree: false })
})
test('MCP schema, validation and offer identity include dashboard routing without credentials', async () => {
  const offer = {
    tools: ['run_in_terminal'],
    root: '/project',
    dashboardPort: 4321,
    project: 'uso63-process',
  }
  const listed = await handleMcpMessage({ id: 1, method: 'tools/list' }, offer)
  expect(JSON.stringify(listed)).toContain('"minLength":1,"maxLength":500')
  const invalid = await handleMcpMessage(
    {
      id: 2,
      method: 'tools/call',
      params: { name: 'run_in_terminal', arguments: { command: '' } },
    },
    offer,
  )
  expect(JSON.stringify(invalid)).toContain('"isError":true')
  expect(orchestosMcpServerCommand(offer).args.slice(-4)).toEqual([
    '--dashboard-port',
    '4321',
    '--project',
    'uso63-process',
  ])
  expect(mcpOfferKey(offer)).not.toBe(mcpOfferKey({ ...offer, dashboardPort: 4322 }))
  expect(mcpOfferKey(offer)).not.toBe(mcpOfferKey({ ...offer, project: 'other' }))
})
test('API tool uses the same registry and suppresses duplicates', async () => {
  const root = fixture()
  const tool = runInTerminalApiTool('uso63-process', root)
  expect(await tool.execute('run_in_terminal', { command: 'sleep 30' })).toBe(
    RUN_IN_TERMINAL_RESPONSE,
  )
  expect(await tool.execute('run_in_terminal', { command: 'sleep 30' })).toContain(
    'Already running',
  )
  expect(listDevProcesses('uso63-process')).toHaveLength(1)
  // NORTE.2.11: lo que lanza el agente no le quita la pestaña al chat.
  expect(listDevProcesses('uso63-process')[0]?.origin).toBe('agent')
})
test('NORTE.2.14 one server per project: another command replaces it in the same tab, also when requested at once', async () => {
  const root = fixture()
  const first = await startDevProcess('uso63-process', root, { command: 'sleep 30' }, 'preview')
  const events: unknown[] = []
  subscribeDevProcess(first.entry, (event) => {
    if (!(event instanceof Uint8Array)) events.push(event)
  })
  const [a, b] = await Promise.all([
    startDevProcess('uso63-process', root, { command: 'sleep 31' }, 'agent'),
    startDevProcess('uso63-process', root, { command: 'sleep 32' }, 'agent'),
  ])
  expect(a.entry.id).toBe(first.entry.id)
  expect(b.entry.id).toBe(first.entry.id)
  const list = listDevProcesses('uso63-process')
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ command: 'sleep 32', origin: 'agent', code: null })
  // El proceso reemplazado no deja un exit tardío que marque como muerto al nuevo.
  expect(events).toContainEqual({ type: 'start', command: 'sleep 32' })
  expect(events.some((event) => (event as { type: string }).type === 'exit')).toBe(false)
})
test('authenticated MCP starts in project root; reconnect replays output; Stop/Restart and shutdown kill processes', async () => {
  const root = fixture()
  const { server } = startServer(0)
  servers.push(server)
  const base = `http://127.0.0.1:${server.port}`
  const headers = {
    'x-orchestos-token': loadOrCreateDashboardToken(),
    'x-orchestos-project-id': 'uso63-process',
  }
  expect(
    (
      await fetch(`${base}/api/dev-processes`, {
        method: 'POST',
        body: JSON.stringify({ command: 'sleep 30' }),
      })
    ).status,
  ).toBe(401)
  const options = {
    tools: ['run_in_terminal'],
    root,
    dashboardPort: server.port,
    project: 'uso63-process',
  }
  const command = `node -e "console.log(process.cwd()); console.log('uso63-replay'); setTimeout(() => {}, 30000)"`
  const result = await handleMcpMessage(
    { id: 1, method: 'tools/call', params: { name: 'run_in_terminal', arguments: { command } } },
    options,
  )
  expect(JSON.stringify(result)).toContain(RUN_IN_TERMINAL_RESPONSE)
  const entries = (await (await fetch(`${base}/api/dev-processes`, { headers })).json()) as {
    id: string
    pid: number
  }[]
  expect(entries).toHaveLength(1)
  const entry = getDevProcess('uso63-process', entries[0]!.id)!
  await until(() => entry.buffer.toString().includes('uso63-replay'))
  expect(entry.buffer.toString()).toContain(root)
  async function attach() {
    const TerminalWebSocket = WebSocket as unknown as {
      new (url: string, options: Bun.WebSocketOptions): WebSocket
    }
    const ws = new TerminalWebSocket(
      `${base.replace('http:', 'ws:')}/api/terminal?project=uso63-process&kind=process&id=${entry.id}&t=${headers['x-orchestos-token']}`,
      { headers: { origin: base } },
    )
    const replay = await new Promise<string>((resolve, reject) => {
      ws.onmessage = async (event) => {
        if (typeof event.data !== 'string') resolve(await new Response(event.data).text())
      }
      ws.onerror = () => reject(new Error('socket failed'))
    })
    expect(replay).toContain('uso63-replay')
    ws.close()
    await Bun.sleep(20)
  }
  await attach()
  expect(() => process.kill(entry.session!.pid, 0)).not.toThrow()
  await attach()
  const stopped = await fetch(`${base}/api/dev-processes/${entry.id}/stop`, {
    method: 'POST',
    headers,
  })
  expect(stopped.status).toBe(200)
  await until(() => entry.code !== null)
  expect(() => process.kill(entries[0]!.pid, 0)).toThrow()
  expect(
    (await fetch(`${base}/api/dev-processes/${entry.id}/restart`, { method: 'POST', headers }))
      .status,
  ).toBe(200)
  const pid = entry.session!.pid
  expect(pid).not.toBe(entries[0]!.pid)
  server.stop(true)
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  })
}, 10000)

test('NORTE.2.12 the agent learns the real URL, replaces the Browser server and sees why a command died', async () => {
  const root = fixture()
  devStartWait.ms = 5000
  await startDevProcess('uso63-process', root, { command: 'sleep 30' }, 'preview')
  const started = await startDevProcess(
    'uso63-process',
    root,
    { command: 'echo "Local: http://localhost:5174/"; sleep 30' },
    'agent',
  )
  expect(await describeDevStart(started)).toContain('serving http://localhost:5174/')
  await Bun.sleep(300)
  const alive = listDevProcesses('uso63-process').filter((entry) => entry.code === null)
  expect(alive.map((entry) => entry.origin)).toEqual(['agent'])
  const died = await startDevProcess(
    'uso63-process',
    root,
    { command: `node -e "console.log('port taken')"; exit 3` },
    'agent',
  )
  const text = await describeDevStart(died)
  expect(text).toContain('exited with code 3')
  expect(text).toContain('port taken')
})
test('NORTE.2.14 qa: Stop during a replacement stops the new process; a failed start leaves no live claim', async () => {
  const root = fixture()
  const { entry } = await startDevProcess('uso63-process', root, { command: 'sleep 10' })
  const replacing = startDevProcess('uso63-process', root, { command: 'sleep 11' })
  await Promise.resolve()
  await stopDevProcess(entry, async () => true)
  await replacing
  await until(() => entry.code !== null)
  expect(listDevProcesses('uso63-process')[0]).toMatchObject({ command: 'sleep 11' })
  expect(entry.code).not.toBeNull()
  const file = join(root, 'package.json')
  writeFileSync(file, '{}')
  await expect(startDevProcess('uso63-process', file, { command: 'sleep 12' })).rejects.toThrow()
  expect(listDevProcesses('uso63-process')[0]?.code).not.toBeNull()
  // Ya no dice "Already running": intenta arrancar de verdad y falla igual.
  await expect(restartDevProcess(entry)).rejects.toThrow(
    process.platform === 'win32' ? 'ENOENT' : 'ENOTDIR',
  )
})
test('NORTE.2.14 qa: an agent call replaced before its URL is told so, not given the newer URL', async () => {
  const root = fixture()
  devStartWait.ms = 5000
  const first = await startDevProcess(
    'uso63-process',
    root,
    { command: 'sleep 2; echo "Local: http://localhost:5173/"; sleep 10' },
    'agent',
  )
  const pending = describeDevStart(first)
  await startDevProcess(
    'uso63-process',
    root,
    { command: 'echo "Local: http://localhost:5174/"; sleep 10' },
    'agent',
  )
  expect(await pending).toContain('Replaced by')
})
test('NORTE.2.15 a project script without node_modules installs first; other commands do not', () => {
  const root = fixture()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
  expect(withDependencies(root, 'npm run dev')).toBe('npm install && npm run dev')
  expect(withDependencies(root, 'npm run dev -- --mode pre-install')).toBe(
    'npm install && npm run dev -- --mode pre-install',
  )
  expect(withDependencies(root, 'npm install && npm run dev')).toBe('npm install && npm run dev')
  expect(withDependencies(root, 'node server.mjs')).toBe('node server.mjs')
  expect(withDependencies(root, 'npm --version')).toBe('npm --version')
  expect(withDependencies(root, 'npm run "dev"')).toBe('npm install && npm run "dev"')
  expect(withDependencies(root, 'npm run dev -- --label "demo; npm install"')).toBe(
    'npm install && npm run dev -- --label "demo; npm install"',
  )
  mkdirSync(join(root, 'node_modules'))
  expect(withDependencies(root, 'npm run dev')).toBe('npm run dev')
})
test('NORTE.2.15 qa: repeating the script after its install does not restart the server', async () => {
  const root = fixture()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'n215', scripts: { dev: 'sleep 30' } }),
  )
  writeFileSync(join(root, 'bun.lock'), '')
  devStartWait.ms = 5000
  await startDevProcess('uso63-process', root, { command: 'bun run dev' }, 'agent')
  const [first] = listDevProcesses('uso63-process')
  expect(first?.command).toBe('bun install && bun run dev')
  for (let i = 0; i < 50 && !existsSync(join(root, 'node_modules')); i++) await Bun.sleep(100)
  const again = await startDevProcess('uso63-process', root, { command: 'bun run dev' }, 'agent')
  expect(again.text).toBe('Already running in a Dev terminal.')
  expect(listDevProcesses('uso63-process')[0]?.pid).toBe(first?.pid)
})
test('NORTE.2.15 qa: the Browser install-and-run and the agent script are the same server', async () => {
  const root = fixture()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'n215', scripts: { dev: 'sleep 30' } }),
  )
  writeFileSync(join(root, 'bun.lock'), '')
  await startDevProcess('uso63-process', root, { command: 'bun install && bun run dev' }, 'preview')
  const [first] = listDevProcesses('uso63-process')
  const again = await startDevProcess('uso63-process', root, { command: 'bun run dev' }, 'agent')
  expect(again.text).toBe('Already running in a Dev terminal.')
  for (let i = 0; i < 50 && !existsSync(join(root, 'node_modules')); i++) await Bun.sleep(100)
  const installed = await startDevProcess(
    'uso63-process',
    root,
    { command: 'bun run dev' },
    'agent',
  )
  expect(installed.text).toBe('Already running in a Dev terminal.')
  expect(listDevProcesses('uso63-process')[0]?.pid).toBe(first?.pid)
})
test('NORTE.2.15 qa: an install lifecycle script does not install twice', () => {
  const root = fixture()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { install: 'x', dev: 'vite' } }),
  )
  expect(withDependencies(root, 'npm install && npm run dev')).toBe('npm install && npm run dev')
})

test('USO.105 each project gets its own free port: PORT env, a taken fixed port is moved and the agent is told', async () => {
  const serve = (label: string) =>
    `node -e "console.log('${label} http://localhost:' + process.env.PORT + '/'); setTimeout(() => {}, 30000)" -- -p 5173`
  const projectRoot = () => {
    const root = mkdtempSync(join(tmpdir(), 'uso105-'))
    roots.push(root)
    return root
  }
  const first = await startDevProcess('uso105-a', projectRoot(), { command: serve('a') })
  await until(() => first.entry.url !== undefined)
  expect(first.entry.url).toBe('http://localhost:5173/')
  // Otro proyecto pide el mismo puerto fijo: se le asigna el siguiente libre, también en `PORT`.
  busyPorts.add(5174)
  const second = await startDevProcess('uso105-b', projectRoot(), { command: serve('b') })
  expect(second.entry.command).toContain('-p 5175')
  await until(() => second.entry.url !== undefined)
  expect(second.entry.url).toBe('http://localhost:5175/')
  devStartWait.ms = 1000
  expect(await describeDevStart(second)).toBe(
    'Port 5173 was already in use by another server, so the command runs on port 5175.\nStarted in a Dev terminal, serving http://localhost:5175/ — call preview_navigate with that URL.',
  )
  // Reemplazar el servidor del mismo proyecto reutiliza su puerto: no se mueve contra sí mismo.
  const again = await startDevProcess('uso105-a', first.entry.root, { command: `${serve('a2')} ` })
  expect(again.entry.port).toBe(5173)
  expect(again.entry.command).toContain('-p 5173')
})
test('USO.105 a static site without package.json gets the standard server command', () => {
  const root = fixture()
  expect(projectDevCommand(root)).toBeNull()
  writeFileSync(join(root, 'index.html'), '<h1>hi</h1>')
  expect(projectDevCommand(root)).toBe(STATIC_SERVER_COMMAND)
  writeFileSync(join(root, 'package.json'), '{"scripts":{"dev":"vite"}}')
  expect(projectDevCommand(root)).toContain('run dev')
})

const uso1051Root = () => {
  const root = mkdtempSync(join(tmpdir(), 'uso1051-'))
  roots.push(root)
  return root
}
test('USO.105.1 (1) two projects starting at once get different ports', async () => {
  devPortProbe.inUse = async (port) => {
    await Bun.sleep(20)
    return busyPorts.has(port)
  }
  const [a, b] = await Promise.all([
    startDevProcess('uso1051-a', uso1051Root(), { command: waitCommand(30) }),
    startDevProcess('uso1051-b', uso1051Root(), { command: waitCommand(30) }),
  ])
  expect(a.entry.port).not.toBe(b.entry.port)
})
test('USO.105.1 (2) Restart does not reuse a port another project took meanwhile', async () => {
  const first = await startDevProcess('uso1051-a', uso1051Root(), { command: 'true' })
  await until(() => first.entry.code !== null)
  expect(first.entry.port).toBe(5173)
  const other = await startDevProcess('uso1051-b', uso1051Root(), { command: waitCommand(30) })
  expect(other.entry.port).toBe(5173)
  await restartDevProcess(first.entry)
  expect(first.entry.port).not.toBe(5173)
})
test('USO.105.1 (3)(4) only the server port is read and rewritten, quoted or after --bind', () => {
  expect(commandPort('mkdir -p 5173 && npm run dev')).toBeUndefined()
  expect(withPort('mkdir -p 5173 && npx http-server -p 8080', 8081)).toBe(
    'mkdir -p 5173 && npx http-server -p 8081',
  )
  expect(commandPort('vite --port "5173"')).toBe(5173)
  expect(withPort("vite --port '5173'", 5174)).toBe('vite --port 5174')
  expect(commandPort('python3 -m http.server --bind 127.0.0.1 8000')).toBe(8000)
  expect(withPort('python3 -m http.server --bind 127.0.0.1 8000', 8001)).toBe(
    'python3 -m http.server --bind 127.0.0.1 8001',
  )
  expect(commandPort('python3 -m http.server 8000 --bind 127.0.0.1')).toBe(8000)
  expect(commandPort('vite --port=3000 | tee log')).toBe(3000)
  expect(commandPort("sh -c 'a && b' srv -p 4000")).toBe(4000)
  expect(commandPort("vite --port 4000 && echo 'a; b'")).toBeUndefined()
  expect(withPort('LABEL="x -p 1234 y" vite --port 5173', 5174)).toBe(
    'LABEL="x -p 1234 y" vite --port 5174',
  )
  expect(withPort('vite --port 5173;', 5174)).toBe('vite --port 5174;')
  expect(commandPort('python3 -m http.server --bind=127.0.0.1 "8000"')).toBe(8000)
  expect(
    withPort('python3 -m http.server --directory "/tmp/my site" --bind 127.0.0.1 "8000"', 8001),
  ).toBe('python3 -m http.server --directory "/tmp/my site" --bind 127.0.0.1 8001')
  expect(withPort('vite --port="5173"', 5174)).toBe('vite --port=5174')
  expect(withPort(String.raw`vite --port 5\173`, 5174)).toBe('vite --port 5174')
  expect(commandPort('vite --port 5173 2>&1 | tee dev.log')).toBe(5173)
  expect(commandPort('vite --port 5173 |& tee dev.log')).toBe(5173)
  expect(commandPort('vite --port 5173 &> dev.log')).toBe(5173)
  expect(commandPort('vite --port 5173 # build; preview')).toBe(5173)
  expect(commandPort('vite --port "5173')).toBeUndefined()
  expect(withPort('npx http-server -p=8080', 8081)).toBe('npx http-server -p=8081')
  expect(commandPort('npm run dev -- --port \\\n 5173')).toBe(5173)
  expect(commandPort('vite --port 5173 & wait')).toBe(5173)
  expect(commandPort('true --port 65536')).toBeUndefined()
  expect(commandPort("vite --port 4000 | grep 'a; b'")).toBe(4000)
})
test('USO.105.1 (5) repeating a command whose port was moved does not restart the server', async () => {
  busyPorts.add(5173)
  const root = uso1051Root()
  const command = `${waitCommand(30)} --port 5173`
  const first = await startDevProcess('uso1051-a', root, { command })
  expect(first.entry.port).toBe(5174)
  const generation = first.entry.generation
  const again = await startDevProcess('uso1051-a', root, { command })
  expect(again.entry.generation).toBe(generation)
})
test('USO.105.1 (6) a failed port search leaves no live entry and never probes past 65535', async () => {
  const root = uso1051Root()
  const { entry } = await startDevProcess('uso1051-a', root, { command: waitCommand(30) })
  const probed: number[] = []
  devPortProbe.inUse = async (port) => {
    probed.push(port)
    return true
  }
  await expect(startDevProcess('uso1051-a', root, { command: 'sleep 31' })).rejects.toThrow(
    'No free port',
  )
  expect(entry.code).not.toBeNull()
  probed.length = 0
  await expect(
    startDevProcess('uso1051-b', uso1051Root(), { command: `${waitCommand(30)} --port 65535` }),
  ).rejects.toThrow('No free port')
  expect(Math.max(...probed)).toBeLessThanOrEqual(65535)
})
test('USO.105.1 qa: Restart waits for a replacement in course and Stop waits for Restart', async () => {
  const root = uso1051Root()
  const { entry } = await startDevProcess('uso1051-a', root, { command: 'true' })
  await until(() => entry.code !== null)
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  devPortProbe.inUse = async (port) => {
    await gate
    return busyPorts.has(port)
  }
  const replacing = startDevProcess('uso1051-a', root, { command: 'sleep 31' })
  const restarting = restartDevProcess(entry)
  const stopping = stopDevProcess(entry, async () => true)
  release()
  await Promise.all([replacing, restarting])
  await stopping
  expect(entry.command).toBe('sleep 31')
  await until(() => entry.code !== null)
  expect(listDevProcesses('uso1051-a')).toHaveLength(1)
})
test('USO.105.1 qa: Restart right after Stop starts the server again', async () => {
  const { entry } = await startDevProcess('uso1051-a', uso1051Root(), { command: 'sleep 30' })
  const generation = entry.generation
  await Promise.all([stopDevProcess(entry, async () => true), restartDevProcess(entry)])
  expect(entry.generation).toBe((generation ?? 0) + 1)
  expect(entry.code).toBeNull()
})

test('USO.111 the all-projects route lists live servers without root and keeps Stop scoped', async () => {
  fixture()
  const { server } = startServer(0)
  servers.push(server)
  const base = `http://127.0.0.1:${server.port}/api/dev-processes`
  const headers = { 'x-orchestos-token': loadOrCreateDashboardToken() }
  const projectRoot = () => {
    const root = mkdtempSync(join(tmpdir(), 'uso111-'))
    roots.push(root)
    return root
  }
  const first = await startDevProcess('uso111-a', projectRoot(), { command: 'sleep 30' })
  const second = await startDevProcess('uso111-b', projectRoot(), { command: 'sleep 30' })

  const listed = await (await fetch(`${base}/all`, { headers })).json()
  expect(listed).toMatchObject([
    { id: first.entry.id, project: 'uso111-a', code: null },
    { id: second.entry.id, project: 'uso111-b', code: null },
  ])
  expect(JSON.stringify(listed)).not.toContain('"root"')
  expect((await fetch(`${base}/all`, { method: 'POST', headers })).status).toBe(405)
  expect(
    (
      await fetch(`${base}/${second.entry.id}/stop?project=uso63-process`, {
        method: 'POST',
        headers,
      })
    ).status,
  ).toBe(404)

  await stopDevProcess(first.entry)
  expect(listAllDevServers().map(({ project }) => project)).toEqual(['uso111-b'])
})
