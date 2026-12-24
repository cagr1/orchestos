import { realpathSync } from 'node:fs'
import { basename, sep } from 'node:path'

export type Site = {
  url: string
  port: number
  title: string
  icon: string | null
  detail: string
  project: string
}
export type LocalSites = { label: string; own: Site[]; others: Site[] }

/** La salida de un comando, o `null` si no existe o no respondió a tiempo. */
export type CommandRun = (command: string[], cwd?: string) => Promise<string | null>
export type KnownProject = { id: string; name: string; root: string }
export type DevSite = { project: string; url: string; port: number }
export type LocalSitesDeps = {
  projects: KnownProject[]
  devServers: DevSite[]
  run?: CommandRun
  platform?: NodeJS.Platform
  selfPid?: number
  uid?: number
  now?: () => number
}

type Listener = { pid: number; name: string; port: number; host: string }
type Page = { title: string; icon: string | null }

const COMMAND_TIMEOUT_MS = 3_000
const PROBE_TIMEOUT_MS = 2_000
const CACHE_MS = 15_000
const PAGE_BYTES = 256 * 1024
const ICON_BYTES = 64 * 1024
const PARALLEL = 6
const cache = new Map<string, { at: number; page: Promise<Page | null> }>()

const runCommand: CommandRun = async (command, cwd) => {
  try {
    const child = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'ignore' })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, COMMAND_TIMEOUT_MS)
    // lsof sale con 1 si un proceso desapareció: la salida sigue valiendo.
    const output = await new Response(child.stdout).text()
    await child.exited
    clearTimeout(timer)
    return timedOut ? null : output
  } catch {
    return null
  }
}

const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
const within = (path: string, root: string) =>
  path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)

export function parseListeners(output: string): Listener[] {
  const found: Listener[] = []
  let pid = 0
  let name = ''
  for (const line of output.split('\n')) {
    const value = line.slice(1)
    if (line[0] === 'p') pid = Number(value)
    else if (line[0] === 'c') name = value
    else if (line[0] === 'n') {
      const match = /^(\*|127\.0\.0\.1|\[::1?\]):(\d+)$/.exec(value)
      if (!match || !pid) continue
      const host = match[1] === '[::1]' || match[1] === '127.0.0.1' ? match[1] : 'localhost'
      found.push({ pid, name, port: Number(match[2]), host })
    }
  }
  return found
}

export function parseCwds(output: string) {
  const cwds = new Map<number, string>()
  let pid = 0
  for (const line of output.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1))
    else if (line[0] === 'n' && pid) cwds.set(pid, line.slice(1))
  }
  return cwds
}

type Root = { path: string; project: KnownProject; worktree?: string }

const WORKTREES_MS = 30_000
const worktreeLists = new Map<string, { at: number; output: Promise<string | null> }>()

/** La página se refresca cada 5 s: sin esto lanzaría un git por proyecto en cada lectura. */
function worktreeList(path: string, run: CommandRun) {
  const command = ['git', 'worktree', 'list', '--porcelain', '-z']
  if (run !== runCommand) return run(command, path)
  const known = worktreeLists.get(path)
  if (known && Date.now() - known.at < WORKTREES_MS) return known.output
  const output = run(command, path)
  worktreeLists.set(path, { at: Date.now(), output })
  return output
}

async function projectRoots(projects: KnownProject[], run: CommandRun): Promise<Root[]> {
  const roots: Root[] = projects.map((project) => ({ path: real(project.root), project }))
  const linked = await Promise.all(
    roots.map(async ({ path, project }) => {
      const output = await worktreeList(path, run)
      const [main, ...others] = (output ?? '')
        .split('\0')
        .filter((field) => field.startsWith('worktree '))
        .map((field) => real(field.slice('worktree '.length)))
      // Desde un worktree o una subcarpeta, los demás árboles del repo no son de este proyecto.
      if (main !== path) return []
      return others.map((other) => ({ path: other, project, worktree: basename(other) }))
    }),
  )
  return [...roots, ...linked.flat()]
}

/** La ruta más larga gana; a igual ruta, la carpeta registrada antes que el worktree de otro. */
function ownerOf(cwd: string, roots: Root[]) {
  let best: Root | undefined
  for (const root of roots)
    if (within(cwd, root.path) && root.path.length > (best?.path.length ?? -1)) best = root
  return best
}

const loopback = (url: URL) =>
  url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)

async function readCapped(response: Response, limit: number) {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size > limit) {
      await reader.cancel().catch(() => {})
      break
    }
  }
  return Buffer.concat(chunks)
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (text: string) =>
  text.replace(/&(#x?[\da-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return entities[name.toLowerCase()] ?? whole
    const code = Number(name[1]?.toLowerCase() === 'x' ? `0${name.slice(1)}` : name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

const attribute = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return match ? decode(match[1] ?? match[2] ?? match[3] ?? '') : null
}

async function fetchIcon(href: string | null, page: URL, signal: AbortSignal) {
  try {
    if (href?.startsWith('data:'))
      return href.startsWith('data:image/') && href.length <= ICON_BYTES ? href : null
    const url = new URL(href || '/favicon.ico', page)
    if (url.origin !== page.origin) return null
    const response = await fetch(url, { redirect: 'manual', signal })
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    if (!response.ok || !type.startsWith('image/')) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const bytes = await readCapped(response, ICON_BYTES)
    if (!bytes.length || bytes.length > ICON_BYTES) return null
    return `data:${type};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

/** Título e icono de una página HTML en loopback; `null` si no hay una página que mostrar. */
export async function probePage(address: string): Promise<Page | null> {
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  try {
    let url = new URL(address)
    for (let hop = 0; hop < 4; hop++) {
      const response = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: { accept: 'text/html' },
      })
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel().catch(() => {})
        const { port } = url
        url = new URL(location, url)
        // Otro puerto puede ser de un proceso ajeno.
        if (!loopback(url) || url.port !== port) return null
        continue
      }
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      if (type !== 'text/html') {
        await response.body?.cancel().catch(() => {})
        return null
      }
      const html = (await readCapped(response, PAGE_BYTES)).subarray(0, PAGE_BYTES).toString()
      // Un proxy de preview (de cualquier dashboard) enseña la página de otro puerto.
      if (html.includes('__orchestosUpstream') || html.includes('/__orchestos/picker.js'))
        return null
      const title = /<title[^>]*>([^<]*)<\/title/i.exec(html)?.[1] ?? ''
      const link = (html.match(/<link\b[^>]*>/gi) ?? []).find((tag) =>
        attribute(tag, 'rel')?.toLowerCase().split(/\s+/).includes('icon'),
      )
      return {
        title: decode(title).replace(/\s+/g, ' ').trim().slice(0, 120),
        icon: await fetchIcon(link ? attribute(link, 'href') : null, url, signal),
      }
    }
    return null
  } catch {
    return null
  }
}

function cachedPage(key: string, address: string, now: number) {
  for (const [other, entry] of cache) if (now - entry.at >= CACHE_MS) cache.delete(other)
  let entry = cache.get(key)
  if (!entry) {
    entry = { at: now, page: probePage(address) }
    cache.set(key, entry)
  }
  return entry.page
}

type Found = Omit<Site, 'title' | 'icon' | 'url'> & {
  projectId: string
  pid: number
  addresses: string[]
  url: string
}

export async function localSites(projectId: string, deps: LocalSitesDeps): Promise<LocalSites> {
  const run = deps.run ?? runCommand
  const platform = deps.platform ?? process.platform
  const uid = deps.uid ?? process.getuid?.()
  const self = deps.selfPid ?? process.pid
  const roots = await projectRoots(deps.projects, run)

  let listeners: Listener[] = []
  let cwds = new Map<number, string>()
  if (platform !== 'win32' && uid !== undefined) {
    const listed = await run([
      'lsof',
      '-a',
      '-u',
      String(uid),
      '-nP',
      '-iTCP',
      '-sTCP:LISTEN',
      '-F',
      'pcn',
    ])
    listeners = parseListeners(listed ?? '')
    const pids = [...new Set(listeners.map((entry) => entry.pid))]
    if (pids.length)
      cwds = parseCwds(
        (await run(['lsof', '-a', '-p', pids.join(','), '-d', 'cwd', '-F', 'pn'])) ?? '',
      )
  }

  const found = new Map<number, Found>()
  const add = (
    port: number,
    listener: Listener | undefined,
    project: KnownProject,
    root: Root | undefined,
    url?: string,
  ) => {
    const own = project.id === projectId
    const worktree = root?.worktree
    const host = listener?.host ?? 'localhost'
    found.set(port, {
      projectId: project.id,
      project: project.name,
      port,
      pid: listener?.pid ?? 0,
      url: url ?? `http://${host === '127.0.0.1' ? host : 'localhost'}:${port}/`,
      addresses: [url ?? `http://${host}:${port}/`],
      detail: own
        ? (worktree ?? listener?.name ?? basename(project.root))
        : [project.name, worktree].filter(Boolean).join(' · '),
    })
  }

  for (const server of deps.devServers) {
    const project = deps.projects.find((entry) => entry.id === server.project)
    if (!project) continue
    const listener = listeners.find((entry) => entry.port === server.port && entry.pid !== self)
    const cwd = listener && cwds.get(listener.pid)
    const root = cwd ? ownerOf(real(cwd), roots) : undefined
    add(
      server.port,
      listener,
      project,
      root?.project.id === project.id ? root : undefined,
      server.url,
    )
  }
  for (const listener of listeners) {
    if (listener.pid === self || found.has(listener.port)) continue
    const cwd = cwds.get(listener.pid)
    const root = cwd ? ownerOf(real(cwd), roots) : undefined
    if (root) add(listener.port, listener, root.project, root)
  }

  const queue = [...found.values()].sort((a, b) => a.port - b.port)
  const pages: (Page | null)[] = queue.map(() => null)
  let next = 0
  const now = deps.now?.() ?? Date.now()
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < queue.length) {
        const index = next++
        const entry = queue[index] as Found
        for (const address of entry.addresses) {
          // Sin pid no se nota un reinicio en el mismo puerto.
          pages[index] = await (entry.pid
            ? cachedPage(`${entry.pid}:${address}`, address, now)
            : probePage(address))
          if (pages[index]) break
        }
      }
    }),
  )

  const result: LocalSites = {
    label: deps.projects.find((entry) => entry.id === projectId)?.name ?? '',
    own: [],
    others: [],
  }
  const current = roots.find((root) => root.project.id === projectId && !root.worktree)
  if (current) {
    const branch = (await run(['git', 'branch', '--show-current'], current.path))?.trim()
    if (branch) result.label = branch
  }
  queue.forEach((entry, index) => {
    const page = pages[index]
    if (!page) return
    const { url, port, detail, project } = entry
    const site: Site = { url, port, detail, project, ...page }
    ;(entry.projectId === projectId ? result.own : result.others).push(site)
  })
  return result
}

export function resetLocalSitesCache() {
  cache.clear()
}
