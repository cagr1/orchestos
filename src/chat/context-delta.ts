import { execFileSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import {
  renderDeltaChanged,
  renderDeltaFilesRedone,
  renderDeltaFilesUndone,
  renderDeltaGitChanges,
  renderDeltaGitCommits,
  renderDeltaLastTurn,
  renderDeltaRemoved,
} from '../prompts/gen-text.ts'

/**
 * USO.96 — lo que cambió desde el último turno, en vez de reenviar el system entero al retomar una sesión.
 * Común a Claude y Codex: ambos lo ponen dentro de `<orchestos-context-update>`.
 */
export interface ContextSnapshot {
  system: string
  head: string | null
  at: string
  worktree?: WorktreeEntries | null
}

export type WorktreeEntries = Record<string, string>

export interface GitProbe {
  head(cwd: string): string | null
  /** `git log <from>..HEAD --oneline`, más reciente primero. */
  commitsSince(cwd: string, from: string): string[]
  worktree(cwd: string): WorktreeEntries | null
  /** `git log -<limit> --oneline -- <paths>`, más reciente primero. */
  recentCommits(cwd: string, paths: readonly string[], limit: number): string[]
}

const MAX_COMMITS = 10
const MAX_WORKTREE_ENTRIES = 2_000
const MAX_WORKTREE_LINES = 20
const MAX_DISPLAY_PATH = 300
const TRUNCATED = '\0truncated'

export interface GitState {
  head: string | null
  commits: string[]
  worktree?: WorktreeEntries | null
  worktreeChanges: string[]
}

const STATUS_RECORDS = {
  '1': /^1 ([.MTADRCU]{2})(?: [^ ]+){6} ([\s\S]+)$/,
  '2': /^2 ([.MTADRCU]{2})(?: [^ ]+){7} ([\s\S]+)$/,
  u: /^u ([.MTADRCU]{2})(?: [^ ]+){8} ([\s\S]+)$/,
}

function parseStatus(output: string) {
  const records = output.split('\0')
  if (records.pop() !== '') return null
  const entries = new Map<string, { xy: string; origin?: string }>()
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    if (!record) return null
    if (record.startsWith('? ') && record.length > 2) {
      const path = record.slice(2)
      if (!entries.has(path)) entries.set(path, { xy: '??' })
      continue
    }
    const type = record[0]
    if (type !== '1' && type !== '2' && type !== 'u') return null
    const [, xy, path] = STATUS_RECORDS[type].exec(record) ?? []
    if (!xy || !path) return null
    const origin = type === '2' ? records[++index] : undefined
    if (type === '2' && !origin) return null
    entries.set(path, { xy, origin })
  }
  return entries
}

function fileStamp(path: string): string {
  try {
    const { size, mtimeMs } = lstatSync(path)
    return `${size}:${mtimeMs}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

export const systemGitProbe: GitProbe = {
  head(cwd) {
    try {
      return (
        execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd,
          encoding: 'utf8',
          stdio: 'pipe',
        }).trim() || null
      )
    } catch {
      return null
    }
  },
  commitsSince(cwd, from) {
    try {
      return execFileSync('git', ['log', `${from}..HEAD`, '--oneline'], {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
      })
        .split('\n')
        .filter(Boolean)
    } catch {
      return []
    }
  },
  recentCommits(cwd, paths, limit) {
    if (paths.length === 0) return []
    try {
      return execFileSync('git', ['log', `-${limit}`, '--oneline', '--', ...paths], {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
      })
        .split('\n')
        .filter(Boolean)
    } catch {
      return []
    }
  },
  worktree(cwd) {
    try {
      const options = {
        cwd,
        encoding: 'utf8',
        stdio: 'pipe',
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      } as const
      const root = execFileSync('git', ['rev-parse', '--show-toplevel'], options).replace(
        /\r?\n$/,
        '',
      )
      const output = execFileSync(
        'git',
        ['status', '--porcelain=v2', '-z', '--untracked-files=normal', '--renames'],
        options,
      )
      const entries = parseStatus(output)
      if (!entries) return null
      const worktree: WorktreeEntries = Object.create(null)
      const sorted = [...entries].sort(([left], [right]) => {
        if (left === right) return 0
        return left < right ? -1 : 1
      })
      for (const [path, entry] of sorted.slice(0, MAX_WORKTREE_ENTRIES)) {
        worktree[path] = `${entry.xy}\0${entry.origin ?? ''}\0${fileStamp(join(root, path))}`
      }
      if (entries.size > MAX_WORKTREE_ENTRIES) worktree[TRUNCATED] = String(entries.size)
      return worktree
    } catch {
      return null
    }
  },
}

function commitsAfter(
  probe: GitProbe,
  cwd: string,
  head: string,
  previousHead: string | null | undefined,
): string[] {
  if (!previousHead || head === previousHead) return []
  const commits = probe.commitsSince(cwd, previousHead)
  if (commits.length) return commits
  // Sin commits nuevos y otro HEAD: reset, rebase o checkout; el modelo debe saber que la historia cambió.
  return [
    `HEAD moved from ${previousHead.slice(0, 8)} to ${head.slice(0, 8)} (reset, rebase or checkout)`,
  ]
}

function displayPath(path: string): string {
  const displayed = JSON.stringify(path).slice(1, -1)
  return displayed.length > MAX_DISPLAY_PATH
    ? `${displayed.slice(0, MAX_DISPLAY_PATH - 1)}…`
    : displayed
}

function worktreeLine(path: string, current: string, previous: string | undefined): string {
  const [xy = '', origin] = current.split('\0')
  const name = displayPath(path)
  if (previous?.slice(0, 2) === xy) return `changed again: ${name}`
  if (xy.includes('R') && origin) return `renamed: ${displayPath(origin)} -> ${name}`
  if (xy === '??' || xy.includes('A')) return `added: ${name}`
  if (xy.includes('D')) return `deleted: ${name}`
  if (xy[1] === '.' && xy[0] !== '.') return `staged: ${name}`
  return `modified: ${name}`
}

function worktreeDelta(
  previous: WorktreeEntries | null | undefined,
  current: WorktreeEntries | null,
): string[] {
  if (!previous) return []
  if (!current) return ['uncommitted changes: unknown (git status failed)']
  const beforePaths = Object.keys(previous)
    .filter((path) => path !== TRUNCATED)
    .sort()
  const afterPaths = Object.keys(current)
    .filter((path) => path !== TRUNCATED)
    .sort()
  const beforeLimit = Object.hasOwn(previous, TRUNCATED) ? beforePaths.at(-1) : undefined
  const afterLimit = Object.hasOwn(current, TRUNCATED) ? afterPaths.at(-1) : undefined
  const paths = new Set([...beforePaths, ...afterPaths])
  const changes: string[] = []
  for (const path of [...paths].sort()) {
    const before = Object.hasOwn(previous, path) ? previous[path] : undefined
    const after = Object.hasOwn(current, path) ? current[path] : undefined
    if (after === before) continue
    // A path beyond a truncated snapshot's cutoff may still have been dirty.
    if (after === undefined) {
      if (afterLimit === undefined || path <= afterLimit)
        changes.push(`now clean: ${displayPath(path)}`)
    } else if (before !== undefined || beforeLimit === undefined || path <= beforeLimit) {
      changes.push(worktreeLine(path, after, before))
    }
  }
  if (changes.length <= MAX_WORKTREE_LINES) return changes
  return [...changes.slice(0, MAX_WORKTREE_LINES), `+${changes.length - MAX_WORKTREE_LINES} more`]
}

export function gitState(probe: GitProbe, cwd: string, previous: ContextSnapshot | null): GitState {
  const head = probe.head(cwd)
  if (!head) return { head, commits: [], worktree: undefined, worktreeChanges: [] }
  const worktree = probe.worktree(cwd)
  return {
    head,
    commits: commitsAfter(probe, cwd, head, previous?.head),
    worktree,
    worktreeChanges: worktreeDelta(previous?.worktree, worktree),
  }
}

// Un encabezado empieza tras una línea en blanco (o tras un contenedor `Project state:`): `## …` o palabras con
// mayúscula inicial seguidas de ` (` o `:` (`Tasks (`, `Memory (`, `Project docs (`, `Important:`).
const HEADER = /^(## .+|[A-Z][A-Za-z ]*(?: \(|:).*)$/
const CONTAINER = /^[A-Z][A-Za-z ]*:$/

function sectionKey(header: string): string {
  if (header.startsWith('## ')) return header.slice(3).trim()
  return (header.split(/ \(|:/, 1)[0] ?? header).trim()
}

export function splitSections(system: string): Map<string, string> {
  const lines = system.replace(/^Now:.*$/gm, '').split('\n')
  let current = { key: '(intro)', lines: [] as string[] }
  const sections = [current]
  let previous = ''
  for (const line of lines) {
    const startsSection = (previous.trim() === '' || CONTAINER.test(previous)) && HEADER.test(line)
    if (startsSection) {
      current = { key: sectionKey(line), lines: [line] }
      sections.push(current)
    } else current.lines.push(line)
    previous = line
  }
  const out = new Map<string, string>()
  for (const section of sections) {
    const text = section.lines.join('\n').trim()
    if (!text) continue
    let key = section.key
    for (let n = 2; out.has(key); n++) key = `${section.key} #${n}`
    out.set(key, text)
  }
  return out
}

function elapsed(fromIso: string, toIso: string): string {
  const ms = Date.parse(toIso) - Date.parse(fromIso)
  if (!Number.isFinite(ms) || ms < 60_000) return 'under 1 min ago'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

type GitChanges = Pick<GitState, 'commits' | 'worktreeChanges'>

export function gitDelta(next: GitChanges): string {
  const out: string[] = []
  if (next.commits.length) {
    out.push(renderDeltaGitCommits())
    for (const commit of next.commits.slice(0, MAX_COMMITS)) out.push(`  ${commit}`)
    if (next.commits.length > MAX_COMMITS) out.push(`  +${next.commits.length - MAX_COMMITS} more`)
  }
  if (next.worktreeChanges.length) {
    out.push(renderDeltaGitChanges())
    for (const change of next.worktreeChanges) out.push(`  ${change}`)
  }
  return out.join('\n')
}

export interface FileNotice {
  action: 'undo' | 'redo'
  paths: string[]
}

const MAX_NOTICE_PATHS = 20

/** USO.74.2 — Undo/Redo del usuario: va con el siguiente mensaje, igual para cualquier motor. */
export function fileNoticeUpdate(notices: readonly FileNotice[]): string {
  if (!notices.length) return ''
  const lines = notices.map(({ action, paths }) => {
    const shown = paths.slice(0, MAX_NOTICE_PATHS).map(displayPath)
    if (paths.length > MAX_NOTICE_PATHS) shown.push(`+${paths.length - MAX_NOTICE_PATHS} more`)
    const render = action === 'undo' ? renderDeltaFilesUndone : renderDeltaFilesRedone
    return render(shown.join(', '))
  })
  return `<orchestos-context-update>\n${lines.join('\n')}\n</orchestos-context-update>\n\n`
}

export function contextDelta(
  prev: ContextSnapshot | null,
  next: ContextSnapshot & GitChanges,
): string {
  if (!prev) return next.system
  const out = [renderDeltaLastTurn(elapsed(prev.at, next.at))]
  const git = gitDelta(next)
  if (git) out.push(git)
  const before = splitSections(prev.system)
  const after = splitSections(next.system)
  const changed = [...after].filter(([key, text]) => before.get(key) !== text)
  const removed = [...before.keys()].filter((key) => !after.has(key))
  if (changed.length || removed.length) {
    out.push('', renderDeltaChanged())
    for (const [, text] of changed) out.push('', text)
    if (removed.length) out.push('', ...removed.map((key) => renderDeltaRemoved(key)))
  }
  return out.join('\n')
}
