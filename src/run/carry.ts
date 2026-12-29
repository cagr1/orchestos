// What a correction does not need to review again: approved criteria whose cited file is untouched.
import { isAbsolute } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import type { RunRecord } from '../db/runs.ts'
import type { Criterion } from '../tasks/schema.ts'
import type { QACriterionResult } from './qa.ts'

const Judged = z.array(
  z.looseObject({
    text: z.string(),
    kind: z.enum(['judgment', 'visual']),
    source: z.literal('judge'),
    pass: z.boolean(),
    reason: z.string().optional(),
    unverified: z.boolean().optional(),
    evidence: z.object({ file: z.string(), excerpt: z.string() }).optional(),
    done_when: z.string().optional(),
    design: z.literal(true).optional(),
    serious: z.literal(true).optional(),
    carried: z.literal(true).optional(),
    outside: z.literal(true).optional(),
  }),
)
const Hashes = z.record(z.string(), z.string().nullable())

export interface LastJudged {
  criteria: QACriterionResult[]
  after: Record<string, string | null>
  reason: string
  /** It objected without failing any criterion: a gate or the user's request. */
  globalFail: boolean
}

/** The newest run that carries the reviewer's criteria; `runs` goes newest first. */
export function lastJudged(runs: RunRecord[]): LastJudged | undefined {
  for (const run of runs) {
    const stored = parseJson(z.array(z.unknown()), run.qa_criteria_json ?? '[]')
    const judged = stored.ok
      ? Judged.safeParse(
          stored.data.filter((item) => (item as { source?: unknown } | null)?.source === 'judge'),
        )
      : undefined
    // A judge can object with no criteria at all; a run without a judge has no `qa_model`.
    const bareObjection = run.qa_verdict === 'fail' && run.qa_model != null
    if (!judged?.success || (!judged.data.length && !bareObjection)) continue
    const after = parseJson(Hashes, run.snapshot_after ?? '')
    const criteria = judged.data as QACriterionResult[]
    return {
      criteria,
      after: after.ok ? after.data : {},
      reason: run.qa_reason ?? '',
      globalFail:
        run.qa_verdict === 'fail' && criteria.every(({ pass, outside }) => pass || outside),
    }
  }
}

export function sameHashes(
  before: Record<string, string | null>,
  after: Record<string, string>,
): boolean {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)])
  return paths.size > 0 && [...paths].every((path) => before[path] === after[path])
}

const textOf = (criterion: Criterion) =>
  typeof criterion === 'string' ? criterion : criterion.text

/** Approved with real evidence and unchanged since: stays closed. */
export function carriedCriteria(
  expected: Criterion[],
  prior: LastJudged,
  after: Record<string, string>,
): QACriterionResult[] {
  return expected.flatMap((criterion) => {
    const found = prior.criteria.find(({ text }) => text === textOf(criterion))
    const file = found?.evidence?.file
    if (!found?.pass || found.unverified || !file) return []
    const untouched = Object.hasOwn(after, file)
      ? prior.after[file] === after[file]
      : // A screenshot shows the whole result, so any changed output reopens it.
        found.kind === 'visual' && isAbsolute(file) && sameHashes(prior.after, after)
    return untouched ? [{ ...found, carried: true as const }] : []
  })
}

/** Carried and freshly judged results, back in the order the task declares them. */
export function mergeCarried(
  expected: Criterion[],
  carried: QACriterionResult[],
  judged: QACriterionResult[],
): QACriterionResult[] {
  let next = 0
  const merged = expected.flatMap((criterion) => {
    const kept = carried.find(({ text }) => text === textOf(criterion))
    const result = kept ?? judged[next++]
    return result ? [result] : []
  })
  // What the judge added beyond the declared criteria.
  return [...merged, ...judged.slice(next)]
}
