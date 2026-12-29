import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { basename, join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { parseTerminalCommand, RUN_IN_TERMINAL_RESPONSE } from '../mcp/run-in-terminal.ts'
import {
  renderDevAlreadyRunning,
  renderDevExited,
  renderDevPortMoved,
  renderDevReplaced,
  renderDevStarted,
} from '../prompts/gen-text.ts'
import { packageManagerFor } from '../run/checks.ts'
import type { Candidate } from './dev-server-candidate.ts'
import { createTerminalSession, resolveShellCommand } from './terminal.ts'

/** Quién lanzó el proceso: sin origen, el usuario; el agente y el Browser no le quitan la pestaña al chat. */
export type DevProcessOrigin = 'preview' | 'agent'
type Event = Uint8Array | { type: 'exit'; code: number } | { type: 'start'; command: string }
type Managed = {
  id: string
  project: string
  root: string
  command: string
  requestedCommand?: string
  origin?: DevProcessOrigin
  code: number | null
  url?: string
  /** Puerto que OrchestOS reservó para este proyecto: va en `PORT` y reemplaza un puerto fijo ocupado. */
  port?: number
  /** Aviso para el agente cuando el puerto pedido estaba ocupado. */
  portNote?: string
  session?: ReturnType<typeof createTerminalSession>
  /** Cada arranque descarta la salida y el exit del proceso anterior de la misma pestaña. */
  generation?: number
  buffer: Buffer
  subscribers: Set<(event: Event) => void>
}
const processes = new Map<string, Managed>()
const DEFAULT_DEV_PORT = 5173
export function devProcessInfo(process: Managed) {
  return {
    id: process.id,
    command: process.command,
    requestedCommand: process.requestedCommand,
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
/** Los servidores vivos de todos los proyectos, para el botón del pie: sin `root`. */
export function listAllDevServers() {
  return [...processes.values()]
    .filter((entry) => entry.code === null)
    .map((entry) => ({ ...devProcessInfo(entry), project: entry.project }))
}
/** Los servidores vivos, con el comando tal como se pidió: lo que Update vuelve a lanzar. */
export function liveDevServers() {
  return [...processes.values()]
    .filter((entry) => entry.code === null)
    .map((entry) => ({
      project: entry.project,
      root: entry.root,
      command: entry.requestedCommand ?? entry.command,
      origin: entry.origin,
      port: devProcessInfo(entry).port ?? entry.port,
    }))
}
/** De quién es un puerto, sin exponer nada del otro proyecto: la URL propia y si el puerto es ajeno. */
export function devPortOwner(project: string, port?: number) {
  const live = [...processes.values()].filter((entry) => entry.code === null)
  return {
    url: live.find((entry) => entry.project === project && entry.url)?.url ?? null,
    foreign:
      port !== undefined &&
      live.some(
        (entry) => entry.project !== project && (devProcessInfo(entry).port ?? entry.port) === port,
      ),
  }
}
export function getDevProcess(project: string, id: string) {
  const entry = processes.get(id)
  return entry?.project === project ? entry : undefined
}
/** Windows PowerShell 5.1 no entiende `&&`: cada paso va dentro de `if ($?)`; `;` y el salto de línea separan cadenas. */
function chainForPowerShell5(command: string): string {
  const chains: string[][] = [['']]
  let chained = false
  // Lo que PowerShell no lee como operador va entero: escapes, comillas y comentarios.
  const tokens = command.match(
    /`[\s\S]|"(?:`[\s\S]|[^"`])*"|'[^']*'|(?<!\S)#[^\n]*|&&|[;\n]|[\s\S]/g,
  )
  for (const token of tokens ?? []) {
    const chain = chains.at(-1) as string[]
    if (token === '&&') {
      chained = true
      chain.push('')
    } else if (token === ';' || token === '\n') chains.push([''])
    else if (!token.startsWith('#') || token.length === 1) chain[chain.length - 1] += token
  }
  if (!chained) return command
  return chains
    .map((chain) =>
      chain.map((step) => step.trim()).reduceRight((rest, step) => `${step}; if ($?) { ${rest} }`),
    )
    .filter(Boolean)
    .join('; ')
}
/** De fábrica Windows bloquea los `.ps1`, y `npm` es uno: se permite solo en este proceso, sin pisar otra política. */
const ALLOW_NPM =
  "if ((Get-ExecutionPolicy) -eq 'Restricted') { Set-ExecutionPolicy RemoteSigned -Scope Process -Force }"
export function devCommand(
  command: string,
  platform = process.platform,
  shell = resolveShellCommand(),
) {
  const binary = shell[0]
  if (!binary) throw new Error('Shell command required')
  if (platform !== 'win32') return [binary, '-lc', command]
  const powershell = binary.match(/(pwsh|powershell)(?:\.exe)?$/i)?.[1]?.toLowerCase()
  if (!powershell) return [...shell, '/d', '/s', '/c', command]
  const script = powershell === 'powershell' ? chainForPowerShell5(command) : command
  return [...shell, '-Command', `${ALLOW_NPM}; ${script}`]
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
      ...(entry.port ? { env: { PORT: String(entry.port) } } : {}),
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
  if (replaced()) return renderDevReplaced(entry.command)
  const note = entry.portNote ? `${entry.portNote}\n` : ''
  if (entry.url) return `${note}${renderDevStarted(entry.url)}`
  if (entry.code !== null) {
    const output = entry.buffer
      .toString()
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      .slice(-1500)
    return renderDevExited(entry.code, output)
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

const launchFile = z.object({ configurations: z.array(z.unknown()) })
const launchConfig = z.object({
  name: z.string().trim().min(1),
  runtimeExecutable: z.string().trim().min(1),
  runtimeArgs: z.array(z.string()).default([]),
})

function singleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function launchCandidates(root: string): Candidate[] {
  try {
    const result = parseJson(
      launchFile,
      readFileSync(join(root, '.claude', 'launch.json'), 'utf-8'),
    )
    if (!result.ok) return []
    return result.data.configurations.flatMap((entry, index) => {
      const parsed = launchConfig.safeParse(entry)
      if (!parsed.success) return []
      const { name, runtimeExecutable, runtimeArgs } = parsed.data
      const command = [runtimeExecutable, ...runtimeArgs]
        .map((arg) =>
          /^[\w./:@%+,-]+$/.test(arg) || /^--?[\w-]+=[\w./:@%+,-]+$/.test(arg)
            ? arg
            : singleQuote(arg),
        )
        .join(' ')
      return [{ id: `launch:${index}`, label: name, command, source: 'launch' }]
    })
  } catch {
    return []
  }
}

function scriptCandidates(root: string, names: string[]): Candidate[] {
  const scripts = projectScripts(root)
  return names.flatMap((name) =>
    typeof scripts?.[name] === 'string' && scripts[name].trim()
      ? [
          {
            id: `script:${name}`,
            label: name,
            command: withDependencies(root, `${packageManagerFor(root)} run ${name}`),
            source: 'script',
          },
        ]
      : [],
  )
}

export function projectServerCandidates(root: string): Candidate[] {
  const candidates = new Map<string, Candidate>()
  const add = (candidate: Candidate) => {
    if (candidates.size < 8 && !candidates.has(candidate.command))
      candidates.set(candidate.command, candidate)
  }
  for (const candidate of launchCandidates(root)) add(candidate)
  for (const candidate of scriptCandidates(root, ['dev', 'start', 'preview'])) add(candidate)
  if (!existsSync(join(root, 'package.json')) && existsSync(join(root, 'index.html')))
    add({ id: 'static:.', label: basename(root), command: STATIC_SERVER_COMMAND, source: 'static' })

  if (candidates.size < 8) {
    const folders = projectFolders(root)
    for (const folder of folders) {
      if (candidates.size >= 8) break
      const { name } = folder
      if (
        !folder.isDirectory() ||
        name.startsWith('.') ||
        ['node_modules', 'dist', 'build'].includes(name)
      )
        continue
      const directory = join(root, name)
      const script = scriptCandidates(directory, ['dev', 'start'])[0]
      const command =
        script?.command ??
        (existsSync(join(directory, 'index.html')) ? STATIC_SERVER_COMMAND : null)
      if (command) {
        const path = name.startsWith('-') ? `./${name}` : name
        add({
          id: `sub:${name}`,
          label: name,
          command: `cd ${singleQuote(path)} && ${command}`,
          source: script?.source ?? 'static',
        })
      }
    }
  }
  return [...candidates.values()]
}

function projectFolders(root: string) {
  try {
    return readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

export function projectDevCommand(root: string): string | null {
  return projectServerCandidates(root)[0]?.command ?? null
}

export const STATIC_SERVER_COMMAND = `npx --yes http-server . -p ${DEFAULT_DEV_PORT} -c-1`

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
  preferredPort?: number,
) {
  const args = parseTerminalCommand(input)
  if (!args.ok) return Promise.reject(new Error(args.error))
  // Browser y agente pueden pedirlo a la vez: en serie, o el segundo arranque dejaría huérfano al primero.
  return enqueue(project, () =>
    startServer(project, root, args.data.command, origin, preferredPort),
  )
}
function enqueue<T>(project: string, work: () => Promise<T>): Promise<T> {
  const run = (starting.get(project) ?? Promise.resolve()).then(work)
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
  preferredPort?: number,
) {
  command = withDependencies(root, command)
  const current = [...processes.values()].find((entry) => entry.project === project)
  // `npm install && npm run dev` (Browser, o antes de instalar) y `npm run dev` son el mismo servidor; también el
  // comando tal como se pidió antes de moverle el puerto.
  const same = (candidate?: string) =>
    candidate !== undefined && withoutInstall(candidate) === withoutInstall(command)
  // Con `preferredPort` es una restauración: si el usuario ya arrancó algo, manda lo suyo.
  if (
    current?.code === null &&
    (preferredPort !== undefined || same(current.command) || same(current.requestedCommand))
  )
    return { entry: current, text: renderDevAlreadyRunning() }
  if (current) {
    const previous = current.session
    current.generation = (current.generation ?? 0) + 1
    await previous?.close()
  }
  return withPortLock(async () => {
    let assigned: Awaited<ReturnType<typeof assignPort>>
    try {
      assigned = await assignPort(project, command, preferredPort)
    } catch (error) {
      // El proceso anterior ya se cerró: la entrada no puede seguir figurando activa.
      if (current) exited(current, 1)
      throw error
    }
    const fields = {
      root,
      command: assigned.command,
      requestedCommand: assigned.command !== command ? command : undefined,
      origin,
      ...assigned.fields,
    }
    if (current) return launch(Object.assign(current, fields))
    return launch({
      id: randomUUID(),
      project,
      code: null,
      buffer: Buffer.alloc(0),
      subscribers: new Set(),
      ...fields,
    })
  })
}
function exited(entry: Managed, code: number) {
  entry.code = code
  for (const notify of entry.subscribers) notify({ type: 'exit', code })
}
/**
 * Elegir puerto y registrar la entrada van juntos y en serie entre proyectos: si dos leyeran las reservas antes de
 * que el otro registre la suya, ambos tomarían el mismo puerto.
 */
let portQueue: Promise<unknown> = Promise.resolve()
function withPortLock<T>(work: () => Promise<T>): Promise<T> {
  const run = portQueue.then(work)
  portQueue = run.catch(() => {})
  return run
}

type Token = { start: number; end: number; value: string }
type Segment = Token[] & { background?: boolean }

/** Palabras del comando por segmento (`&&`, `||`, `;`, `&`) sin lo que va tras una tubería; comillas y escapes resueltos. */
function commandSegments(command: string): Segment[] {
  const segments: Segment[] = [[]]
  let token: Token | undefined
  let quote = ''
  let piped = false
  const close = (at: number) => {
    if (token) segments.at(-1)?.push({ ...token, end: at })
    token = undefined
  }
  for (let i = 0; i < command.length; i++) {
    const char = command[i] ?? ''
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\' && quote === '"') {
        i++
        if (token) token.value += command[i] ?? ''
      } else if (token) token.value += char
      continue
    }
    if (char === '#' && (i === 0 || /[\s;&|]/.test(command[i - 1] ?? ''))) {
      const newline = command.indexOf('\n', i)
      i = (newline === -1 ? command.length : newline) - 1
      continue
    }
    // `2>&1`, `&>log`: el `&` de una redirección no separa comandos.
    const redirect = char === '&' && (command[i - 1] === '>' || command[i + 1] === '>')
    if (char === '\n' || char === ';' || ((char === '&' || char === '|') && !redirect)) {
      close(i)
      const doubled = command[i + 1] === char
      // `|&` es una tubería que también lleva stderr.
      if (doubled || (char === '|' && command[i + 1] === '&')) i++
      // `vite | tee log`: el servidor es la primera etapa; lo que sigue a la tubería no cuenta.
      if (char === '|' && !doubled) piped = true
      else {
        const last = segments.at(-1)
        if (char === '&' && !doubled && last) last.background = true
        piped = false
        segments.push([])
      }
      continue
    }
    if (/\s/.test(char)) {
      close(i)
      continue
    }
    if (piped) {
      if (char === "'" || char === '"') quote = char
      else if (char === '\\') i++
      continue
    }
    // `\` + salto de línea: la shell lo borra y la palabra sigue.
    if (char === '\\' && command[i + 1] === '\n') {
      i++
      continue
    }
    token ??= { start: i, end: i, value: '' }
    if (char === "'" || char === '"') quote = char
    else if (char === '\\') token.value += command[++i] ?? ''
    else token.value += char
  }
  close(command.length)
  // Con una comilla sin cerrar la shell no arranca nada: no hay puerto que leer.
  return quote ? [] : segments.filter((segment) => segment.length > 0)
}

const PORT_FLAGS = new Set(['--port', '-p', '-l', '--listen'])
const HTTP_SERVER_OPTIONS = new Set(['--bind', '-b', '--directory', '-d', '--protocol'])
const isPort = (value: string) => /^\d{2,5}$/.test(value) && Number(value) <= 65535

/**
 * El token con el puerto del servidor: `--port 3000`, `-p8080`, `--listen=3000`, `--port "5173"`,
 * `python3 -m http.server [--bind H] 8000`. Solo el último segmento arranca el servidor: `mkdir -p 5173` no es un
 * puerto, ni lo que va entre comillas de otro argumento.
 */
function portToken(command: string): { token: Token; port: number } | undefined {
  const segments = commandSegments(command)
  // El servidor es el último comando o uno lanzado en segundo plano (`vite --port 5173 & wait`).
  const candidates = [
    segments.at(-1),
    ...segments.filter((segment) => segment.background).reverse(),
  ]
  for (const tokens of candidates) {
    const found = tokens && portInSegment(tokens)
    if (found) return found
  }
  return undefined
}
function portInSegment(tokens: Token[]): { token: Token; port: number } | undefined {
  for (let i = 0; i < tokens.length; i++) {
    const { value } = tokens[i] as Token
    const next = tokens[i + 1]
    const inline = value.match(/^(?:--port=|--listen=|-p=?)(\d+)$/)?.[1]
    if (inline && isPort(inline)) return { token: tokens[i] as Token, port: Number(inline) }
    if (PORT_FLAGS.has(value) && next && isPort(next.value))
      return { token: next, port: Number(next.value) }
    if (value === 'http.server') {
      for (let j = i + 1; j < tokens.length; j++) {
        const option = (tokens[j] as Token).value
        if (HTTP_SERVER_OPTIONS.has(option)) j++
        else if (isPort(option)) return { token: tokens[j] as Token, port: Number(option) }
        else if (!option.startsWith('-')) break
      }
    }
  }
  return undefined
}
export function commandPort(command: string): number | undefined {
  return portToken(command)?.port
}
export function withPort(command: string, port: number): string {
  const found = portToken(command)
  if (!found) return command
  // Se escribe la forma sin comillas ni escapes: `5\173` reescrito a ciegas llegaría como otro número.
  const { start, end, value } = found.token
  return command.slice(0, start) + value.replace(/\d+$/, String(port)) + command.slice(end)
}

/** Sonda de puerto: los tests la sustituyen para no depender de lo que escuche la máquina. */
export const devPortProbe = { inUse: portInUse }

/**
 * Cada proyecto recibe un puerto que nadie usa: dos servidores pueden ocupar el mismo número si uno escucha en IPv4
 * y otro en IPv6, y `localhost` abría el del otro proyecto. El puerto fijo del comando se respeta si está libre.
 */
async function assignPort(project: string, command: string, preferred?: number) {
  const requested = commandPort(command)
  const reserved = new Set(
    [...processes.values()]
      .filter((entry) => entry.project !== project && entry.code === null)
      .flatMap((entry) => [entry.port, devProcessInfo(entry).port]),
  )
  const keep =
    preferred !== undefined && !reserved.has(preferred) && !(await devPortProbe.inUse(preferred))
  let port = keep ? preferred : (requested ?? DEFAULT_DEV_PORT)
  const last = Math.min(port + 200, 65535)
  while (reserved.has(port) || (await devPortProbe.inUse(port))) {
    if (port >= last) throw new Error('No free port for the dev server')
    port++
  }
  const moved = requested !== undefined && port !== requested
  return {
    command: moved ? withPort(command, port) : command,
    fields: { port, portNote: moved ? renderDevPortMoved(requested, port) : undefined },
  }
}

function connects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const finish = (open: boolean) => {
      socket.destroy()
      resolve(open)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(150, () => finish(false))
  })
}
async function portInUse(port: number): Promise<boolean> {
  const [v4, v6] = await Promise.all([connects('127.0.0.1', port), connects('::1', port)])
  return v4 || v6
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
export function stopDevProcess(entry: Managed, probe = portIsFree) {
  // En la cola del proyecto: un reemplazo o Restart en curso termina antes de parar, o su proceso sobreviviría al Stop.
  return enqueue(entry.project, async () => {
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
  })
}
/** Restart vuelve a pedir puerto: mientras estuvo parado, otro proyecto pudo tomar el suyo. */
export function restartDevProcess(entry: Managed) {
  // En la cola del proyecto, como los arranques: Stop la espera y un reemplazo en curso no queda huérfano.
  return enqueue(entry.project, async () => {
    if (entry.code === null) return { entry, text: renderDevAlreadyRunning() }
    const requested = entry.requestedCommand ?? entry.command
    return withPortLock(async () => {
      const assigned = await assignPort(entry.project, requested)
      Object.assign(entry, {
        command: assigned.command,
        requestedCommand: assigned.command !== requested ? requested : undefined,
        ...assigned.fields,
      })
      return launch(entry)
    })
  })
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
