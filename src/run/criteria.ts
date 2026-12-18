import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Check, Criterion, CriterionKind, WebCriterion } from '../tasks/schema.ts'
import { isJudgedCriterion } from '../tasks/schema.ts'
import type { CheckResult } from './checks.ts'
import { PathPolicyError, resolveProjectPath } from './path-policy.ts'

type Executable = Exclude<Criterion, string>
type Of<K extends CriterionKind> = Extract<Executable, { kind: K }>

export interface ResolvedCriterion {
  /** Posición (desde 1) en `acceptance_criteria`: es el número de las líneas `CRITERION n`. */
  index: number
  kind: CriterionKind
  text: string
  target: string
  pass: boolean
  source: 'check' | 'browser'
  detail: string
  verifierFailure?: string
}

/** Cmd del resultado sintético con que un criterio `file` fallido entra por el camino de check fallido. */
export const FILE_CRITERIA_CMD = 'criteria:file'

// El destino entre comillas es opcional: un selector `dom` multilínea no cierra la comilla en esta línea.
const WEB_LINE = /^CRITERION (\d+) (PASS|FAIL) (file|command|http|dom) (?:"([^"\n]*)")?/

export function criterionTarget(criterion: Executable): string {
  switch (criterion.kind) {
    case 'file':
      return criterion.path
    case 'http':
      return criterion.path ?? '/'
    case 'command':
      return criterion.cmd
    case 'dom':
      return criterion.selector
    default:
      return criterion.text
  }
}

/** Una línea por criterio; la misma forma la escriben `verify-web` y el harness. */
export function criterionLine(
  index: number,
  pass: boolean,
  kind: CriterionKind,
  target: string,
  detail?: string,
): string {
  return `CRITERION ${index} ${pass ? 'PASS' : 'FAIL'} ${kind} "${target}"${detail ? `: ${detail}` : ''}`
}

/** Los que juzga el LLM: `visual`, `judgment` y los strings legados. */
export function judgedCriteria(criteria: Criterion[] | undefined) {
  return (criteria ?? []).filter(isJudgedCriterion)
}

function indexed<K extends CriterionKind>(
  criteria: Criterion[] | undefined,
  kind: K,
): Array<{ index: number; criterion: Of<K> }> {
  return (criteria ?? []).flatMap((criterion, i) =>
    typeof criterion !== 'string' && criterion.kind === kind
      ? [{ index: i + 1, criterion: criterion as Of<K> }]
      : [],
  )
}

export function webCriteria(
  criteria: Criterion[] | undefined,
  pages?: string[],
): Array<{ index: number; criterion: WebCriterion }> {
  return withDefaultWebPath(
    [...indexed(criteria, 'http'), ...indexed(criteria, 'dom')].sort((a, b) => a.index - b.index),
    pages,
  )
}

export function withDefaultWebPath(
  criteria: Array<{ index: number; criterion: WebCriterion }>,
  pages?: string[],
): Array<{ index: number; criterion: WebCriterion }> {
  const path = pages?.length === 1 ? pages[0] : undefined
  if (!path || path === '/') return criteria
  return criteria.map((entry) =>
    entry.criterion.path === undefined
      ? { ...entry, criterion: { ...entry.criterion, path } }
      : entry,
  )
}

/** Los `command` se ejecutan como checks del proyecto, sin confianza especial. */
export function commandChecks(criteria: Criterion[] | undefined): Check[] {
  return indexed(criteria, 'command').map(({ criterion }) => ({
    cmd: criterion.cmd,
    ...(criterion.expect_exit !== undefined ? { expect_exit: criterion.expect_exit } : {}),
  }))
}

/** Resumen de la prueba de un criterio ejecutable para el prompt del ejecutor; null si lo juzga el LLM. */
export function criterionProof(criterion: Criterion): string | null {
  if (typeof criterion === 'string') return null
  switch (criterion.kind) {
    case 'file':
      return `checked: ${criterion.path} exists${criterion.contains ? ` and contains "${criterion.contains}"` : ''}`
    case 'command':
      return `checked: ${criterion.cmd} exits ${criterion.expect_exit ?? 0}`
    case 'http':
      return `checked on the served page: ${criterion.path ?? '(task page)'} answers ${criterion.status ?? 200}${criterion.contains ? ` and contains "${criterion.contains}"` : ''}`
    case 'dom':
      return `checked on the served page: ${criterion.selector} visible${criterion.contains ? ` with "${criterion.contains}"` : ''}${criterion.width ? ` at ${criterion.width}px` : ''}`
    default:
      return null
  }
}

export function resolveFileCriteria(
  criteria: Criterion[] | undefined,
  root: string,
): ResolvedCriterion[] {
  return indexed(criteria, 'file').map(({ index, criterion }) => {
    const base = {
      index,
      kind: 'file' as const,
      text: criterion.text,
      target: criterion.path,
      source: 'check' as const,
    }
    try {
      const full = resolveProjectPath(root, criterion.path, 'read')
      if (!existsSync(full)) return { ...base, pass: false, detail: 'file not found' }
      if (!criterion.contains) return { ...base, pass: true, detail: 'file exists' }
      if (!statSync(full).isFile()) return { ...base, pass: false, detail: 'not a file' }
      return readFileSync(full, 'utf8').includes(criterion.contains)
        ? { ...base, pass: true, detail: `contains "${criterion.contains}"` }
        : { ...base, pass: false, detail: `text not found: "${criterion.contains}"` }
    } catch (error) {
      return {
        ...base,
        pass: false,
        detail: error instanceof Error ? error.message : String(error),
        ...(error instanceof PathPolicyError ? { verifierFailure: error.message } : {}),
      }
    }
  })
}

/** Resultado sintético de los `file` fallidos, para que el harness use su camino de check fallido. */
export function fileFailureResult(resolved: ResolvedCriterion[]): CheckResult | null {
  const failed = resolved.filter((r) => r.kind === 'file' && !r.pass)
  if (failed.length === 0) return null
  const verifierFailure = failed.every((r) => r.verifierFailure)
    ? failed.map(describeFailure).join('\n')
    : undefined
  return {
    cmd: FILE_CRITERIA_CMD,
    exitCode: 1,
    stdout: failed.map(describeFailure).join('\n'),
    stderr: '',
    elapsedMs: 0,
    timedOut: false,
    ...(verifierFailure ? { verifierFailure } : {}),
  }
}

export function describeFailure(r: ResolvedCriterion): string {
  return criterionLine(r.index, false, r.kind, r.target, r.detail)
}

// Un rechazo previo al spawn (ruta fuera del proyecto, cwd inválido) también sale como exit 1: sin el
// motivo, el orquestador y el usuario lo leen como un fallo del ejecutor.
function failureReason(stderr: string): string {
  const last = stderr.trim().split('\n').pop()?.trim()
  return last ? ` — ${last.slice(0, 200)}` : ''
}

/**
 * Criterios ejecutables con evidencia: `file` ya resueltos, `command` por el resultado de su check y
 * `http`/`dom` por las líneas `CRITERION` de verify-web. Los que no llegaron a correr no aparecen.
 */
export function resolveCriteria(
  criteria: Criterion[] | undefined,
  fileResolved: ResolvedCriterion[],
  checksResults: CheckResult[],
): ResolvedCriterion[] {
  const resolved = [...fileResolved]
  for (const { index, criterion } of indexed(criteria, 'command')) {
    const result = checksResults.find((r) => r.cmd === criterion.cmd)
    if (!result) continue
    const expected = criterion.expect_exit ?? 0
    const pass = !result.verifierFailure && !result.timedOut && result.exitCode === expected
    resolved.push({
      index,
      kind: 'command',
      text: criterion.text,
      target: criterion.cmd,
      pass,
      source: 'check',
      detail: result.timedOut
        ? `timed out after ${result.elapsedMs}ms`
        : `exit ${result.exitCode}${pass ? '' : `, expected ${expected}${failureReason(result.stderr)}`}`,
    })
  }
  const lines = new Map<number, { line: string; pass: boolean; target?: string }>()
  for (const result of checksResults)
    for (const line of result.stdout.split('\n')) {
      const match = WEB_LINE.exec(line)
      if (match) lines.set(Number(match[1]), { line, pass: match[2] === 'PASS', target: match[4] })
    }
  for (const { index, criterion } of webCriteria(criteria)) {
    const found = lines.get(index)
    if (!found) continue
    const { line, pass } = found
    const target =
      criterion.kind === 'http' && criterion.path === undefined
        ? (found.target ?? '/')
        : criterionTarget(criterion)
    const head = criterionLine(index, pass, criterion.kind, target)
    const detail = line.startsWith(head) ? line.slice(head.length).replace(/^: /, '') : ''
    resolved.push({
      index,
      kind: criterion.kind,
      text: criterion.text,
      target,
      pass,
      source: 'browser',
      detail: detail || (pass ? 'ok' : 'failed'),
    })
  }
  return resolved.sort((a, b) => a.index - b.index)
}

/** Forma persistida en `qa_criteria_json`, junto a los criterios del juez. */
export function persistedCriteria(resolved: ResolvedCriterion[]) {
  return resolved.map(({ text, kind, pass, source, detail }) => ({
    text,
    kind,
    pass,
    evidence: { source, detail },
  }))
}
