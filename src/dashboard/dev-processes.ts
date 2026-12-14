import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { parseTerminalCommand, RUN_IN_TERMINAL_RESPONSE } from '../mcp/run-in-terminal.ts'
import { packageManagerFor } from '../run/checks.ts'
import { createTerminalSession, resolveShellCommand } from './terminal.ts'

/** Quién lanzó el proceso: sin origen, el usuario; el agente y el Browser no le quitan la pestaña al chat. */
export type DevProcessOrigin = 'preview' | 'agent'
type Event = Uint8Array | { type: 'exit'; code: number } | { type: 'start'; command: string }
type Managed = {
  id: string
  project: string
  root: string
  command: string
  origin?: DevProcessOrigin
  code: number | null
  url?: string
  session?: ReturnType<typeof createTerminalSession>
  /** Cada arranque descarta la salida y el exit del proceso anterior de la misma pestaña. */
  generation?: number
  buffer: Buffer
  subscribers: Set<(event: Event) => void>
}
const processes = new Map<string, Managed>()
export function devProcessInfo(process: Managed) {
  return {
    id: process.id,
    command: process.command,
    origin: process.origin,
    code: process.code,
    pid: process.session?.pid,
    url: process.url,
    port: process.url ? Number(process.url.match(/:(\d+)\/$/)?.[1]) : undefined,
  }
}
export function listDevProcesses(project: string) {
  return [...processes.values()].filter((entry) => entry.project === project).map(devProcessInfo)
}
export function getDevProcess(project: string, id: string) {
  const entry = processes.get(id)
  return entry?.project === project ? entry : undefined
}
export function devCommand(
  command: string,
  platform = process.platform,
  shell = resolveShellCommand(),
) {
  const binary = shell[0]
  if (!binary) throw new Error('Shell command required')
  if (platform !== 'win32') return [binary, '-lc', command]
  return /(?:pwsh|powershell)(?:\.exe)?$/i.test(binary)
    ? [...shell, '-Command', command]
    : [...shell, '/d', '/s', '/c', command]
}
function launch(entry: Managed) {
  const generation = (entry.generation ?? 0) + 1
  entry.generation = generation
  entry.code = null
  entry.url = undefined
  entry.buffer = Buffer.alloc(0)
  for (const notify of entry.subscribers) notify({ type: 'start', command: entry.command })
  entry.session = undefined
  try {
    entry.session = createTerminalSession({
      cwd: entry.root,
      cols: 100,
      rows: 30,
      command: devCommand(entry.command),
      onData(data) {
        if (entry.generation !== generation) return
        if (!entry.url) {
          const text = data.toString().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
          const match = text.match(
            /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\/?/,
          )
          if (match) entry.url = `http://localhost:${match[1]}/`
        }
        entry.buffer = Buffer.concat([entry.buffer, data]).subarray(-256 * 1024)
        for (const notify of entry.subscribers) notify(data)
      },
      onExit(code) {
        if (entry.generation !== generation) return
        entry.code = code
        for (const notify of entry.subscribers) notify({ type: 'exit', code })
      },
    })
  } catch (error) {
    entry.code = 1
    for (const notify of entry.subscribers) notify({ type: 'exit', code: 1 })
    throw error
  } finally {
    processes.set(entry.id, entry)
  }
  return { entry, text: RUN_IN_TERMINAL_RESPONSE, generation }
}
/** Espera del arranque antes de responder al agente; los tests la bajan a 0. */
export const devStartWait = { ms: 15_000 }

/** Lo que ve el agente: la URL real que imprimió el servidor (o su salida si murió), no un puerto supuesto. */
export async function describeDevStart(result: {
  entry: Managed
  text: string
  generation?: number
}): Promise<string> {
  if (result.text !== RUN_IN_TERMINAL_RESPONSE) return result.text
  const { entry } = result
  const replaced = () => result.generation !== undefined && entry.generation !== result.generation
  const deadline = Date.now() + devStartWait.ms
  while (!replaced() && !entry.url && entry.code === null && Date.now() < deadline)
    await Bun.sleep(200)
  if (replaced()) return `Replaced by \`${entry.command}\` in the same Dev terminal.`
  if (entry.url)
    return `Started in a Dev terminal, serving ${entry.url} — call preview_navigate with that URL.`
  if (entry.code !== null) {
    const output = entry.buffer
      .toString()
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      .slice(-1500)
    return `The command exited with code ${entry.code}. Last output:\n${output}`
  }
  return RUN_IN_TERMINAL_RESPONSE
}
function projectScripts(root: string): Record<string, unknown> | null {
  try {
    const parsed = parseJson(
      z.object({ scripts: z.record(z.string(), z.unknown()).optional() }),
      readFileSync(join(root, 'package.json'), 'utf-8'),
    )
    return parsed.ok ? (parsed.data.scripts ?? {}) : null
  } catch {
    return null
  }
}

export function projectDevCommand(root: string): string | null {
  const scripts = projectScripts(root)
  const script = ['dev', 'start'].find(
    (name) => typeof scripts?.[name] === 'string' && scripts[name].trim(),
  )
  return script ? withDependencies(root, `${packageManagerFor(root)} run ${script}`) : null
}

/**
 * Un script del proyecto sin `node_modules` instala antes, en la terminal: la shell del agente puede no tener red
 * (Codex `workspace-write`) y la terminal sí (NORTE.2.15).
 */
export function withDependencies(root: string, command: string): string {
  if (existsSync(join(root, 'node_modules'))) return command
  const pm = packageManagerFor(root)
  const script = command.match(new RegExp(`^${pm}\\s+(?:run\\s+)?["']?([\\w:.-]+)`))?.[1]
  if (!script || ['install', 'i', 'ci', 'add'].includes(script)) return command
  return typeof projectScripts(root)?.[script] === 'string'
    ? `${pm} install && ${command}`
    : command
}

/** El comando sin la instalación que le antepone `withDependencies`. */
function withoutInstall(command: string): string {
  return command.replace(/^(npm|pnpm|yarn|bun)\s+install\s*&&\s*/, '')
}

/**
 * Un solo servidor por proyecto, como el menú "Dev servers" de Claude Code Desktop (INS-2026-038): el Browser y el
 * agente arrancan el mismo; otro comando lo reemplaza en la misma pestaña en vez de abrir otra (NORTE.2.14).
 */
export function startDevProcess(
  project: string,
  root: string,
  input: unknown,
  origin?: DevProcessOrigin,
) {
  const args = parseTerminalCommand(input)
  if (!args.ok) return Promise.reject(new Error(args.error))
  // Browser y agente pueden pedirlo a la vez: en serie, o el segundo arranque dejaría huérfano al primero.
  const run = (starting.get(project) ?? Promise.resolve()).then(() =>
    startServer(project, root, args.data.command, origin),
  )
  starting.set(
    project,
    run.catch(() => {}),
  )
  return run
}
const starting = new Map<string, Promise<unknown>>()
async function startServer(
  project: string,
  root: string,
  command: string,
  origin?: DevProcessOrigin,
) {
  command = withDependencies(root, command)
  const current = [...processes.values()].find((entry) => entry.project === project)
  if (!current)
    return launch({
      id: randomUUID(),
      project,
      root,
      command,
      origin,
      code: null,
      buffer: Buffer.alloc(0),
      subscribers: new Set(),
    })
  // `npm install && npm run dev` (Browser, o antes de instalar) y `npm run dev` son el mismo servidor.
  if (current.code === null && withoutInstall(current.command) === withoutInstall(command))
    return { entry: current, text: 'Already running in a Dev terminal.' }
  const previous = current.session
  current.generation = (current.generation ?? 0) + 1
  await previous?.close()
  Object.assign(current, { root, command, origin })
  return launch(current)
}
function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const finish = (free: boolean) => {
      socket.destroy()
      resolve(free)
    }
    socket.once('connect', () => finish(false))
    socket.once('error', () => finish(true))
    socket.setTimeout(100, () => finish(false))
  })
}
export async function stopDevProcess(entry: Managed, probe = portIsFree) {
  // Un reemplazo en curso termina antes de parar: si no, su proceso nuevo sobreviviría al Stop.
  await starting.get(entry.project)
  const { port } = devProcessInfo(entry)
  await entry.session?.close()
  if (port === undefined) return { portFree: true }
  const deadline = Date.now() + 3000
  do {
    if (await probe(port)) return { portFree: true }
    if (Date.now() >= deadline) break
    await Bun.sleep(100)
  } while (Date.now() < deadline)
  return { portFree: false }
}
export function restartDevProcess(entry: Managed) {
  if (entry.code === null) return { entry, text: 'Already running in a Dev terminal.' }
  return launch(entry)
}
export function subscribeDevProcess(entry: Managed, notify: (event: Event) => void) {
  entry.subscribers.add(notify)
  if (entry.buffer.length) notify(entry.buffer)
  if (entry.code !== null) notify({ type: 'exit', code: entry.code })
  return () => {
    entry.subscribers.delete(notify)
  }
}
export async function stopDevProcesses() {
  await Promise.all([...starting.values()])
  await Promise.all([...processes.values()].map((entry) => stopDevProcess(entry)))
  processes.clear()
}
