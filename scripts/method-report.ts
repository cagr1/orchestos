/**
 * PROC.7 — números del método por mes. Solo lectura: git, gh y dos registros JSONL.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import {
  type ClosureStatus,
  citedReceipts,
  classifyClosure,
  countsAsProduct,
  isProductPath,
} from './closure-gate.ts'
import { CLOSURE_DIFF_ARGS, closedPlanEntries, closedSegment } from './plan-gate.ts'

export type Run = (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

export interface ClosureDate {
  id: string
  date: string
  sha: string
}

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

export interface EscapeCase {
  month: string | null
  item: string | null
  sha: string
  days: number | null
  found: string
  why: string
}

interface Rate {
  count: number
  per10: number | null
}

export interface MonthRow {
  month: string
  partial: boolean
  closures: number
  escapes14: Rate
  escapesTotal: Rate
  /** Arreglos sin ítem causante claro, por mes del arreglo: el margen de la cifra. */
  unattributed: number
  ciRed: { percent: number; failures: number; runs: number } | null
  redelegations: { specs: number; repeated: number } | null
}

export interface Report {
  since: string
  months: MonthRow[]
  cases: EscapeCase[]
  unattributed: EscapeCase[]
  unclassified: string[]
  productClosures: { item: string; sha: string; status: ClosureStatus; detail: string }[]
}

const DAY = 86_400_000
const PRODUCT_SINCE = '2026-12-23'
const EXECUTOR_ROLES = new Set(['mecanico', 'criterio', 'criterio-alt'])

/** Lee `git log --reverse -p -U0 --format=%x00%H %cI`: cada `[x]` añadido, también al mover o reabrir. */
function addedClosures(log: string): ClosureDate[] {
  const added: ClosureDate[] = []
  let sha = ''
  let date = ''
  for (const line of log.split('\n')) {
    if (line.startsWith('\0')) {
      ;[sha = '', date = ''] = line.slice(1).split(' ')
      continue
    }
    const id = line.match(/^\+[ \t]*- \[x\] \*\*([A-Za-z0-9][A-Za-z0-9.'-]*) — /)?.[1]
    if (id) added.push({ id, date, sha })
  }
  return added
}

/** Gana el primer `[x]` de cada ID. */
export function parseClosures(log: string): ClosureDate[] {
  const found = new Map<string, ClosureDate>()
  for (const closure of addedClosures(log))
    if (!found.has(closure.id)) found.set(closure.id, closure)
  return [...found.values()]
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

function trailer(body: string, name: string): string | null {
  return body.match(new RegExp(`^${name}:[ \\t]*(\\S.*)$`, 'm'))?.[1]?.trim() ?? null
}

interface Fix extends Omit<EscapeRecord, 'sha'> {
  sha: string
  date: string | null
}

/** El trailer gana sobre el jsonl para el mismo commit. */
function mergeFixes(records: EscapeRecord[], commits: Commit[]): Fix[] {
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

function compare(a: EscapeCase, b: EscapeCase): number {
  const key = (value: EscapeCase) => `${value.month ?? ''}\0${value.item ?? ''}\0${value.sha}`
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
}

export function attributeEscapes(
  closures: ClosureDate[],
  records: EscapeRecord[],
  commits: Commit[],
  since: string,
): { cases: EscapeCase[]; unattributed: EscapeCase[]; within14: Set<string> } {
  const closed = new Map(closures.map((closure) => [closure.id, closure]))
  const cases = new Map<string, EscapeCase>()
  const within14 = new Set<string>()
  const unattributed: EscapeCase[] = []
  const ordered = mergeFixes(records, commits).sort(
    (a, b) => Date.parse(a.date ?? '') - Date.parse(b.date ?? '') || a.sha.localeCompare(b.sha),
  )
  for (const { escape: kind, item, sha, date, found, why } of ordered) {
    if (kind === 'no') continue
    const closure = item ? closed.get(item) : undefined
    const elapsed = closure && date ? Date.parse(date) - Date.parse(closure.date) : 0
    // Un arreglo anterior al cierre no se escapó de él.
    if (kind !== 'si' || !closure || !date || elapsed < 0) {
      if (!date || date.slice(0, 7) >= since)
        unattributed.push({ month: date?.slice(0, 7) ?? null, item, sha, days: null, found, why })
      continue
    }
    const month = closure.date.slice(0, 7)
    if (month < since) continue
    if (elapsed <= 14 * DAY) within14.add(closure.id)
    if (!cases.has(closure.id))
      cases.set(closure.id, {
        month,
        item: closure.id,
        sha,
        days: Math.floor(elapsed / DAY),
        found,
        why,
      })
  }
  return {
    cases: [...cases.values()].sort(compare),
    unattributed: unattributed.sort(compare),
    within14,
  }
}

export function unclassifiedFixes(
  records: EscapeRecord[],
  commits: Commit[],
  since: string,
): string[] {
  return commits
    .filter(
      ({ sha, date, subject, body }) =>
        date.slice(0, 7) >= since &&
        /^(?:(?:fix|revert)(?:\([^)]*\))?!?:|Revert )/.test(subject) &&
        !trailer(body, 'Reabre') &&
        !records.some((record) => sha.startsWith(record.sha)),
    )
    .map(({ sha }) => sha.slice(0, 8))
    .sort()
}

export function redelegationsByMonth(
  log: string,
): Map<string, { specs: number; repeated: number }> {
  const months = new Map<string, Map<string, number>>()
  for (const line of log.split('\n')) {
    let entry: { at?: string; role?: string; spec?: string; repo?: string }
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const { at, role, spec, repo } = entry
    if (!at || !role || !spec || !repo?.includes('orchestos') || !EXECUTOR_ROLES.has(role)) continue
    const month = at.slice(0, 7)
    const key = basename(spec)
      .replace(/\.md$/, '')
      .replace(/-r\d+$/, '')
    const specs = months.get(month) ?? new Map<string, number>()
    specs.set(key, (specs.get(key) ?? 0) + 1)
    months.set(month, specs)
  }
  return new Map(
    [...months].map(([month, specs]) => [
      month,
      { specs: specs.size, repeated: [...specs.values()].filter((sent) => sent > 1).length },
    ]),
  )
}

function monthsBetween(since: string, now: Date): string[] {
  const months: string[] = []
  let [year = 0, month = 0] = since.split('-').map(Number)
  const last = now.toISOString().slice(0, 7)
  for (;;) {
    const value = `${year}-${String(month).padStart(2, '0')}`
    if (value > last) return months
    months.push(value)
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
}

function lastDay(month: string): Date {
  const [year = 0, number = 0] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 0))
}

async function ciRed(run: Run, month: string): Promise<MonthRow['ciRed']> {
  try {
    const range = `${month}-01..${lastDay(month).toISOString().slice(0, 10)}`
    const result = await run([
      'gh',
      'run',
      'list',
      '--workflow',
      'CI',
      '--branch',
      'master',
      '--limit',
      '1000',
      '--created',
      range,
      '--json',
      'conclusion,headSha',
    ])
    if (result.exitCode !== 0) return null
    const rows = JSON.parse(result.stdout) as { conclusion: string }[]
    const failures = rows.filter(({ conclusion }) => conclusion === 'failure').length
    const runs = failures + rows.filter(({ conclusion }) => conclusion === 'success').length
    return runs ? { percent: Math.round((failures * 1000) / runs) / 10, failures, runs } : null
  } catch {
    return null
  }
}

async function output(run: Run, args: string[]): Promise<string> {
  const result = await run(['git', '-c', 'core.quotePath=false', ...args])
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} falló`)
  return result.stdout
}

/** Los cierres de un commit, con las mismas reglas que closure-gate aplica al índice. */
async function commitClosures(run: Run, sha: string): Promise<Report['productClosures']> {
  const entries = (await output(run, ['show', '--format=', '--name-status', '--no-renames', sha]))
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t') as [string, string])
  let hasProduct = false
  for (const [status, path] of entries) {
    if (!isProductPath(path)) continue
    const diff = await output(run, ['show', '--format=', '--no-renames', '-U0', sha, '--', path])
    hasProduct = countsAsProduct(status === 'A', diff)
    if (hasProduct) break
  }
  if (!hasProduct) return []
  const changed = new Set(entries.flatMap(([status, path]) => (status === 'D' ? [] : [path])))
  const blobs = new Map<string, string | null>()
  const load = async (path: string): Promise<string | null> => {
    if (!blobs.has(path)) {
      const result = await run(['git', 'show', `${sha}:${path}`])
      blobs.set(path, result.exitCode === 0 ? result.stdout : null)
    }
    return blobs.get(path) ?? null
  }
  const diff = await output(run, ['show', '--format=', sha, ...CLOSURE_DIFF_ARGS])
  const verdicts: Report['productClosures'] = []
  for (const [id, { path, line }] of closedPlanEntries(diff)) {
    const closure = closedSegment((await load(path)) ?? '', line, id, path)
    const linked = closure.evidenceHref ? await load(closure.evidenceHref.split('#')[0] ?? '') : ''
    for (const cited of citedReceipts(`${closure.text}\n${linked ?? ''}`)) await load(cited)
    const verdict = classifyClosure(closure, (blob) => blobs.get(blob) ?? null, changed)
    verdicts.push({
      item: id,
      sha: sha.slice(0, 8),
      status: verdict.status,
      detail: verdict.detail,
    })
  }
  return verdicts
}

export async function buildReport(options: {
  run: Run
  since: string
  now: Date
  escapes: string
  delegateLog: string | null
}): Promise<Report> {
  const { run, since, now } = options
  const [closureLog, commitLog] = await Promise.all([
    output(run, [
      'log',
      '--reverse',
      '-p',
      '-U0',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--format=%x00%H %cI',
      '--',
      'PLAN.md',
      'docs/done',
    ]),
    output(run, ['log', '--format=%x00%H%x1f%cI%x1f%s%x1f%B']),
  ])
  const closures = parseClosures(closureLog)
  const records = parseEscapes(options.escapes)
  const commits = parseCommits(commitLog)
  const { cases, unattributed, within14 } = attributeEscapes(closures, records, commits, since)
  const redelegations = redelegationsByMonth(options.delegateLog ?? '')
  const months = await Promise.all(
    monthsBetween(since, now).map(async (month): Promise<MonthRow> => {
      const count = closures.filter(({ date }) => date.startsWith(month)).length
      const escaped = cases.filter((value) => value.month === month)
      const rate = (value: number): Rate => ({
        count: value,
        per10: count ? Math.round((value * 100) / count) / 10 : null,
      })
      return {
        month,
        partial: now.getTime() < lastDay(month).getTime() + 15 * DAY,
        closures: count,
        escapes14: rate(escaped.filter(({ item }) => item && within14.has(item)).length),
        escapesTotal: rate(escaped.length),
        unattributed: unattributed.filter((value) => value.month === month).length,
        ciRed: await ciRed(run, month),
        redelegations: redelegations.get(month) ?? null,
      }
    }),
  )
  const productClosures: Report['productClosures'] = []
  const closingCommits = new Set(
    addedClosures(closureLog)
      .filter(({ date }) => date.slice(0, 10) >= PRODUCT_SINCE)
      .map(({ sha }) => sha),
  )
  for (const sha of closingCommits) productClosures.push(...(await commitClosures(run, sha)))
  productClosures.sort((a, b) => a.item.localeCompare(b.item) || a.sha.localeCompare(b.sha))
  return {
    since,
    months,
    cases,
    unattributed,
    unclassified: unclassifiedFixes(records, commits, since),
    productClosures,
  }
}

export function formatReport(report: Report): string {
  const rate = ({ count, per10 }: Rate) => (per10 === null ? 'sin dato' : `${per10} (${count})`)
  const caseLine = (value: EscapeCase) =>
    `- ${value.month ? `${value.month} ` : ''}${value.item ?? 'sin ítem'} ${value.sha}` +
    `${value.days === null ? '' : ` +${value.days}d`} · ${value.found} · ${value.why}`
  const counts = (status: ClosureStatus) =>
    report.productClosures.filter((value) => value.status === status).length
  return [
    '| Mes | Cierres | Escapes ≤14d /10 | Escapes total /10 | Dudosos | CI rojo | Re-delegados |',
    '|---|---|---|---|---|---|---|',
    ...report.months.map(
      (row) =>
        `| ${row.month}${row.partial ? ' parcial' : ''} | ${row.closures} | ${rate(row.escapes14)} | ` +
        `${rate(row.escapesTotal)} | ${row.unattributed} | ` +
        `${row.ciRed ? `${row.ciRed.percent}% (${row.ciRed.failures}/${row.ciRed.runs})` : 'sin dato'} | ` +
        `${row.redelegations ? `${row.redelegations.repeated}/${row.redelegations.specs}` : 'sin dato'} |`,
    ),
    '',
    'Casos',
    ...report.cases.map(caseLine),
    '',
    'Sin atribuir',
    ...report.unattributed.map(caseLine),
    '',
    `Cierres con código de producto desde ${PRODUCT_SINCE}: ${counts('visto')} visto, ` +
      `${counts('declarado')} declarado, ${counts('sin evidencia')} sin evidencia`,
    ...report.productClosures.map(
      (value) => `- ${value.item} ${value.sha} · ${value.status} · ${value.detail}`,
    ),
    '',
    `${report.unclassified.length} arreglos sin clasificar: ${report.unclassified.join(' ')}`.trim(),
  ].join('\n')
}

function spawnRun(cwd: string): Run {
  return async (args) => {
    const child = Bun.spawn(args, { cwd, env: process.env, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, exitCode }
  }
}

function readIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null
}

if (import.meta.main) {
  const args = Bun.argv.slice(2)
  const sinceIndex = args.indexOf('--since')
  const since = sinceIndex >= 0 ? (args[sinceIndex + 1] ?? '') : '2026-11'
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(since)) {
    console.error('usage: bun run method:report [--since AAAA-MM] [--json]')
    process.exit(2)
  }
  const root = process.cwd()
  const report = await buildReport({
    run: spawnRun(root),
    since,
    now: new Date(),
    escapes: readIfExists(join(root, 'docs/method-escapes.jsonl')) ?? '',
    delegateLog: readIfExists(
      process.env.DELEGATE_LOG || join(homedir(), '.local/state/agent-method/delegate.jsonl'),
    ),
  })
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report))
}
