import { parseJson, z } from '../boundary/index.ts'
import { BROWSER_UNAVAILABLE_EXIT } from '../browser/launch.ts'
import type { RunRecord } from '../db/runs.ts'
import { classifyCheckFailure } from './check-failure.ts'
import { FILE_CRITERIA_CMD } from './criteria.ts'
import { MAX_RETRIES, normalizeCriterionText } from './qa.ts'

export type RepetitionRun = Pick<
  RunRecord,
  'id' | 'status' | 'failure_kind' | 'qa_criteria_json' | 'checks_json' | 'qa_reason' | 'result'
>

export interface RepetitionState {
  /** Los runs hasta este, incluido, son de una cuenta anterior. */
  after_run?: string
  /** Reverificaciones fallidas: no son intentos del ejecutor, ni cuentan ni cortan la racha. */
  reverified?: string[]
  /** Sin `point` cuando se agotaron los intentos en vez de repetirse un rechazo. */
  stopped?: { point?: string; user_only?: boolean; judge?: true }
  diagnosis?: { cause: string; new_method: string; points: string[]; automatic?: boolean }
}

export interface RejectionPoint {
  key: string
  label: string
  reason: string
  done_when?: string
}

export interface Repetition {
  point: string
  label: string
  count: number
  /** Más nuevo primero. */
  reasons: string[]
  runIds: string[]
}

export const STOPPED_PREFIX = 'Stopped: rejected twice for the same reason'

const REJECTIONS: ReadonlyArray<RunRecord['failure_kind']> = [
  'contract',
  'output_missing',
  'integrity',
  'check',
  'qa',
]
const TYPE_POINTS: ReadonlyArray<RunRecord['failure_kind']> = [
  'output_missing',
  'integrity',
  'contract',
]

const Criteria = z.array(
  z.object({
    text: z.string(),
    kind: z.string().optional(),
    pass: z.boolean().optional(),
    reason: z.string().optional(),
    done_when: z.string().optional(),
    design: z.boolean().optional(),
    serious: z.boolean().optional(),
    evidence: z.object({ source: z.string().optional() }).optional(),
  }),
)
const Checks = z.array(
  z.object({
    cmd: z.string(),
    exitCode: z.number(),
    stdout: z.string().optional(),
    stderr: z.string().optional(),
    expectExit: z.number().optional(),
    timedOut: z.boolean().optional(),
    verifierFailure: z.string().optional(),
  }),
)

type StoredCheck = z.infer<typeof Checks>[number]

const passed = (check: StoredCheck) =>
  !check.timedOut && !check.verifierFailure && check.exitCode === (check.expectExit ?? 0)

/** El comando no llegó a comprobar nada: es del entorno, no del trabajo. */
const unverified = (check: StoredCheck) =>
  classifyCheckFailure({
    stdout: '',
    stderr: '',
    elapsedMs: 0,
    timedOut: false,
    ...check,
  }) !== 'executor' ||
  (check.exitCode === BROWSER_UNAVAILABLE_EXIT && /verify-web\.ts/.test(check.cmd))

function read<T>(schema: z.ZodType<T>, json: string | null | undefined): T | undefined {
  if (!json) return
  const parsed = parseJson(schema, json)
  return parsed.ok ? parsed.data : undefined
}

/** Sin números, tiempos ni rutas: lo que queda distingue un error de otro. */
function normalizeOutput(text: string): string {
  return (
    text
      .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')
      // `on/off` no es una ruta: hace falta raíz, extensión o dos separadores.
      .replace(/\S*(?:[\\/]\S*[\\/]|(?<![\w.])[\\/]|[\\/]\S*\.\w)\S*/g, ' ')
      .replace(/\b[0-9a-f]{7,}\b/gi, ' ')
      .replace(/\d+(?:[.,:]\d+)*\s*(?:ms|s)?/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/** El check web lleva las carpetas del intento, que cambian en cada uno; es el mismo check. */
const stableCmd = (cmd: string) =>
  /verify-web\.ts/.test(cmd) ? cmd.replace(/ --(?:root|out) (?:"[^"]*"|'[^']*'|\S+)/g, '') : cmd

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max)

export function isVerdict(run: RepetitionRun): boolean {
  return run.status === 'done' || REJECTIONS.includes(run.failure_kind)
}

export function rejectionPoints(run: RepetitionRun): RejectionPoint[] {
  if (run.status === 'done' || !isVerdict(run)) return []
  const fallback = run.qa_reason ?? run.result ?? ''
  const points: RejectionPoint[] = []
  const criteria = read(Criteria, run.qa_criteria_json) ?? []
  // The first point names the stop, and a serious one is what stopped it.
  for (const criterion of criteria.toSorted((a, b) => Number(!!b.serious) - Number(!!a.serious))) {
    // El criterio de un comando ya cuenta por su check, que sí distingue un error nuevo.
    if (criterion.pass !== false || criterion.design) continue
    if (criterion.evidence?.source === 'check' && criterion.kind !== 'file') continue
    points.push({
      key: `criterion:${normalizeCriterionText(criterion.text)}`,
      label: oneLine(criterion.text, 160),
      reason: oneLine(criterion.reason ?? fallback, 300),
      ...(criterion.done_when ? { done_when: oneLine(criterion.done_when, 300) } : {}),
    })
  }
  for (const check of read(Checks, run.checks_json) ?? []) {
    // Resume los criterios de archivo, que ya cuentan uno a uno.
    if (check.cmd === FILE_CRITERIA_CMD && points.length > 0) continue
    if (passed(check) || unverified(check)) continue
    const output = `${check.stdout ?? ''}\n${check.stderr ?? ''}`
    points.push({
      key: `check:${oneLine(stableCmd(check.cmd), 500)}\n${normalizeOutput(output) || `exit ${check.exitCode}`}`,
      label: oneLine(check.cmd, 160),
      reason: oneLine(output, 300) || `exit ${check.exitCode}`,
    })
  }
  if (points.length === 0 && TYPE_POINTS.includes(run.failure_kind))
    points.push({
      key: `${run.failure_kind}:${normalizeOutput(fallback)}`,
      label: oneLine(`${run.failure_kind}: ${fallback}`, 160),
      reason: oneLine(fallback, 300),
    })
  return points
}

/** Runs de la cuenta abierta, más nuevo primero. */
export function runsSince<T extends RepetitionRun>(runs: T[], afterRun?: string): T[] {
  const end = afterRun ? runs.findIndex((run) => run.id === afterRun) : -1
  return end < 0 ? runs : runs.slice(0, end)
}

/** El punto que se repite en los rechazos seguidos más recientes; `runs` va más nuevo primero. */
export function findRepetition(runs: RepetitionRun[]): Repetition | null {
  const verdicts = runs.filter(isVerdict).map((run) => ({ run, points: rejectionPoints(run) }))
  let found: Repetition | null = null
  for (const point of verdicts[0]?.points ?? []) {
    const streak: { id: string; reason: string }[] = []
    for (const { run, points } of verdicts) {
      const same = points.find(({ key }) => key === point.key)
      if (!same) break
      streak.push({ id: run.id, reason: same.reason })
    }
    if (streak.length > 1 && streak.length > (found?.count ?? 0))
      found = {
        point: point.key,
        label: point.label,
        count: streak.length,
        reasons: streak.map(({ reason }) => reason),
        runIds: streak.map(({ id }) => id),
      }
  }
  return found
}

export interface RepetitionStop {
  state: RepetitionState
  reason: string
}

/** Decide si el run que acaba de terminar obliga a parar la tarea. */
export function repetitionStop(
  runs: RepetitionRun[],
  runId: string,
  state: RepetitionState = {},
): RepetitionStop | null {
  const account = runsSince(runs, state.after_run)
  const current = account.filter((run) => !state.reverified?.includes(run.id))
  const verdicts = current.filter(isVerdict)
  // Un intento sin veredicto no vuelve a juzgar la racha anterior.
  if (verdicts[0]?.id !== runId) return null
  const again =
    verdicts.length === 1
      ? rejectionPoints(verdicts[0]).find(({ key }) => state.diagnosis?.points.includes(key))
      : undefined
  const repeated = again ? null : findRepetition(current)
  const point = again?.key ?? repeated?.point
  if (!point) return null
  const before = again ? runs.slice(account.length).find(isVerdict) : undefined
  const reasons = repeated
    ? repeated.reasons.slice(0, 2)
    : [again?.reason, before && rejectionPoints(before).find(({ key }) => key === point)?.reason]
  const distinct = [...new Set(reasons.filter(Boolean))]
  const numbered =
    distinct.length > 1
      ? distinct.map((reason, i) => `${i + 1}) ${reason}`).join(' ')
      : (distinct[0] ?? '')
  return {
    state: {
      ...state,
      stopped: { point, ...(again || state.diagnosis?.automatic ? { user_only: true } : {}) },
    },
    reason: `${STOPPED_PREFIX} · ${again?.label ?? repeated?.label} — ${numbered}`,
  }
}

/** Parada del juez que no viene de repetir un punto: lo objetivo que queda, o que el agente se rinde. */
export function judgeStop(
  run: RepetitionRun | undefined,
  state: RepetitionState = {},
  cannotFix?: string,
): RepetitionStop {
  const point = run ? rejectionPoints(run)[0] : undefined
  const why = point ? `${point.label} — ${point.reason}` : oneLine(run?.qa_reason ?? '', 300)
  return {
    state: {
      ...state,
      stopped: {
        ...(point ? { point: point.key } : {}),
        ...(state.diagnosis?.automatic ? { user_only: true } : {}),
        judge: true,
      },
    },
    reason: cannotFix
      ? `Stopped: the agent cannot fix it · ${oneLine(cannotFix, 600)}`
      : `Stopped: the reviewer still objects · ${why}`,
  }
}

/** Lo que el aviso automático debe saber: también cuenta agotar los intentos tras un método nuevo. */
export function stoppedState(
  task: { status: string; retry_count: number; repetition?: RepetitionState } | undefined,
): RepetitionState['stopped'] {
  const exhausted =
    !!task && (task.status === 'failed_permanent' || task.retry_count >= MAX_RETRIES)
  if (exhausted && task.repetition?.diagnosis?.automatic)
    return { ...task.repetition.stopped, user_only: true }
  return task?.repetition?.stopped
}

/** Lo que el último veredicto ya dio por bueno. */
export function acceptedSoFar(runs: RepetitionRun[]): string[] {
  const last = runs.find(isVerdict)
  if (!last) return []
  return [
    ...(read(Criteria, last.qa_criteria_json) ?? [])
      .filter(({ pass }) => pass === true)
      .map(({ text }) => oneLine(text, 300)),
    ...(read(Checks, last.checks_json) ?? []).filter(passed).map(({ cmd }) => oneLine(cmd, 300)),
  ]
}
