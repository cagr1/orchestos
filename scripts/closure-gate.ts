/**
 * PROC.7 — un ítem con código de producto no se cierra sin comprobante de
 * `gate:evidence` o sin declarar que no se vio en vivo.
 */
import { execFileSync } from 'node:child_process'
import { onlyCommentChanges } from './agent-governance.ts'
import { type Closure, evidenceSectionFromIndex, stagedClosures } from './plan-gate.ts'

export const CLOSURE_GATE_MODE: 'warn' | 'block' = 'block'

export type ClosureStatus = 'visto' | 'declarado' | 'sin evidencia'

export interface ClosureVerdict {
  id: string
  status: ClosureStatus
  detail: string
}

/** Contenido de una ruta en el índice o en un commit; `null` si no existe. */
export type ReadBlob = (path: string) => string | null

const NOT_SEEN = /^[ \t]*(?:[-*+][ \t]+)?No visto en vivo:[ \t]*(\S.*)$/m

export function isProductPath(path: string): boolean {
  return (
    /^(?:src|skills)\//.test(path) && !/\.test\.tsx?$|\/__tests__\/|\/fixtures\/|\.md$/.test(path)
  )
}

/** Un archivo nuevo cuenta aunque solo traiga comentarios. */
export function countsAsProduct(added: boolean, diff: string): boolean {
  return added || !onlyCommentChanges(diff)
}

export function citedReceipts(text: string): string[] {
  return [...text.matchAll(/`([^`\s]+\.json)`/g)].flatMap((match) => (match[1] ? [match[1]] : []))
}

export function classifyClosure(
  closure: Closure,
  read: ReadBlob,
  changed: ReadonlySet<string>,
): ClosureVerdict {
  const problems: string[] = []
  let text = closure.text
  if (closure.evidenceHref) {
    try {
      const { section } = evidenceSectionFromIndex(closure.evidenceHref, undefined, (path) => {
        const content = read(path)
        if (content === null) throw new Error(`Evidence ${path}: missing`)
        return content
      })
      text += `\n${section}`
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  const verdict = (status: ClosureStatus, detail: string) => ({ id: closure.id, status, detail })
  for (const path of citedReceipts(text)) {
    if (!changed.has(path)) {
      problems.push(`${path}: no va en el commit`)
      continue
    }
    try {
      const receipt = JSON.parse(read(path) ?? '')
      if (receipt?.producedBy !== 'gate:evidence')
        problems.push(`${path}: no lo produjo gate:evidence`)
      else if (receipt.exitCode !== 0) problems.push(`${path}: exitCode ${receipt.exitCode}`)
      else return verdict('visto', path)
    } catch {
      problems.push(`${path}: JSON inválido`)
    }
  }
  const declared = text.match(NOT_SEEN)?.[1]
  if (declared) return verdict('declarado', declared.trim())
  return verdict('sin evidencia', problems.join('; ') || 'sin comprobante ni declaración')
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    encoding: 'utf8',
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function stagedReader(root: string): ReadBlob {
  return (path) => {
    const mode = git(root, ['ls-files', '-s', '--', path]).split(/\s+/)[0]
    return mode && mode !== '120000' ? git(root, ['show', `:${path}`]) : null
  }
}

export function closureGate(root: string): { closures: ClosureVerdict[] } {
  const entries = git(root, [
    'diff',
    '--cached',
    '--name-status',
    '--no-renames',
    '--diff-filter=ACMRD',
  ])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t') as [string, string])
  const hasProduct = entries.some(
    ([status, path]) =>
      isProductPath(path) &&
      countsAsProduct(
        status === 'A',
        git(root, ['diff', '--cached', '--no-renames', '--no-ext-diff', '-U0', '--', path]),
      ),
  )
  if (!hasProduct) return { closures: [] }
  const changed = new Set(entries.flatMap(([status, path]) => (status === 'D' ? [] : [path])))
  const read = stagedReader(root)
  return {
    closures: stagedClosures(root).map((closure) => classifyClosure(closure, read, changed)),
  }
}

export function main(root = process.cwd(), mode = configuredMode()): number {
  const missing = closureGate(root).closures.filter(({ status }) => status === 'sin evidencia')
  if (missing.length === 0) return 0
  const mark = mode === 'block' ? '✗' : '⚠'
  for (const { id, detail } of missing) {
    console.error(`${mark} closure gate: ${id} se cierra sin evidencia en vivo (${detail}).`)
    console.error(
      `  Comprobante: bun run gate:evidence -- --label ${id} --out docs/done/evidence/${id}-live.json -- <comando>`,
    )
    console.error('  (cítalo entre backticks en el cierre y añádelo al commit)')
    console.error('  O declara en el ítem: No visto en vivo: <motivo>')
  }
  return mode === 'block' ? 1 : 0
}

function configuredMode(): 'warn' | 'block' {
  const override = process.env.ORCHESTOS_CLOSURE_GATE
  return override === 'warn' || override === 'block' ? override : CLOSURE_GATE_MODE
}

if (import.meta.main) process.exit(main())
