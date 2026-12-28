/** Los arreglos y los fallos que se escaparon de un cierre: `docs/method-escapes.jsonl` y los trailers `Reabre:`. */

export interface Commit {
  sha: string
  date: string
  subject: string
  body: string
}

export interface EscapeRecord {
  sha: string
  escape: 'si' | 'no' | 'duda'
  item: string | null
  found: string
  why: string
}

/** Lee `git log --format=%x00%H%x1f%cI%x1f%s%x1f%B`. */
export function parseCommits(log: string): Commit[] {
  return log
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [sha = '', date = '', subject = '', ...body] = entry.split('\x1f')
      return { sha, date, subject, body: body.join('\x1f') }
    })
}

export function parseEscapes(jsonl: string): EscapeRecord[] {
  return jsonl
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as EscapeRecord)
}

export function trailer(body: string, name: string): string | null {
  return body.match(new RegExp(`^${name}:[ \\t]*(\\S.*)$`, 'm'))?.[1]?.trim() ?? null
}

interface Fix extends Omit<EscapeRecord, 'sha'> {
  sha: string
  date: string | null
}

/** El trailer gana sobre el jsonl para el mismo commit. */
export function mergeFixes(records: EscapeRecord[], commits: Commit[]): Fix[] {
  const pending = new Map(records.map((record) => [record.sha, record]))
  const fixes: Fix[] = []
  for (const commit of commits) {
    const record = records.find(({ sha }) => commit.sha.startsWith(sha))
    if (record) pending.delete(record.sha)
    const reopened = trailer(commit.body, 'Reabre')
    const sha = commit.sha.slice(0, 8)
    if (!reopened) {
      if (record) fixes.push({ ...record, sha, date: commit.date })
      continue
    }
    const found = trailer(commit.body, 'Encontrado por') ?? record?.found ?? 'sin dato'
    const base = { sha, date: commit.date, found, why: commit.subject }
    if (reopened.toLowerCase() === 'no') {
      fixes.push({ ...base, escape: 'no', item: null })
      continue
    }
    for (const part of reopened.split(',')) {
      const item = part.trim().split(/\s+/)[0]?.replace(/\.$/, '')
      if (item) fixes.push({ ...base, escape: 'si', item })
    }
  }
  for (const record of pending.values()) fixes.push({ ...record, date: null })
  return fixes
}
