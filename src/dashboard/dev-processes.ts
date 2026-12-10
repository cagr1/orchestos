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
type Event = Uint8Array | { type: 'exit'; code: number }
type Managed = {
  id: string
  project: string
  root: string
  command: string
  origin?: DevProcessOrigin
  code: number | null
  url?: string
  session?: ReturnType<typeof createTerminalSession>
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
  const running = [...processes.values()].filter(
    (other) => other.project === entry.project && other.code === null && other.session,
  )
  const duplicate = running.find((other) => other.command === entry.command)
  if (duplicate) return { entry: duplicate, text: 'Already running in a Dev terminal.' }
  // Un solo dueño del servidor: lo que arranca el agente reemplaza al que arrancó el Browser por su cuenta.
  const replaced =
    entry.origin === 'agent' ? running.filter((other) => other.origin === 'preview') : []
  for (const other of replaced) void stopDevProcess(other)
  if (running.length - replaced.length >= 3)
    throw new Error('At most 3 Dev processes may run per project.')
  entry.code = null
  entry.url = undefined
  entry.buffer = Buffer.alloc(0)
  entry.session = createTerminalSession({
    cwd: entry.root,
    cols: 100,
    rows: 30,
    command: devCommand(entry.command),
    onData(data) {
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
      entry.code = code
      for (const notify of entry.subscribers) notify({ type: 'exit', code })
    },
  })
  processes.set(entry.id, entry)
  return { entry, text: RUN_IN_TERMINAL_RESPONSE }
}
/** Espera del arranque antes de responder al agente; los tests la bajan a 0. */
export const devStartWait = { ms: 15_000 }

/** Lo que ve el agente: la URL real que imprimió el servidor (o su salida si murió), no un puerto supuesto. */
export async function describeDevStart(result: { entry: Managed; text: string }): Promise<string> {
  if (result.text !== RUN_IN_TERMINAL_RESPONSE) return result.text
  const { entry } = result
  const deadline = Date.now() + devStartWait.ms
  while (!entry.url && entry.code === null && Date.now() < deadline) await Bun.sleep(200)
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
export function projectDevCommand(root: string): string | null {
  try {
    const parsed = parseJson(
      z.object({ scripts: z.record(z.string(), z.unknown()).optional() }),
      readFileSync(join(root, 'package.json'), 'utf-8'),
    )
    if (!parsed.ok) return null
    const scripts = parsed.data.scripts
    const script = ['dev', 'start'].find(
      (name) => typeof scripts?.[name] === 'string' && scripts[name].trim(),
    )
    if (!script) return null
    const pm = packageManagerFor(root)
    const command = `${pm} run ${script}`
    return existsSync(join(root, 'node_modules')) ? command : `${pm} install && ${command}`
  } catch {
    return null
  }
}

export function startDevProcess(
  project: string,
  root: string,
  input: unknown,
  origin?: DevProcessOrigin,
) {
  const args = parseTerminalCommand(input)
  if (!args.ok) throw new Error(args.error)
  return launch({
    id: randomUUID(),
    project,
    root,
    command: args.data.command,
    origin,
    code: null,
    buffer: Buffer.alloc(0),
    subscribers: new Set(),
  })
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
  await Promise.all([...processes.values()].map((entry) => stopDevProcess(entry)))
  processes.clear()
}
