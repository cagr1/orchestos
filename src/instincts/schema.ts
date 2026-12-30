/**
 * src/instincts/schema.ts — S33.1
 *
 * A lesson (instinct) is a conditional rule: when its trigger applies, its action is injected
 * into the prompt. `manual` lessons start verified; `auto` ones wait for a human.
 */

// ── types ──────────────────────────────────────────────────────────────────

export type InstinctStatus = 'active' | 'review' | 'retired'

export type InstinctSource = 'manual' | 'auto'

export interface InstinctEvidence {
  runId?: string
  turnId?: string
  ref?: string
}

export interface InstinctDef {
  status: InstinctStatus
  statusChangedAt: string | null
  id: string
  trigger: string
  action: string
  source: InstinctSource
  verified: boolean
  created_at: string
  project_id: string | null
  why?: string | null
  evidence?: InstinctEvidence | null
  readonly injectedCount: number
  readonly lastInjectedAt: string | null
}

/** Fields required to create a new instinct (id and created_at are generated). */
export interface InsertInstinctDef {
  trigger: string
  action: string
  source: InstinctSource
  verified: boolean
  projectId?: string | null
  why?: string | null
  evidence?: InstinctEvidence | null
}

/** Fields that can be updated on an existing instinct. */
export interface UpdateInstinctDef {
  why?: string | null
  evidence?: InstinctEvidence | null
  trigger?: string
  action?: string
  source?: InstinctSource
  verified?: boolean
}

// ── validation ─────────────────────────────────────────────────────────────

export class InstinctValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InstinctValidationError'
  }
}

function validateLessonFields(obj: Record<string, unknown>): {
  why?: string | null
  evidence?: InstinctEvidence | null
} {
  if (obj.why != null && typeof obj.why !== 'string')
    throw new InstinctValidationError('why must be a string or null')
  if (obj.evidence != null) {
    if (typeof obj.evidence !== 'object' || Array.isArray(obj.evidence))
      throw new InstinctValidationError('evidence must be an object or null')
    const evidence = obj.evidence as Record<string, unknown>
    for (const key of ['runId', 'turnId', 'ref']) {
      if (evidence[key] !== undefined && typeof evidence[key] !== 'string')
        throw new InstinctValidationError(`evidence.${key} must be a string`)
    }
  }
  return {
    why: obj.why as string | null | undefined,
    evidence: obj.evidence as InstinctEvidence | null | undefined,
  }
}

/**
 * Validate that an unknown value conforms to InstinctDef.
 * Throws InstinctValidationError with a descriptive message on first invalid field.
 * Also used internally by store.ts to validate inserts/updates.
 */
export function validateInstinct(raw: unknown): InstinctDef {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    throw new InstinctValidationError('Expected an object')
  }
  const obj = raw as Record<string, unknown>

  const id = String(obj.id ?? '')
  if (!id) throw new InstinctValidationError('id is required and must be a non-empty string')

  const trigger = String(obj.trigger ?? '')
  if (!trigger)
    throw new InstinctValidationError('trigger is required and must be a non-empty string')

  const action = String(obj.action ?? '')
  if (!action)
    throw new InstinctValidationError('action is required and must be a non-empty string')

  const source = String(obj.source ?? '')
  if (source !== 'manual' && source !== 'auto') {
    throw new InstinctValidationError("source must be 'manual' or 'auto'")
  }

  const status = obj.status ?? 'active'
  if (status !== 'active' && status !== 'review' && status !== 'retired')
    throw new InstinctValidationError("status must be 'active', 'review' or 'retired'")

  const verified = Boolean(obj.verified)

  const created_at = String(obj.created_at ?? '')
  if (!created_at)
    throw new InstinctValidationError('created_at is required and must be a non-empty string')

  return {
    ...validateLessonFields(obj),
    status,
    statusChangedAt: typeof obj.statusChangedAt === 'string' ? obj.statusChangedAt : null,
    injectedCount: Number(obj.injectedCount ?? 0),
    lastInjectedAt: typeof obj.lastInjectedAt === 'string' ? obj.lastInjectedAt : null,
    id,
    trigger,
    action,
    source: source as InstinctSource,
    verified,
    created_at,
    project_id: typeof obj.project_id === 'string' ? obj.project_id : null,
  }
}

/**
 * Validate an insert payload. Returns a partial InstinctDef-like object.
 * Throws InstinctValidationError on invalid fields.
 */
export function validateInsert(raw: unknown): InsertInstinctDef {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    throw new InstinctValidationError('Expected an object')
  }
  const obj = raw as Record<string, unknown>

  const trigger = String(obj.trigger ?? '')
  if (!trigger)
    throw new InstinctValidationError('trigger is required and must be a non-empty string')

  const action = String(obj.action ?? '')
  if (!action)
    throw new InstinctValidationError('action is required and must be a non-empty string')

  const source = String(obj.source ?? '')
  if (source !== 'manual' && source !== 'auto') {
    throw new InstinctValidationError("source must be 'manual' or 'auto'")
  }

  const verified = Boolean(obj.verified)

  return {
    ...validateLessonFields(obj),
    trigger,
    action,
    source: source as InstinctSource,
    verified,
  }
}

// ── defaults ───────────────────────────────────────────────────────────────

export const MANUAL_DEFAULTS = {
  source: 'manual' as InstinctSource,
  verified: true,
}

/** Auto-proposed lessons wait for a human (S34). */
export const AUTO_DEFAULTS = {
  source: 'auto' as InstinctSource,
  verified: false,
}

// ── state ──────────────────────────────────────────────────────────────────

export type LessonState = 'proposed' | 'in-use' | 'off'

/** `review` is what the 60-day sweep leaves behind. */
export function lessonState(lesson: Pick<InstinctDef, 'status' | 'verified'>): LessonState {
  if (lesson.status === 'retired') return 'off'
  if (!lesson.verified) return 'proposed'
  return lesson.status === 'active' ? 'in-use' : 'off'
}
