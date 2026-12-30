/**
 * src/instincts/store.ts — S33.3
 *
 * CRUD over the `instincts` SQLite table.
 * Uses the same bun:sqlite pattern as src/db/memory.ts and src/db/runs.ts.
 */

import { randomUUID } from 'node:crypto'
import { parseJson, z } from '../boundary/index.ts'
import { db } from '../db/sqlite.ts'
import {
  type InsertInstinctDef,
  type InstinctDef,
  type InstinctSource,
  type InstinctStatus,
  type UpdateInstinctDef,
  validateInsert,
  validateInstinct,
} from './schema.ts'

export const LESSON_STALE_DAYS = 60
export const LESSON_MAX_COUNT = 15
export const LESSON_MAX_CHARS = 4000

const instinctEvidenceSchema = z.object({
  runId: z.string().optional(),
  turnId: z.string().optional(),
  ref: z.string().optional(),
})

/**
 * Insert a new instinct. Generates id and created_at automatically.
 * Returns the inserted InstinctDef.
 */
export function insertInstinct(data: InsertInstinctDef): InstinctDef {
  const validated = validateInsert(data)
  const id = randomUUID()
  const now = new Date().toISOString()

  db.run(
    `INSERT INTO instincts (id, trigger, action, confidence, source, verified, created_at, project_id, why, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      validated.trigger,
      validated.action,
      // La columna sigue siendo NOT NULL; nada la lee.
      1,
      validated.source,
      validated.verified ? 1 : 0,
      now,
      data.projectId ?? null,
      validated.why ?? null,
      validated.evidence == null ? null : JSON.stringify(validated.evidence),
    ],
  )

  return {
    id,
    ...validated,
    project_id: data.projectId ?? null,
    created_at: now,
    status: 'active',
    statusChangedAt: null,
    injectedCount: 0,
    lastInjectedAt: null,
  }
}

/**
 * Load an instinct by id. Returns null if not found.
 */
export function getInstinct(id: string): InstinctDef | null {
  const row = db.query<InstinctDefRow, [string]>('SELECT * FROM instincts WHERE id = ?').get(id)
  return row ? rowToDef(row) : null
}

/**
 * List instincts with optional filters.
 */
export function listInstincts(filter?: {
  verified?: boolean
  source?: InstinctSource
  projectId?: string | null
}): InstinctDef[] {
  const conditions: string[] = []
  const params: any[] = []
  if (filter?.projectId !== undefined) {
    conditions.push(
      filter.projectId === null ? 'project_id IS NULL' : '(project_id = ? OR project_id IS NULL)',
    )
    if (filter.projectId !== null) params.push(filter.projectId)
  }

  if (filter?.verified !== undefined) {
    conditions.push('verified = ?')
    params.push(filter.verified ? 1 : 0)
  }
  if (filter?.source !== undefined) {
    conditions.push('source = ?')
    params.push(filter.source)
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = db
    .query<InstinctDefRow, any[]>(
      `SELECT * FROM instincts ${where} ORDER BY created_at DESC, rowid DESC`,
    )
    .all(...(params as any[]))
  return rows.map(rowToDef)
}

/**
 * Update arbitrary fields on an instinct.
 * Returns true if the instinct was found and updated.
 */
export function updateInstinct(id: string, data: UpdateInstinctDef): boolean {
  const existing = getInstinct(id)
  if (!existing) return false

  validateInstinct({ ...existing, ...data })

  const sets: string[] = []
  const params: any[] = []

  if (data.trigger !== undefined) {
    sets.push('trigger = ?')
    params.push(data.trigger)
  }
  if (data.action !== undefined) {
    sets.push('action = ?')
    params.push(data.action)
  }
  if (data.verified !== undefined) {
    sets.push('verified = ?')
    params.push(data.verified ? 1 : 0)
  }
  if (data.source !== undefined) {
    sets.push('source = ?')
    params.push(data.source)
  }

  if (data.why !== undefined) {
    sets.push('why = ?')
    params.push(data.why)
  }
  if (data.evidence !== undefined) {
    sets.push('evidence_json = ?')
    params.push(data.evidence === null ? null : JSON.stringify(data.evidence))
  }

  if (sets.length === 0) return true

  params.push(id)
  db.run(`UPDATE instincts SET ${sets.join(', ')} WHERE id = ?`, params)
  return true
}

/**
 * Approve a lesson: verified and in use. Returns true if found.
 */
export function approveInstinct(id: string, now = new Date()): boolean {
  return setInstinctStatus(id, 'active', now)
}

/**
 * Delete an instinct by id. Returns true if a row was deleted.
 */
export function deleteInstinct(id: string): boolean {
  const result = db.run('DELETE FROM instincts WHERE id = ?', [id])
  return result.changes > 0
}

/** Every lesson in use for a project: its own first, then newest. */
export function listInUse(projectId: string | null = null): InstinctDef[] {
  return db
    .query<InstinctDefRow, [string | null]>(
      `SELECT * FROM instincts WHERE verified = 1 AND status = 'active'
       AND (project_id IS NULL OR project_id = ?)
       ORDER BY (project_id IS NOT NULL) DESC, created_at DESC, rowid DESC`,
    )
    .all(projectId)
    .map(rowToDef)
}

/** Count and size caps, in the order given. */
export function capLessons(lessons: InstinctDef[]): InstinctDef[] {
  const selected: InstinctDef[] = []
  let chars = 0
  for (const lesson of lessons) {
    const size = lesson.trigger.length + lesson.action.length
    if (selected.length >= LESSON_MAX_COUNT) break
    if (chars + size > LESSON_MAX_CHARS) continue
    selected.push(lesson)
    chars += size
  }
  return selected
}

export function listApplicable(projectId: string | null = null): InstinctDef[] {
  return capLessons(listInUse(projectId))
}

/** Record one injection per selected lesson atomically. */
export function recordInjected(ids: string[]): void {
  const now = new Date().toISOString()
  db.transaction(() => {
    for (const id of new Set(ids)) {
      db.run(
        'UPDATE instincts SET injected_count = injected_count + 1, last_injected_at = ? WHERE id = ?',
        [now, id],
      )
    }
  })()
}

/**
 * List unverified instincts (for review workflow).
 */
export function listUnverified(): InstinctDef[] {
  return listInstincts({ verified: false })
}

/** Turning a lesson on also verifies it, so it lands in use. */
export function setInstinctStatus(
  id: string,
  status: 'active' | 'retired',
  now = new Date(),
): boolean {
  const verify = status === 'active' ? ', verified = 1' : ''
  const result = db.run(
    `UPDATE instincts SET status = ?, status_changed_at = ?${verify} WHERE id = ?`,
    [status, now.toISOString(), id],
  )
  return result.changes > 0
}

export function sweepStaleLessons(now = new Date(), days = LESSON_STALE_DAYS): number {
  const cutoff = new Date(now.getTime() - days * 86400000).toISOString()
  return db.run(
    `UPDATE instincts SET status = 'review', status_changed_at = ?
     WHERE verified = 1 AND status = 'active'
     AND MAX(COALESCE(last_injected_at, ''), COALESCE(status_changed_at, ''), created_at) < ?`,
    [now.toISOString(), cutoff],
  ).changes
}

// ── internal helpers ─────────────────────────────────────────────────────────

interface InstinctDefRow {
  id: string
  trigger: string
  action: string
  source: string
  verified: number
  created_at: string
  project_id: string | null
  why: string | null
  evidence_json: string | null
  injected_count: number
  status: InstinctStatus
  status_changed_at: string | null
  last_injected_at: string | null
}

function rowToDef(row: InstinctDefRow): InstinctDef {
  const def: InstinctDef = {
    status: row.status,
    statusChangedAt: row.status_changed_at,
    id: row.id,
    trigger: row.trigger,
    action: row.action,
    source: row.source as InstinctSource,
    verified: row.verified === 1,
    created_at: row.created_at,
    project_id: row.project_id ?? null,
    why: row.why ?? null,
    evidence:
      row.evidence_json == null
        ? null
        : ((parsed) => (parsed.ok ? parsed.data : null))(
            parseJson(instinctEvidenceSchema, row.evidence_json),
          ),
    injectedCount: row.injected_count,
    lastInjectedAt: row.last_injected_at,
  }
  return validateInstinct(def)
}
