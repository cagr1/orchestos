import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
  win32,
} from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'

export const DAY = 86_400_000
export const SESSION_AGES = [7, 30, 90] as const
export const ORCHESTOS_TEMP_PREFIXES = [
  'orchestos-',
  'writer-lock-',
  'no-repo-',
  'vis3-',
  'met11-live-',
  'met13-',
  'uso72',
  'ui-gate',
  'uso64-test-',
]
export interface StorageOptions {
  home?: string
  orchestosHome?: string
  tmpRoot?: string
  now?: number
  olderThanDays?: number
  timeoutMs?: number
}
export interface StorageCategory {
  id: string
  label: string
  bytes: number
  files: number
  reclaimable: boolean
  preselected: boolean
  note?: string
}
export interface StorageTool {
  id: string
  label: string
  bytes: number
  categories: StorageCategory[]
}
export interface StorageSnapshot {
  totalBytes: number
  reclaimableBytes: number
  tools: StorageTool[]
}
export interface StorageFile {
  path: string
  root: string
  bytes: number
  mtimeMs: number
  ino: number
  dev: number
  category: string
  kind?: 'file' | 'dir'
}
export function storageRoots(options: StorageOptions = {}) {
  return {
    home: resolve(options.home ?? homedir()),
    orchestos: resolve(options.orchestosHome ?? orchestosDir()),
  }
}

// Check every ancestor too: lstat on just the leaf would still follow a linked parent.
export function safeStat(path: string, root: string) {
  const rel = relative(root, path)
  if (rel.startsWith(`..${sep}`) || rel === '..' || rel.startsWith(sep)) return null
  try {
    const absolute = resolve(path)
    const base = parse(absolute).root
    const parts = relative(base, absolute).split(sep).filter(Boolean)
    let current = base
    for (const part of parts.slice(0, -1)) {
      current = join(current, part)
      const stat = lstatSync(current)
      if (!stat.isDirectory() || stat.isSymbolicLink()) return null
    }
    return lstatSync(path)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    throw error
  }
}

export function protectedStoragePath(path: string, root: string, mtimeMs: number, now: number) {
  // Lower-cased: Windows file names are case-insensitive, so `Memory/` or `.JSONL` must match too.
  const parts = relative(root, path).toLowerCase().split(sep)
  const name = basename(path).toLowerCase()
  return (
    parts.includes('memory') ||
    parts.some((part, i) => part === 'nightly' && parts[i + 1] === 'worktree') ||
    name === 'auth.json' ||
    /\.sqlite/.test(name) ||
    /^settings.*\.json$/.test(name) ||
    name === 'config.toml' ||
    (name.endsWith('.jsonl') && now - mtimeMs < 600_000)
  )
}

function hasAnyFile(dir: string, root: string): boolean {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = safeStat(path, root)
    if (!stat) continue
    if (!stat.isDirectory() || hasAnyFile(path, root)) return true
  }
  return false
}

export function walkStorage(
  root: string,
  deadline: number,
  visit: (path: string, stat: NonNullable<ReturnType<typeof safeStat>>) => void,
  visitEmptyDir?: (path: string, stat: NonNullable<ReturnType<typeof safeStat>>) => void,
) {
  const walk = (path: string) => {
    if (Date.now() > deadline) throw new Error('Storage scan timed out')
    const stat = safeStat(path, root)
    if (!stat) return
    if (stat.isDirectory()) {
      const names = readdirSync(path)
      if (names.length === 0 && path !== root) visitEmptyDir?.(path, stat)
      for (const name of names) walk(join(path, name))
    } else visit(path, stat)
  }
  // A linked root is never traversed or offered for deletion.
  const stat = safeStat(root, root)
  if (stat?.isDirectory() && !stat.isSymbolicLink()) walk(root)
}

function walkTempEntry(
  path: string,
  stat: NonNullable<ReturnType<typeof safeStat>>,
  deadline: number,
  visit: (path: string, stat: NonNullable<ReturnType<typeof safeStat>>, kind?: 'dir') => void,
) {
  const names = readdirSync(path)
  if (names.length === 0) visit(path, stat, 'dir')
  for (const name of names) {
    if (Date.now() > deadline) throw new Error('Storage scan timed out')
    const child = join(path, name)
    let info: ReturnType<typeof lstatSync>
    try {
      info = lstatSync(child)
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      continue
    }
    if (info.isDirectory()) walkTempEntry(child, info, deadline, visit)
    else visit(child, info)
  }
}

// Session folders whose project lives in a temp dir are test leftovers; a missing folder outside
// temp is a moved or deleted project whose history the user may still want.
export function orphanKind(
  cwd: string,
  tmpRoots: string[],
  platform = process.platform,
): 'test' | 'missing' | null {
  const windows = platform === 'win32'
  const path = existsSync(cwd) ? realpathSync(cwd) : cwd
  const under = (base: string) => {
    const rel = windows
      ? win32.relative(base.toLowerCase(), path.toLowerCase())
      : relative(base, path)
    return windows
      ? rel !== '..' && !rel.startsWith('..\\') && !win32.isAbsolute(rel)
      : rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
  }
  // A missing cwd keeps its literal path (/tmp/x) while the root resolves (/private/tmp): check both.
  const inside = (root: string) => under(root) || (existsSync(root) && under(realpathSync(root)))
  if (tmpRoots.some(inside)) return 'test'
  return existsSync(cwd) ? null : 'missing'
}

/** Un worktree de tarea ya borrado no se puede reanudar: su hilo caduca por edad, no es historia del usuario. */
function sessionOrphanKind(cwd: string, tmpRoots: string[]) {
  const kind = orphanKind(cwd, tmpRoots)
  return kind === 'missing' && /[\\/]\.orchestos[\\/]worktrees[\\/]/.test(cwd) ? null : kind
}

export function isOrphanCwd(cwd: string, tmpRoot: string, platform = process.platform) {
  return orphanKind(cwd, [tmpRoot], platform) !== null
}

const cwdSchema = z.string().min(1)
const codexMetaSchema = z.object({
  type: z.literal('session_meta'),
  payload: z.object({ cwd: cwdSchema }),
})

function readSessionHeader(path: string, firstLine: boolean, deadline: number) {
  const chunks: Buffer[] = []
  const buffer = Buffer.allocUnsafe(64 * 1024)
  const fd = openSync(path, 'r')
  try {
    do {
      if (Date.now() > deadline) throw new Error('Storage scan timed out')
      const size = readSync(fd, buffer, 0, buffer.length, null)
      if (!size) break
      const chunk = buffer.subarray(0, size)
      const newline = firstLine ? chunk.indexOf(10) : -1
      chunks.push(Buffer.from(newline === -1 ? chunk : chunk.subarray(0, newline)))
      if (newline !== -1) break
    } while (firstLine)
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

export function readSessionCwd(path: string, codex: boolean, deadline: number) {
  try {
    const header = readSessionHeader(path, codex, deadline)
    if (codex) {
      const parsed = parseJson(codexMetaSchema, header)
      return parsed.ok ? parsed.data.payload.cwd : undefined
    }
    const match = header.match(/"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/)
    if (match?.[1]) {
      const parsed = parseJson(cwdSchema, match[1])
      return parsed.ok ? parsed.data : undefined
    }
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error
  }
}

export function claudeProjectCwd(project: string, root: string, deadline: number) {
  for (const name of readdirSync(project)) {
    if (Date.now() > deadline) throw new Error('Storage scan timed out')
    if (!name.endsWith('.jsonl')) continue
    const path = join(project, name)
    if (!safeStat(path, root)?.isFile()) continue
    const cwd = readSessionCwd(path, false, deadline)
    if (cwd) return cwd
  }
}

export const CLEANABLE_CATEGORIES = new Set([
  'codex-old-versions',
  'codex-cache',
  'codex-sessions',
  'codex-orphans',
  'codex-missing',
  'codex-images',
  'claude-sessions',
  'claude-orphans',
  'claude-missing',
  'orchestos-nightly',
  'orchestos-chat-cache',
  'orchestos-chat-sessions',
  'temp-orchestos',
])

export function scanStorage(options: StorageOptions = {}): {
  snapshot: StorageSnapshot
  candidates: StorageFile[]
} {
  const { home, orchestos } = storageRoots(options)
  const tmpRoot = options.tmpRoot ? resolve(options.tmpRoot) : realpathSync(tmpdir())
  const tmpRoots = [
    tmpRoot,
    ...(options.tmpRoot || process.platform === 'win32' ? [] : ['/tmp', '/private/tmp']),
  ]
  const now = options.now ?? Date.now()
  const age = options.olderThanDays ?? 30
  if (!SESSION_AGES.includes(age as 7 | 30 | 90)) throw new Error('Invalid session age')
  const storageDeadline = Date.now() + (options.timeoutMs ?? 5000)
  const candidates: StorageFile[] = []
  const tools: StorageTool[] = []
  const old = (mtime: number) => now - mtime > age * DAY
  const definitions: [string, string, string[], [string, string, boolean][]][] = [
    [
      'codex',
      'Codex',
      [join(home, '.codex')],
      [
        ['codex-old-versions', 'Old versions', true],
        ['codex-cache', 'Cache', true],
        ['codex-sessions', 'Sessions', false],
        ['codex-orphans', 'Test projects', true],
        ['codex-missing', 'Missing folders', false],
        ['codex-images', 'Images', false],
        ['codex-other', 'Other', false],
      ],
    ],
    [
      'claude',
      'Claude',
      [join(home, '.claude')],
      [
        ['claude-sessions', 'Sessions', false],
        ['claude-orphans', 'Test projects', true],
        ['claude-missing', 'Missing folders', false],
        ['claude-other', 'Other', false],
      ],
    ],
    [
      'opencode',
      'OpenCode',
      [join(home, '.local/share/opencode'), join(home, '.cache/opencode')],
      [['opencode', 'Other', false]],
    ],
    [
      'orchestos',
      'OrchestOS',
      [orchestos],
      [
        ['orchestos-nightly', 'Nightly runs', true],
        ['orchestos-chat-cache', 'Cache', true],
        ['orchestos-chat-sessions', 'Sessions', false],
        ['orchestos-other', 'Other', false],
      ],
    ],
    ['temp', 'Temp', [tmpRoot], [['temp-orchestos', 'OrchestOS leftovers', true]]],
  ]
  for (const [id, label, roots, defs] of definitions) {
    if (!roots.some((root) => safeStat(root, root)?.isDirectory())) continue
    const deadline = id === 'temp' ? Date.now() + (options.timeoutMs ?? 15_000) : storageDeadline
    const categories: StorageCategory[] = defs.map(([id, label, preselected]) => ({
      id,
      label,
      preselected,
      bytes: 0,
      files: 0,
      reclaimable: CLEANABLE_CATEGORIES.has(id),
    }))
    if (id === 'claude') {
      let days = 30
      const settings = join(home, '.claude/settings.json')
      if (safeStat(settings, join(home, '.claude'))?.isFile()) {
        try {
          const parsed = parseJson(
            z.object({ cleanupPeriodDays: z.number() }).passthrough(),
            readFileSync(settings, 'utf8'),
          )
          const value = parsed.ok ? parsed.data.cleanupPeriodDays : undefined
          if (typeof value === 'number' && Number.isFinite(value) && value >= 0) days = value
        } catch {
          /* Malformed settings use Claude's default. */
        }
      }
      const other = categories.find((category) => category.id === 'claude-other')
      if (other) other.note = `Auto-clean after ${days} days`
    }
    for (const root of roots) {
      // Resolve current lexically from readlink; never follow it during traversal.
      const currentTargets: string[] = []
      const claudeOrphans = new Map<string, 'test' | 'missing' | null>()
      if (id === 'codex') {
        const packages = join(root, 'packages')
        if (safeStat(packages, root)?.isDirectory()) {
          for (const pkg of readdirSync(packages)) {
            const current = join(packages, pkg, 'current')
            const stat = safeStat(current, root)
            if (stat?.isSymbolicLink())
              currentTargets.push(resolve(dirname(current), readlinkSync(current)))
            else if (stat?.isDirectory()) currentTargets.push(current)
          }
        }
      }
      const visit = (
        path: string,
        stat: NonNullable<ReturnType<typeof safeStat>>,
        kind?: 'dir',
      ) => {
        const rel = relative(root, path).split(sep).join('/')
        let category = `${id}-other`
        if (id === 'opencode') category = 'opencode'
        if (id === 'codex') {
          if (/^packages\/[^/]+\/releases\/[^/]+(?:\/|$)/.test(rel)) category = 'codex-old-versions'
          else if (rel.startsWith('cache/')) category = 'codex-cache'
          else if (rel.startsWith('sessions/')) {
            const cwd =
              rel.endsWith('.jsonl') && stat.isFile()
                ? readSessionCwd(path, true, deadline)
                : undefined
            const orphan = cwd ? sessionOrphanKind(cwd, tmpRoots) : null
            if (orphan) category = orphan === 'test' ? 'codex-orphans' : 'codex-missing'
            else if (old(stat.mtimeMs)) category = 'codex-sessions'
          } else if (rel.startsWith('generated_images/')) category = 'codex-images'
        }
        const claudeProject = id === 'claude' && rel.match(/^projects\/([^/]+)\/./)?.[1]
        if (claudeProject) {
          const project = join(root, 'projects', claudeProject)
          if (!claudeOrphans.has(project)) {
            const cwd = claudeProjectCwd(project, root, deadline)
            // A project folder holding no file at all (only empty dirs) has nothing to lose.
            claudeOrphans.set(
              project,
              cwd ? sessionOrphanKind(cwd, tmpRoots) : hasAnyFile(project, root) ? null : 'test',
            )
          }
          const orphan = claudeOrphans.get(project)
          if (orphan) category = orphan === 'test' ? 'claude-orphans' : 'claude-missing'
          else if (/^projects\/[^/]+\/(?:[^/]+\.jsonl|[^/]+\/.+)$/.test(rel) && old(stat.mtimeMs))
            category = 'claude-sessions'
        }
        if (id === 'orchestos') {
          const nightly = rel.match(/^nightly\/(\d{4}-\d{2}-\d{2})\//)
          if (nightly && now - Date.parse(`${nightly[1]}T00:00:00Z`) > 7 * DAY)
            category = 'orchestos-nightly'
          else if (rel.startsWith('general-chat/cache/')) category = 'orchestos-chat-cache'
          else if (
            (rel.startsWith('general-chat/sessions/') ||
              /^general-chat\/claude\/projects\/[^/]+\/[^/]+\.jsonl$/.test(rel)) &&
            old(stat.mtimeMs)
          )
            category = 'orchestos-chat-sessions'
        }
        // Only test-project folders offer empty dirs; an empty `memory` dir has nothing to protect.
        if (kind === 'dir' && id === 'claude' && category !== 'claude-orphans') return
        const protectedPath =
          (kind !== 'dir' && protectedStoragePath(path, root, stat.mtimeMs, now)) ||
          currentTargets.some((target) => path === target || path.startsWith(`${target}${sep}`)) ||
          /\/current$/.test(path)
        if (id === 'temp') {
          if (protectedPath) return
          category = 'temp-orchestos'
        } else if (protectedPath && CLEANABLE_CATEGORIES.has(category)) category = `${id}-other`
        const row = categories.find((row) => row.id === category)
        if (!row) throw new Error('Unknown storage category')
        const bytes = kind === 'dir' ? 0 : stat.size
        row.bytes += bytes
        row.files++
        if (row.reclaimable)
          candidates.push({
            path,
            root,
            bytes,
            mtimeMs: stat.mtimeMs,
            ino: stat.ino,
            dev: stat.dev,
            category,
            ...(kind ? { kind } : {}),
          })
      }
      if (id === 'temp') {
        for (const name of readdirSync(root)) {
          if (Date.now() > deadline) throw new Error('Storage scan timed out')
          if (!ORCHESTOS_TEMP_PREFIXES.some((prefix) => name.startsWith(prefix))) continue
          const path = join(root, name)
          const stat = safeStat(path, root)
          if (!stat || now - stat.mtimeMs <= DAY) continue
          if (stat.isDirectory()) walkTempEntry(path, stat, deadline, visit)
          else visit(path, stat)
        }
      } else
        walkStorage(
          root,
          deadline,
          visit,
          id === 'claude' ? (path, stat) => visit(path, stat, 'dir') : undefined,
        )
    }
    tools.push({
      id,
      label,
      categories,
      bytes: categories.reduce((sum, row) => sum + row.bytes, 0),
    })
  }
  return {
    snapshot: {
      tools,
      totalBytes: tools.reduce((sum, tool) => sum + tool.bytes, 0),
      reclaimableBytes: candidates.reduce((sum, file) => sum + file.bytes, 0),
    },
    candidates,
  }
}
