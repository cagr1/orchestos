import { execFileSync } from 'node:child_process'

/**
 * USO.96 — lo que cambió desde el último turno, en vez de reenviar el system entero al retomar una sesión.
 * Común a Claude y Codex: ambos lo ponen dentro de `<orchestos-context-update>`.
 */
export interface ContextSnapshot {
  system: string
  head: string | null
  at: string
}

export interface GitProbe {
  head(cwd: string): string | null
  /** `git log <from>..HEAD --oneline`, más reciente primero. */
  commitsSince(cwd: string, from: string): string[]
}

const MAX_COMMITS = 10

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
}

/** HEAD actual y commits desde el head guardado; si git falla o no hay head anterior, sin commits. */
export function gitState(
  probe: GitProbe,
  cwd: string,
  previousHead: string | null | undefined,
): { head: string | null; commits: string[] } {
  const head = probe.head(cwd)
  if (!head || !previousHead || head === previousHead) return { head, commits: [] }
  const commits = probe.commitsSince(cwd, previousHead)
  if (commits.length) return { head, commits }
  // Sin commits nuevos y otro HEAD: reset, rebase o checkout; el modelo debe saber que la historia cambió.
  return {
    head,
    commits: [
      `HEAD moved from ${previousHead.slice(0, 8)} to ${head.slice(0, 8)} (reset, rebase or checkout)`,
    ],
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

export function contextDelta(
  prev: ContextSnapshot | null,
  next: ContextSnapshot & { commits: string[] },
): string {
  if (!prev) return next.system
  const out = [`Last turn: ${elapsed(prev.at, next.at)}`]
  if (next.commits.length) {
    out.push('Git since last turn:')
    for (const commit of next.commits.slice(0, MAX_COMMITS)) out.push(`  ${commit}`)
    if (next.commits.length > MAX_COMMITS) out.push(`  +${next.commits.length - MAX_COMMITS} more`)
  }
  const before = splitSections(prev.system)
  const after = splitSections(next.system)
  const changed = [...after].filter(([key, text]) => before.get(key) !== text)
  const removed = [...before.keys()].filter((key) => !after.has(key))
  if (changed.length || removed.length) {
    out.push('', 'Changed sections (everything else is unchanged):')
    for (const [, text] of changed) out.push('', text)
    if (removed.length) out.push('', ...removed.map((key) => `removed: ${key}`))
  }
  return out.join('\n')
}
