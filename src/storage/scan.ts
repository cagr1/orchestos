import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'

export const DAY = 86_400_000
export const SESSION_AGES = [7, 30, 90] as const
export interface StorageOptions {
  home?: string
  orchestosHome?: string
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
  const parts = relative(root, path).split(sep)
  const name = basename(path)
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

export function walkStorage(
  root: string,
  deadline: number,
  visit: (path: string, stat: NonNullable<ReturnType<typeof safeStat>>) => void,
) {
  const walk = (path: string) => {
    if (Date.now() > deadline) throw new Error('Storage scan timed out')
    const stat = safeStat(path, root)
    if (!stat) return
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) walk(join(path, name))
    } else visit(path, stat)
  }
  // A linked root is never traversed or offered for deletion.
  const stat = safeStat(root, root)
  if (stat?.isDirectory() && !stat.isSymbolicLink()) walk(root)
}

export const CLEANABLE_CATEGORIES = new Set([
  'codex-old-versions',
  'codex-cache',
  'codex-sessions',
  'codex-images',
  'claude-sessions',
  'orchestos-nightly',
  'orchestos-chat-cache',
  'orchestos-chat-sessions',
])

export function scanStorage(options: StorageOptions = {}): {
  snapshot: StorageSnapshot
  candidates: StorageFile[]
} {
  const { home, orchestos } = storageRoots(options)
  const now = options.now ?? Date.now()
  const age = options.olderThanDays ?? 30
  if (!SESSION_AGES.includes(age as 7 | 30 | 90)) throw new Error('Invalid session age')
  const deadline = Date.now() + (options.timeoutMs ?? 5000)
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
  ]
  for (const [id, label, roots, defs] of definitions) {
    if (!roots.some((root) => safeStat(root, root)?.isDirectory())) continue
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
      walkStorage(root, deadline, (path, stat) => {
        const rel = relative(root, path).split(sep).join('/')
        let category = `${id}-other`
        if (id === 'opencode') category = 'opencode'
        if (id === 'codex') {
          if (/^packages\/[^/]+\/releases\/[^/]+(?:\/|$)/.test(rel)) category = 'codex-old-versions'
          else if (rel.startsWith('cache/')) category = 'codex-cache'
          else if (rel.startsWith('sessions/') && old(stat.mtimeMs)) category = 'codex-sessions'
          else if (rel.startsWith('generated_images/')) category = 'codex-images'
        }
        if (
          id === 'claude' &&
          /^projects\/[^/]+\/(?:[^/]+\.jsonl|[^/]+\/.+)$/.test(rel) &&
          old(stat.mtimeMs)
        )
          category = 'claude-sessions'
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
        const protectedPath =
          protectedStoragePath(path, root, stat.mtimeMs, now) ||
          currentTargets.some((target) => path === target || path.startsWith(`${target}${sep}`)) ||
          /\/current$/.test(path)
        if (protectedPath && CLEANABLE_CATEGORIES.has(category)) category = `${id}-other`
        const row = categories.find((row) => row.id === category)
        if (!row) throw new Error('Unknown storage category')
        row.bytes += stat.size
        row.files++
        if (row.reclaimable)
          candidates.push({
            path,
            root,
            bytes: stat.size,
            mtimeMs: stat.mtimeMs,
            ino: stat.ino,
            dev: stat.dev,
            category,
          })
      })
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
