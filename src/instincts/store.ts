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
  APPLY_THRESHOLD,
  type InsertInstinctDef,
  type InstinctDef,
  type InstinctSource,
  type InstinctStatus,
  recalculateVerified,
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
      validated.confidence,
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
  minConfidence?: number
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
  if (filter?.minConfidence !== undefined) {
    conditions.push('confidence >= ?')
    params.push(filter.minConfidence)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = db
    .query<InstinctDefRow, any[]>(
      `SELECT * FROM instincts ${where} ORDER BY confidence DESC, created_at DESC`,
    )
    .all(...(params as any[]))
  return rows.map(rowToDef)
}

/**
 * Update confidence of an instinct.
 * Recalculates verified using recalculateVerified().
 * Returns true if the instinct was found and updated, false otherwise.
 */
export function updateConfidence(id: string, newConfidence: number): boolean {
  const existing = getInstinct(id)
  if (!existing) return false

  const verified = recalculateVerified(newConfidence, existing.verified) ? 1 : 0
  db.run('UPDATE instincts SET confidence = ?, verified = ? WHERE id = ?', [
    newConfidence,
    verified,
    id,
  ])
  return true
}

/**
 * Only detects instincts that make tasks fail. Product causes that let tasks pass
 * without verification must be kept in review when proposals are classified.
 */
export function recordInstinctOutcome(ids: string[], outcome: 'pass' | 'fail'): void {
  for (const id of new Set(ids)) {
    const instinct = getInstinct(id)
    if (!instinct) continue
    updateConfidence(
      id,
      Math.min(1, Math.max(0, instinct.confidence + (outcome === 'pass' ? 0.02 : -0.05))),
    )
  }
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
  if (data.confidence !== undefined) {
    sets.push('confidence = ?')
    params.push(data.confidence)
    const verified = recalculateVerified(data.confidence, data.verified ?? existing.verified)
      ? 1
      : 0
    sets.push('verified = ?')
    params.push(verified)
  } else if (data.verified !== undefined) {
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
 * Approve an instinct: set verified = true and optionally boost confidence.
 * Returns true if found and updated.
 */
export function approveInstinct(id: string): boolean {
  const existing = getInstinct(id)
  if (!existing) return false

  const newConfidence = Math.min(Math.max(existing.confidence + 0.1, APPLY_THRESHOLD), 1.0)
  db.run('UPDATE instincts SET verified = 1, confidence = ? WHERE id = ?', [newConfidence, id])
  return true
}

/**
 * Delete an instinct by id. Returns true if a row was deleted.
 */
export function deleteInstinct(id: string): boolean {
  const result = db.run('DELETE FROM instincts WHERE id = ?', [id])
  return result.changes > 0
}

/**
 * List instincts that are eligible for automatic application in the harness.
 * verified = true AND confidence >= APPLY_THRESHOLD
 */
export function listApplicable(projectId: string | null = null): InstinctDef[] {
  const rows = db
    .query<InstinctDefRow, [number, string | null]>(
      `SELECT * FROM instincts WHERE verified = 1 AND status = 'active' AND confidence >= ?
       AND (project_id IS NULL OR project_id = ?)
       ORDER BY (project_id IS NOT NULL) DESC, confidence DESC, created_at DESC`,
    )
    .all(APPLY_THRESHOLD, projectId)
  const selected: InstinctDef[] = []
  let chars = 0
  for (const row of rows) {
    if (selected.length >= LESSON_MAX_COUNT || chars + row.action.length > LESSON_MAX_CHARS) break
    selected.push(rowToDef(row))
    chars += row.action.length
  }
  return selected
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

export function setInstinctStatus(
  id: string,
  status: 'active' | 'retired',
  now = new Date(),
): boolean {
  const result = db.run('UPDATE instincts SET status = ?, status_changed_at = ? WHERE id = ?', [
    status,
    now.toISOString(),
    id,
  ])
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
  confidence: number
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
    confidence: row.confidence,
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
