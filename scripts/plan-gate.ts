import type { Database } from 'bun:sqlite'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix } from 'node:path'
import { findUnparsedPlanItemLines, parsePlanFeatureStatus } from './plan-status.ts'
import { configureWorktreePlanHome } from './plan-worktree-home.ts'

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { encoding: 'utf8', cwd, maxBuffer: 256 * 1024 * 1024 })
}

function stagedBlob(path: string, cwd?: string): string {
  const mode = git(['ls-files', '-s', '--', path], cwd).trim().split(/\s+/)[0]
  if (!mode || mode === '120000')
    throw new Error(`Evidence ${path}: staged path is not a regular blob`)
  return git(['show', `:${path}`], cwd)
}

function sectionFor(text: string, path: string, anchor: string): string {
  const marker = `<a id="${anchor}"></a>`
  const first = text.indexOf(marker)
  if (first === -1) throw new Error(`Evidence ${path}#${anchor}: anchor is absent`)
  if (text.indexOf(marker, first + marker.length) !== -1)
    throw new Error(`Evidence ${path}#${anchor}: anchor is duplicated`)
  const next = text.indexOf('<a id="', first + marker.length)
  return text.slice(first, next === -1 ? text.length : next)
}

/**
 * Resolves `→ [evidencia](docs/done/x.md#anchor)` to that section's text, reading the
 * STAGED blob (never the working tree). `cwd` defaults to `process.cwd()` for the
 * pre-commit hook's own use; `check-live-gate.ts` passes an explicit fixture root in tests.
 */
export function evidenceSectionFromIndex(
  href: string,
  cwd?: string,
  read: (path: string) => string = (path) => stagedBlob(path, cwd),
): { path: string; section: string } {
  const split = href.indexOf('#')
  if (split <= 0 || split === href.length - 1)
    throw new Error(`Evidence link must include file and anchor: ${href}`)
  const path = href.slice(0, split)
  const anchor = href.slice(split + 1)
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    !path.startsWith('docs/done/') ||
    posix.normalize(path) !== path ||
    path.split('/').includes('..') ||
    /^[a-z][a-z0-9+.-]*:/i.test(path)
  )
    throw new Error(`Evidence link must stay under docs/done/: ${href}`)
  return { path, section: sectionFor(read(path), path, anchor) }
}

function sectionAtHead(path: string, anchor: string, cwd?: string): string {
  try {
    return sectionFor(git(['show', `HEAD:${path}`], cwd), path, anchor)
  } catch {
    return ''
  }
}

function specExistsAtHead(path: string, cwd?: string): boolean {
  try {
    git(['cat-file', '-e', `HEAD:${path}`], cwd)
    return true
  } catch {
    return false
  }
}

function specExistsInIndex(path: string, cwd?: string): boolean {
  try {
    git(['ls-files', '--error-unmatch', '--', path], cwd)
    return true
  } catch {
    return false
  }
}

function specExistedInHistory(path: string, cwd?: string): boolean {
  const history = git(
    ['log', '--all', '--full-history', '--format=', '--name-only', '--', path],
    cwd,
  )
  return history.split('\n').some((entry) => entry === path)
}

function isValidSpecReference(spec: string, id: string, cwd?: string): boolean {
  const own = `docs/specs/${id}.md`
  if (spec === own) return true
  return (
    spec.startsWith('docs/specs/') &&
    spec.endsWith('.md') &&
    !specExistsAtHead(spec, cwd) &&
    specExistedInHistory(spec, cwd)
  )
}

function checkSegmentStatuses(db: Database): void {
  const segments = db
    .query<{ text: string; item_id: string | null }, []>(
      "SELECT text, item_id FROM plan_doc_segments WHERE doc = 'PLAN.md' AND kind = 'item' ORDER BY position",
    )
    .all()
  for (const segment of segments) {
    if (!segment.item_id || !segment.text) throw new Error('Item segment has no item_id or text')
    const parsed = parsePlanFeatureStatus(segment.text)
    if (parsed.length !== 1)
      throw new Error(`Could not parse exactly one item segment: ${segment.item_id}`)
    const parsedItem = parsed[0]
    if (!parsedItem) throw new Error(`Could not parse item segment: ${segment.item_id}`)
    const status = db
      .query<{ status: string }, string>('SELECT status FROM plan_items WHERE id = ?')
      .get(segment.item_id)
    if (!status) throw new Error(`Item segment has no plan_items row: ${segment.item_id}`)
    if (parsedItem.status !== status.status)
      throw new Error(
        `Status mismatch for ${segment.item_id}: segment=${parsedItem.status}, DB=${status.status}`,
      )
  }
}

export function closedLinesInPlan(plan: string): string[] {
  return plan.split('\n').flatMap((line, index) => {
    const closed = line.match(/^[ \t]*- \[x\](?=\s|$)(?: \*\*([A-Za-z0-9][A-Za-z0-9.'-]*) — )?/)
    return closed ? [closed[1] ?? `línea ${index + 1}`] : []
  })
}

export function closedPlanEntries(diff: string): Map<string, { path: string; line: number }> {
  const deletedOpen = new Set<string>()
  const addedOpen = new Set<string>()
  const addedDone = new Map<string, { path: string; line: number }>()
  let oldPlan = false
  let archive = ''
  let line: number | null = null
  for (const entry of diff.split('\n')) {
    if (entry.startsWith('diff --git ')) {
      oldPlan = false
      archive = ''
      line = null
    } else if (entry.startsWith('@@ ')) {
      line = Number(entry.match(/^@@ -\d+(?:,\d+)? \+(\d+)/)?.[1])
    } else if (line === null) {
      if (entry === '--- a/PLAN.md') oldPlan = true
      archive = entry.match(/^\+\+\+ b\/(docs\/done\/[^/]+\.md)\t?$/)?.[1] ?? archive
    } else {
      const item = entry.match(/^([+-])[ \t]*- \[([ x])\] \*\*([A-Za-z0-9][A-Za-z0-9.'-]*) — /)
      const [, sign, mark, id] = item ?? []
      if (id && oldPlan && sign === '-' && mark === ' ') deletedOpen.add(id)
      if (id && oldPlan && sign === '+' && mark === ' ') addedOpen.add(id)
      if (id && archive && sign === '+' && mark === 'x') addedDone.set(id, { path: archive, line })
      if (entry.startsWith('+') || entry.startsWith(' ')) line += 1
    }
  }
  return new Map([...addedDone].filter(([id]) => deletedOpen.has(id) && !addedOpen.has(id)))
}

export function closedPlanItemIds(diff: string): string[] {
  return [...closedPlanEntries(diff).keys()]
}

export interface Closure {
  id: string
  text: string
  evidenceHref: string | null
}

const ITEM_LINE = /^[ \t]*- \[[ x]\] \*\*[A-Za-z0-9][A-Za-z0-9.'-]* — /

/** El ítem acaba en el siguiente ítem, hijo incluido, o en texto de igual o menor sangría: no hereda la evidencia de un hijo. */
export function closedSegment(content: string, line: number, id: string, path: string): Closure {
  const [first = '', ...rest] = content.split('\n').slice(line - 1)
  const opening = first.match(/^([ \t]*)- \[x\] \*\*([A-Za-z0-9][A-Za-z0-9.'-]*) — /)
  if (opening?.[2] !== id) throw new Error(`Closed item ${id} is missing from staged ${path}`)
  const indent = opening[1]?.length ?? 0
  const end = rest.findIndex(
    (next) => ITEM_LINE.test(next) || (next.trim() !== '' && next.search(/\S/) <= indent),
  )
  const body = rest.slice(0, end === -1 ? rest.length : end)
  const text = `${[first, ...body].join('\n').trimEnd()}\n`
  return { id, text, evidenceHref: first.match(/→ \[evidencia\]\(([^)]+)\)/)?.[1] ?? null }
}

/** Argumentos comunes a `git diff` y `git show` para que `closedPlanEntries` lea el resultado. */
export const CLOSURE_DIFF_ARGS = [
  '--no-renames',
  '--no-ext-diff',
  '--no-color',
  '--no-textconv',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '-U0',
  '--',
  'PLAN.md',
  ':(glob)docs/done/*.md',
]

export function stagedClosures(cwd?: string): Closure[] {
  const diff = git(['-c', 'core.quotePath=false', 'diff', '--cached', ...CLOSURE_DIFF_ARGS], cwd)
  return [...closedPlanEntries(diff)].map(([id, { path, line }]) =>
    closedSegment(stagedBlob(path, cwd), line, id, path),
  )
}

export function parentsWithAllChildrenDone(
  plan: string,
  head: string,
): { parent: string; children: string[] }[] {
  const items = parsePlanFeatureStatus(plan)
  const previous = parsePlanFeatureStatus(head)
  return items
    .filter((item) => item.status === 'open')
    .flatMap(({ id: parent }) => {
      const isChild = ({ id }: { id: string }) =>
        (id.startsWith(`${parent}.`) && /^\d+$/.test(id.slice(parent.length + 1))) ||
        (id.startsWith(parent) && /^[a-z]$/.test(id.slice(parent.length)))
      const children = previous.filter(isChild).map((item) => item.id)
      const hasCurrentChild = items.some(isChild)
      return children.length > 0 && !hasCurrentChild ? [{ parent, children }] : []
    })
}

function checkClosedLines(): void {
  const ids = closedLinesInPlan(git(['show', ':PLAN.md']))
  if (ids.length)
    throw new Error(
      `PLAN.md guarda solo lo abierto: poda ${ids.join(', ')} y llévalos a docs/done/bloque-<P>.md`,
    )
}

export function checkProvenance(): void {
  const stagedPlan = git(['show', ':PLAN.md'])
  const unparsed = findUnparsedPlanItemLines(stagedPlan)
  if (unparsed.length > 0)
    throw new Error(
      'PLAN.md: ítem sin título parseable (el título debe abrir y cerrar ** en la misma línea):\n' +
        unparsed.map(({ line, text }) => `  línea ${line}: ${text.slice(0, 100)}`).join('\n'),
    )
  const closed = stagedClosures()
  if (closed.length === 0) return
  const deletedSpecs = new Set(
    git(['diff', '--cached', '--diff-filter=D', '--name-only']).split('\n').filter(Boolean),
  )
  for (const { id, text, evidenceHref } of closed) {
    if (/^[ \t]+Sin delegación:\s+\S/m.test(text)) continue
    const declaration = text.match(/^[ \t]+Ejecutado por: .+?· Spec: (docs\/specs\/[^\s`)]+\.md)/m)
    if (!evidenceHref && !/^[ \t]+Ejecutado por:/m.test(text))
      throw new Error(`Procedencia ${id}: la entrada de docs/done/ debe añadir Ejecutado por:`)
    const referencedSpec = declaration?.[1]
    const ownSpecDeleted = deletedSpecs.has(`docs/specs/${id}.md`)
    const ownSpec = `docs/specs/${id}.md`
    const sharedSpec =
      referencedSpec && referencedSpec !== ownSpec && isValidSpecReference(referencedSpec, id)
    const neverCommittedSpec =
      referencedSpec === ownSpec &&
      !specExistsAtHead(ownSpec) &&
      !specExistsInIndex(ownSpec) &&
      !existsSync(ownSpec)
    if (!ownSpecDeleted && !sharedSpec && !neverCommittedSpec)
      throw new Error(
        `Procedencia ${id}: commit must delete docs/specs/${id}.md, or the spec must be deleted from disk if it was never committed (or use Sin delegación: <motivo>)`,
      )
    if (evidenceHref) {
      const hrefSplit = evidenceHref.indexOf('#')
      const { path, section } = evidenceSectionFromIndex(evidenceHref)
      const anchor = evidenceHref.slice(hrefSplit + 1)
      const declarationInEvidence = section.match(
        /^Ejecutado por: .+ · Spec: (docs\/specs\/\S+\.md)$/m,
      )
      const evidenceSpec = declarationInEvidence?.[1]
      if (!evidenceSpec || !isValidSpecReference(evidenceSpec, id))
        throw new Error(
          `Procedencia ${id}: evidence section must declare its executor and exact spec`,
        )
      if (
        evidenceSpec === `docs/specs/${id}.md` &&
        sectionAtHead(path, anchor).includes(declarationInEvidence[0])
      )
        throw new Error(
          `Procedencia ${id}: executor declaration must be added in this evidence section`,
        )
    }
  }
}

if (import.meta.main) {
  const fail = (error: unknown) => {
    console.error(`✗ plan gate: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  try {
    checkClosedLines()
    if (Bun.argv.includes('--closed-only')) {
      // Sin await: closure-gate importa este módulo y esperarlo aquí no terminaría nunca.
      import('./closure-gate.ts').then(({ main }) => process.exit(main()), fail)
    } else {
      await checkPlan()
    }
  } catch (error) {
    fail(error)
  }

  async function checkPlan(): Promise<void> {
    configureWorktreePlanHome()
    const { runMigrations } = await import('../src/db/migrate.ts')
    const { db } = await import('../src/db/sqlite.ts')
    runMigrations()
    checkSegmentStatuses(db)
    checkProvenance()
    const stagedPlan = git(['show', ':PLAN.md'])
    for (const { parent, children } of parentsWithAllChildrenDone(
      stagedPlan,
      git(['show', 'HEAD:PLAN.md']),
    ))
      console.warn(
        `⚠ plan gate: ${parent} abierto con todos sus hijos podados (${children.join(', ')}): cerrar el padre`,
      )
  }
}
