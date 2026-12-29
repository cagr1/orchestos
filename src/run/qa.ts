import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createPatch } from 'diff'
import type { RoleAgent } from '../config/schema.ts'
import {
  harnessText,
  qaCheckLine,
  qaChecksNone,
  qaCriteriaBlock,
  qaDeleted,
  qaFile,
  qaGateBlock,
  qaReport,
  qaScopeBlock,
  qaSystem,
  qaUntouched,
  qaUserContent,
} from '../prompts/run-text.ts'
import userRequestReview from '../prompts/task/user-request-review.md' with { type: 'text' }
import { renderTaskUserRequest } from '../prompts/task-text.ts'
import type { ProviderClient } from '../providers/index.ts'
import { redactSensitive } from '../security/secrets.ts'
import type { SkillDef } from '../skills/registry.ts'
import { buildSections } from '../skills/targets/_shared.ts'
import type { JudgedCriterion, TaskUserRequest } from '../tasks/schema.ts'
import type { CheckResult } from './checks.ts'
import type { FileChange } from './contract.ts'

interface QAEvidence {
  file: string
  excerpt: string
}

export interface QACriterionResult {
  text: string
  kind: JudgedCriterion['kind']
  source: 'judge'
  pass: boolean
  reason?: string
  unverified?: boolean
  evidence?: QAEvidence
  /** What must be seen once it is fixed. */
  done_when?: string
  /** A failed design matter: the user decides it, it is never sent back. */
  design?: true
  /** It exposes access or data, or loses data: it cannot end as a note. */
  serious?: true
  /** Approved by an earlier review and its file did not change. */
  carried?: true
  /** The reviewer's objection to something no criterion covers: a gate or the user's request. */
  outside?: true
}

const OUTSIDE_TEXT = 'Outside the acceptance criteria'
const ASK_OTHER_FAIL =
  '\nIf you reject for something outside the acceptance criteria (a gate or the user\'s request), also add "other_fail": "<what is wrong and where>" to the JSON, plus a top-level "serious": true if it is serious.'

const CHECK_OUTPUT_MAX = 1500
const REPORT_MAX = 4000
const REASON_MAX = 600
const DONE_WHEN_MAX = 300
const UNQUOTED = 'cita no encontrada'

/** The end of both streams within one budget; stderr may take up to half, more if stdout is short. */
function checkOutputTail({ stdout, stderr }: CheckResult): string {
  // Redact first: a cut secret no longer matches its pattern.
  const out = redactSensitive(stdout.trim())
  const err = redactSensitive(stderr.trim())
  const errRoom = Math.max(CHECK_OUTPUT_MAX / 2, CHECK_OUTPUT_MAX - out.length)
  const errTail = err.slice(-errRoom)
  const outTail = out.slice(Math.max(0, out.length - (CHECK_OUTPUT_MAX - errTail.length)))
  return [outTail, errTail].filter(Boolean).join('\n')
}

/** Normalize only quote typography, escaped quotes, and whitespace for R.3 identity checks. */
export function normalizeCriterionText(text: string): string {
  return text
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/\\(["'])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

interface QAVerdict {
  verdict: 'pass' | 'fail'
  reason: string
  invalidResponse?: string
  criteria?: QACriterionResult[]
  /** True when the fail has something objective to send back. */
  returns: boolean
  inputTokens: number
  outputTokens: number
  model: string
  usd?: number | null
}

// Capture full contents of files before writing — used to revert on QA fail.
// Files that don't exist yet are recorded as ABSENT so revert can delete them.
export type ContentSnapshot = Record<
  string,
  { existed: boolean; content: string | Buffer; restore?: boolean }
>

export function snapshotContents(root: string, paths: string[]): ContentSnapshot {
  const snap: ContentSnapshot = {}
  for (const p of paths) {
    const full = join(root, p)
    if (existsSync(full)) {
      snap[p] = { existed: true, content: readFileSync(full) }
    } else {
      snap[p] = { existed: false, content: '' }
    }
  }
  return snap
}

export function restoreContents(root: string, snap: ContentSnapshot): void {
  for (const [p, s] of Object.entries(snap)) {
    if (s.restore === false) continue
    const full = join(root, p)
    if (s.existed) {
      writeFileSync(full, s.content, 'utf-8')
    } else if (existsSync(full)) {
      unlinkSync(full)
    }
  }
}

// v0.12 Bloque C — visor de diff por run (docs/done/design/diff-review-design.md, Decisión 1/3/4).
// Calculado por CONTENIDO (before/after ya en memoria), no por `git diff` — cubre los 3
// engines uniformemente y no depende de que el worktree sobreviva al run. Solo
// 'added'/'modified': el contrato del LLM (enforceContract) nunca borra archivos.
export interface FileDiffEntry {
  path: string
  status: 'added' | 'modified'
  diff: string // unified diff completo (formato `diff`/git) — nunca recortado
}

export function computeFileDiffs(
  before: ContentSnapshot,
  written: FileChange[],
  after: Record<string, string> = {},
): FileDiffEntry[] {
  return written.map((file) => {
    const prior = before[file.path]
    const status: FileDiffEntry['status'] = prior?.existed ? 'modified' : 'added'
    const priorContent = prior?.content ?? ''
    const bytes = Buffer.from(priorContent)
    const binaryBefore = bytes.includes(0) || !Buffer.from(bytes.toString('utf8')).equals(bytes)
    const diff =
      file.binary || binaryBefore
        ? `Binary file ${file.path}: ${prior?.existed ? createHash('sha1').update(bytes).digest('hex') : 'absent'} -> ${after[file.path] ?? 'unknown'}\n`
        : createPatch(file.path, priorContent.toString(), file.content)
    return { path: file.path, status, diff }
  })
}

// Nombre que ninguna ruta relativa de output puede tener (no pisa un archivo real "scope-check").
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif)$/i
export const SCOPE_EVIDENCE_FILE = '<scope-check>'
const NO_SCREENSHOTS = 'no screenshots: visual criterion not checked'

export function uncheckedVisual(text: string): QACriterionResult {
  return {
    text,
    kind: 'visual',
    source: 'judge',
    pass: true,
    unverified: true,
    reason: NO_SCREENSHOTS,
  }
}

export async function runQA(opts: {
  description: string
  user_request?: TaskUserRequest
  output: string[]
  written: FileChange[]
  model: string
  acceptance_criteria?: Array<string | JudgedCriterion>
  screenshots?: readonly string[]
  judgeAgent?: RoleAgent
  checksResults: CheckResult[]
  /** The agent's closing message: its claim, never proof. */
  executorReport?: string
  /** Qué tuvo de ilegible la respuesta anterior del juez. */
  formatError?: string
  provider: ProviderClient
  /**
   * O.3 (Bloque O, 2026-08-05) — skills-gate resueltas por `resolveGates()`
   * que aplicaron a esta corrida (nunca decidido por este mismo LLM). Se
   * inyectan post-hoc sobre este stage existente, no un stage nuevo.
   * `qa-structured` se excluye a propósito: su metodología YA es el branch
   * `hasCriteria` de abajo — inyectarla de nuevo sería el mismo contenido
   * duplicado, no una gate adicional.
   */
  gateSkills?: SkillDef[]
  /** USO.55 — rutas cambiadas según git en el worktree; ya validadas contra `output`. */
  changedPaths?: string[]
  /** VER.8 — written PNG → copy drawn over a checkerboard, so the judge sees real transparency. */
  imagePreviews?: Record<string, string>
  untouchedDeclared?: string[]
  deletedPaths?: string[]
}): Promise<QAVerdict> {
  // USO.55: no sumar un "\n" a un archivo que ya termina en salto (QA veía una línea vacía falsa).
  // An API judge gets text only: it cannot open an image, so naming one proves nothing.
  const seesImages = opts.judgeAgent !== 'api'
  const previews = seesImages ? (opts.imagePreviews ?? {}) : {}
  const filesBlock = opts.written
    .map((f) =>
      qaFile(
        f.path,
        f.content,
        Boolean(f.binary),
        seesImages && f.binary && IMAGE_FILE.test(f.path)
          ? { preview: previews[f.path] }
          : undefined,
      ),
    )
    .join('\n\n')
  const scopeBlock = opts.changedPaths ? qaScopeBlock(opts.changedPaths.join(', ') || '(none)') : ''

  const criteria = (opts.acceptance_criteria ?? []).map(
    (criterion): JudgedCriterion =>
      typeof criterion === 'string' ? { text: criterion, kind: 'judgment' } : criterion,
  )
  const visualCriteria = criteria.filter(({ kind }) => kind === 'visual')
  const screenshots =
    visualCriteria.length && opts.judgeAgent !== 'api' ? (opts.screenshots ?? []) : []
  // Sin capturas el juez no puede ver lo visual: no se le pide y queda `unverified`, no `fail` del ejecutor.
  const visualUnchecked = visualCriteria.length > 0 && !screenshots.length
  const judged = visualUnchecked ? criteria.filter(({ kind }) => kind !== 'visual') : criteria
  const hasCriteria = judged.length > 0

  const gateBlock = (opts.gateSkills ?? [])
    .filter((s) => s.id !== 'qa-structured')
    .map((s) => qaGateBlock(s.name, buildSections(s).join('\n\n')))
    .join('\n')

  const system =
    qaSystem(hasCriteria, SCOPE_EVIDENCE_FILE) +
    gateBlock +
    (opts.user_request ? `\n${userRequestReview.trimEnd()}` : '') +
    (gateBlock || opts.user_request ? ASK_OTHER_FAIL : '') +
    (screenshots.length
      ? '\nFor visual criteria identified in the Screenshots section, cite the absolute screenshot path and describe what you see as evidence.excerpt.'
      : '')

  const criteriaBlock = hasCriteria
    ? qaCriteriaBlock(judged.map(({ text }, i) => `${i + 1}. ${text}`).join('\n'))
    : ''

  const screenshotBlock = screenshots.length
    ? [
        '',
        '## Screenshots (open each before judging a visual criterion)',
        `Visual criteria: ${criteria.flatMap(({ kind }, i) => (kind === 'visual' ? [i + 1] : [])).join(', ')}.`,
        ...screenshots.map((path) => `- ${path}`),
      ].join('\n')
    : ''
  const userContent = qaUserContent({
    description: opts.description + renderTaskUserRequest(opts.user_request),
    criteria: criteriaBlock,
    output: opts.output.join(', '),
    untouched: opts.untouchedDeclared?.length ? qaUntouched(opts.untouchedDeclared.join(', ')) : '',
    checks:
      opts.checksResults.length > 0
        ? opts.checksResults
            .map((c) => qaCheckLine(c.cmd, c.exitCode, checkOutputTail(c), c.expectExit))
            .join('\n')
        : qaChecksNone(),
    report: opts.executorReport?.trim()
      ? qaReport(redactSensitive(opts.executorReport.trim()).slice(-REPORT_MAX))
      : '',
    scope: scopeBlock,
    deleted: opts.deletedPaths?.length ? qaDeleted(opts.deletedPaths.join(', ')) : '',
    files: filesBlock,
  })

  const resp = await opts.provider.chat({
    model: opts.model,
    system,
    messages: [
      {
        role: 'user',
        content:
          userContent +
          screenshotBlock +
          (opts.formatError ? `\n\n${harnessText('qa-format', { error: opts.formatError })}` : ''),
      },
    ],
  })

  const evidenceSources =
    scopeBlock && !opts.written.some((f) => f.path === SCOPE_EVIDENCE_FILE)
      ? [...opts.written, { path: SCOPE_EVIDENCE_FILE, content: scopeBlock }]
      : opts.written
  const parsed = parseVerdict(resp.text, judged, evidenceSources, screenshots, previews, seesImages)
  if (visualUnchecked) {
    let next = 0
    const fromJudge = parsed.criteria ?? []
    parsed.criteria = criteria
      .flatMap(({ text, kind }) => {
        if (kind === 'visual') return [uncheckedVisual(text)]
        const result = fromJudge[next++]
        return result ? [result] : []
      })
      .concat(fromJudge.slice(next))
    if (parsed.verdict === 'pass') parsed.reason += ` (${visualCriteria.length} unverified)`
  }
  const failed = (parsed.criteria ?? []).filter((criterion) => !criterion.pass)
  return {
    verdict: parsed.verdict,
    returns:
      parsed.verdict === 'fail' &&
      (!failed.length || failed.some((criterion) => !criterion.design)),
    reason: parsed.reason,
    ...(parsed.invalidResponse ? { invalidResponse: parsed.invalidResponse } : {}),
    criteria: parsed.criteria,
    inputTokens: resp.inputTokens,
    outputTokens: resp.outputTokens,
    model: resp.model,
    ...(resp.usd !== undefined ? { usd: resp.usd } : {}),
  }
}

/** One complete JSON value, optionally fenced, optionally after the judge's narration on earlier lines.
 * Narration with quotes, braces or brackets may hold a second payload or a truncated wrapper: rejected. */
function parseCompleteJson(raw: string): { value?: unknown; parseError?: true } {
  const text = raw.trim()
  const narration = text.slice(0, Math.max(0, text.search(/[{`]/)))
  const ownLine = narration.slice(narration.trimEnd().length).includes('\n')
  const answer = ownLine && !/["}[\]]/.test(narration) ? text.slice(narration.length) : text
  const fenced = answer.length > 6 && answer.startsWith('```') && answer.endsWith('```')
  try {
    return { value: JSON.parse(fenced ? answer.slice(3, -3).replace(/^json/, '') : answer) }
  } catch {
    return { parseError: true }
  }
}

function parseVerdict(
  raw: string,
  expectedCriteria: JudgedCriterion[],
  written: FileChange[],
  screenshots: readonly string[],
  previews: Record<string, string> = {},
  seesImages = true,
): Pick<QAVerdict, 'verdict' | 'reason' | 'criteria' | 'invalidResponse'> {
  const invalid = (reason: string) => ({
    verdict: 'fail' as const,
    reason,
    invalidResponse: reason,
  })
  const parsed = parseCompleteJson(raw)
  if (parsed.parseError) {
    return invalid(`QA response not parseable: ${raw.slice(0, 200)}`)
  }
  const obj = parsed.value
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return invalid('QA response must be a JSON object')
  }
  const o = obj as Record<string, unknown>
  let reason = typeof o.reason === 'string' ? o.reason : '(no reason)'
  if (o.verdict !== 'pass' && o.verdict !== 'fail')
    return { ...invalid('QA response must include a pass or fail verdict'), reason }
  // Without criteria the reason is the only evidence a pass carries.
  if (
    o.verdict === 'pass' &&
    !(typeof o.reason === 'string' && o.reason.trim()) &&
    !(Array.isArray(o.criteria) && o.criteria.length)
  )
    return invalid('QA pass must include a reason')
  const v = o.verdict

  // Without criteria a serious rejection has nowhere else to be recorded.
  const objection =
    o.other_fail ?? (o.serious === true && v === 'fail' && !expectedCriteria.length ? reason : '')
  const otherFail = typeof objection === 'string' ? objection.trim().slice(0, REASON_MAX) : ''
  const outside: QACriterionResult[] = otherFail
    ? [
        {
          text: OUTSIDE_TEXT,
          kind: 'judgment',
          source: 'judge',
          pass: false,
          reason: otherFail,
          outside: true,
          ...(o.serious === true ? { serious: true as const } : {}),
        },
      ]
    : []

  const expectedCriteriaCount = expectedCriteria.length
  if (expectedCriteriaCount === 0)
    return otherFail ? { verdict: 'fail', reason, criteria: outside } : { verdict: v, reason }

  if (
    new Set(expectedCriteria.map(({ text }) => text)).size !== expectedCriteriaCount ||
    expectedCriteria.some(({ text }) => !text.trim())
  ) {
    return {
      ...invalid('Original QA criteria must be non-empty and unique'),
      criteria: [],
    }
  }

  if (!Array.isArray(o.criteria) || o.criteria.length !== expectedCriteriaCount) {
    return {
      ...invalid(`QA response must include exactly ${expectedCriteriaCount} criterion results`),
      criteria: [],
    }
  }

  // El juicio debe citar texto literal; la evidencia visual identifica una captura del intento.
  const byPath = new Map(written.map((f) => [f.path, f.content]))
  const writtenImages = new Set(
    (seesImages ? written : [])
      .filter((f) => f.binary && IMAGE_FILE.test(f.path))
      .flatMap((f) => (previews[f.path] ? [f.path, previews[f.path]!] : [f.path])),
  )

  let identityMismatch = false
  let invalidCriterion: string | undefined
  let validRejection = false
  let unprovenRejection = false
  const shotByName = (file: string): string | undefined => {
    const named = screenshots.filter((path) => basename(path) === file)
    return named.length === 1 ? named[0] : undefined
  }
  const criteria: QACriterionResult[] = (o.criteria as unknown[]).map((c, index) => {
    const { text: expectedText, kind } = expectedCriteria[index]!
    if (c === null || typeof c !== 'object' || Array.isArray(c)) {
      if (!identityMismatch) {
        identityMismatch = true
        reason = `QA criterion results must match the original text and order exactly (criterion ${index + 1}: got "?")`
      }
      return { text: expectedText, kind, source: 'judge', pass: false }
    }
    const cr = c as Record<string, unknown>
    const rawCriterionText = typeof cr.text === 'string' ? cr.text : '?'
    const matchesOriginal =
      typeof cr.text === 'string' &&
      normalizeCriterionText(cr.text) === normalizeCriterionText(expectedText)
    if (!matchesOriginal && !identityMismatch) {
      identityMismatch = true
      reason = `QA criterion results must match the original text and order exactly (criterion ${index + 1}: got "${rawCriterionText.slice(0, 200)}")`
    }
    const rawEvidence = cr.evidence as Record<string, unknown> | undefined
    const evidence =
      rawEvidence &&
      typeof rawEvidence === 'object' &&
      !Array.isArray(rawEvidence) &&
      typeof rawEvidence.file === 'string' &&
      rawEvidence.file.trim() &&
      typeof rawEvidence.excerpt === 'string' &&
      rawEvidence.excerpt.trim()
        ? { file: rawEvidence.file, excerpt: rawEvidence.excerpt }
        : undefined
    const cited =
      evidence && kind === 'visual'
        ? { ...evidence, file: shotByName(evidence.file) ?? evidence.file }
        : evidence
    // Un visual que también pide comportamiento se prueba con una captura o con el código literal que lo hace.
    const quotesWrittenFile = (byPath.get(cited?.file ?? '') ?? '').includes(cited?.excerpt ?? '\0')
    // An image has no text to quote: the judge looked at it, so naming a written image is the evidence (VER.8).
    const namesWrittenImage = writtenImages.has(cited?.file ?? '')
    const evidenceIsReal =
      cited !== undefined &&
      (kind === 'visual'
        ? screenshots.includes(cited.file) || quotesWrittenFile || namesWrittenImage
        : quotesWrittenFile || namesWrittenImage)
    const judged = matchesOriginal && typeof cr.pass === 'boolean'
    // "I cannot check it" is not a rejection, and neither is a pass whose quote is not there.
    const cannotCheck = judged && cr.unverified === true
    const misquoted = judged && cr.pass === true && !evidenceIsReal
    const unverified = cannotCheck || misquoted
    const pass = judged && (cr.pass === true || cannotCheck)
    if (judged && cr.pass === false) {
      if (cannotCheck) unprovenRejection = true
      else validRejection = true
    }
    if (typeof cr.pass !== 'boolean') {
      invalidCriterion ??= `QA criterion ${index + 1} must include a boolean result`
    }
    const said = typeof cr.reason === 'string' ? cr.reason.trim().slice(0, REASON_MAX) : ''
    const why = misquoted && (cr.unverified !== true || !said) ? UNQUOTED : said
    const doneWhen =
      typeof cr.done_when === 'string' ? cr.done_when.trim().slice(0, DONE_WHEN_MAX) : ''
    // Design only if the judge looked at a real image: an invented path proves nothing.
    const namedImage = typeof rawEvidence?.file === 'string' ? rawEvidence.file.trim() : ''
    const seenInImage =
      screenshots.includes(shotByName(namedImage) ?? namedImage) || writtenImages.has(namedImage)
    // What a page looks like is the user's call, whatever the judge says about it.
    const serious = !pass && cr.serious === true && kind !== 'visual'
    return {
      text: expectedText,
      kind,
      source: 'judge',
      pass,
      ...(why ? { reason: why } : {}),
      ...(!pass && doneWhen ? { done_when: doneWhen } : {}),
      ...(serious ? { serious: true as const } : {}),
      ...(!pass && !serious && (kind === 'visual' || seenInImage) ? { design: true as const } : {}),
      ...(unverified ? { unverified: true } : {}),
      ...(cited && !misquoted && (kind === 'judgment' || evidenceIsReal)
        ? { evidence: cited }
        : {}),
    }
  })

  criteria.push(...outside)

  // If any criterion failed, force verdict to fail regardless of what LLM said
  const anyFailed = criteria.some((c) => !c.pass)
  const unverifiedCount = criteria.filter((c) => c.unverified).length
  // A global fail stands (a gate, the user's request) unless it only echoes criteria nobody could check.
  const verdict = anyFailed ? 'fail' : unprovenRejection ? 'pass' : v
  if (verdict === 'pass' && unverifiedCount > 0) reason += ` (${unverifiedCount} unverified)`
  return {
    verdict,
    reason,
    criteria,
    // A criterion the judge validly rejected is a product defect even if another one is malformed.
    ...(identityMismatch || (invalidCriterion && !validRejection)
      ? { invalidResponse: identityMismatch ? reason : invalidCriterion }
      : {}),
  }
}

export const MAX_RETRIES = 3
