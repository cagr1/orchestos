/**
 * Whether the failure a lesson was written for happened again, read from `runs`.
 */

import { parseJson, z } from '../boundary/index.ts'
import { db } from '../db/sqlite.ts'
import { sharedWords, wordStems } from './relevance.ts'

export interface LessonUsage {
  usedRuns: number
  repeatedRuns: number
  lastRepeatedRunId: string | null
}

const idsSchema = z.array(z.string())

interface UsageRow {
  id: string
  instinct_ids_json: string
  status: string
  qa_verdict: string | null
  qa_reason: string | null
  result: string | null
}

export function lessonUsage(
  lessons: { id: string; trigger: string; action: string }[],
  projectId: string | null,
): Map<string, LessonUsage> {
  const usage = new Map<string, LessonUsage>()
  const stems = new Map<string, Set<string>>()
  for (const lesson of lessons) {
    usage.set(lesson.id, { usedRuns: 0, repeatedRuns: 0, lastRepeatedRunId: null })
    stems.set(lesson.id, wordStems(`${lesson.trigger} ${lesson.action}`))
  }
  const rows = db
    .query<UsageRow, [string | null]>(
      `SELECT id, instinct_ids_json, status, qa_verdict, qa_reason, result FROM runs
       WHERE project_id IS ? AND task_id IS NOT NULL
       AND instinct_ids_json IS NOT NULL AND instinct_ids_json != '[]'
       ORDER BY created_at, rowid`,
    )
    .all(projectId)
  for (const row of rows) {
    const parsed = parseJson(idsSchema, row.instinct_ids_json)
    if (!parsed.ok) continue
    const failed = row.status !== 'done' || row.qa_verdict === 'fail'
    const reason = failed ? wordStems(row.qa_reason || row.result || '') : null
    for (const id of new Set(parsed.data)) {
      const entry = usage.get(id)
      const words = stems.get(id)
      if (!entry || !words) continue
      entry.usedRuns++
      if (reason && sharedWords(words, reason) >= 2) {
        entry.repeatedRuns++
        entry.lastRepeatedRunId = row.id
      }
    }
  }
  return usage
}
