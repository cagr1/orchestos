/**
 * S33.8 — Tests for instinct schema, CRUD store, and filtering.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { PatternSuggestion } from '../analyze/patterns.ts'
import { PATTERN_FREQUENCY_THRESHOLD, proposeInstinctsFromPatterns } from '../analyze/propose.ts'
import { db } from '../db/sqlite.ts'
import {
  InstinctValidationError,
  lessonState,
  validateInsert,
  validateInstinct,
} from '../instincts/schema.ts'
import {
  approveInstinct,
  deleteInstinct,
  getInstinct,
  insertInstinct,
  listApplicable,
  listInstincts,
  listUnverified,
  updateInstinct,
} from '../instincts/store.ts'

// ── helpers ───────────────────────────────────────────────────────────────────

function validDef(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'test-id-001',
    trigger: 'When user submits invalid data',
    action: 'Return a validation error',
    source: 'manual',
    verified: true,
    created_at: '2026-06-01T00:00:00.000Z',
    ...overrides,
  }
}

function validInsert(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    trigger: 'When user submits invalid data',
    action: 'Return a validation error',
    source: 'manual',
    verified: true,
    ...overrides,
  }
}

// ── schema validation ─────────────────────────────────────────────────────────

describe('validateInstinct', () => {
  it('passes for a valid InstinctDef', () => {
    const result = validateInstinct(validDef())
    expect(result.id).toBe('test-id-001')
    expect(result.verified).toBe(true)
  })

  it('throws for null/undefined', () => {
    expect(() => validateInstinct(null)).toThrow(InstinctValidationError)
    expect(() => validateInstinct(undefined)).toThrow(InstinctValidationError)
  })

  it('throws for non-object', () => {
    expect(() => validateInstinct('string')).toThrow(InstinctValidationError)
    expect(() => validateInstinct(42)).toThrow(InstinctValidationError)
  })

  it('throws for empty id', () => {
    expect(() => validateInstinct(validDef({ id: '' }))).toThrow(/id/)
  })

  it('throws for empty trigger', () => {
    expect(() => validateInstinct(validDef({ trigger: '' }))).toThrow(/trigger/)
  })

  it('throws for empty action', () => {
    expect(() => validateInstinct(validDef({ action: '' }))).toThrow(/action/)
  })

  it('throws for invalid source', () => {
    expect(() => validateInstinct(validDef({ source: 'invalid' }))).toThrow(/source/)
  })

  it('throws for empty created_at', () => {
    expect(() => validateInstinct(validDef({ created_at: '' }))).toThrow(/created_at/)
  })
})

describe('validateInsert', () => {
  it('passes for a valid insert payload', () => {
    const result = validateInsert(validInsert())
    expect(result.trigger).toBe('When user submits invalid data')
  })

  it('validates optional lesson metadata', () => {
    expect(validateInsert(validInsert({ why: null, evidence: null }))).toMatchObject({
      why: null,
      evidence: null,
    })
    expect(
      validateInsert(validInsert({ why: 'reason', evidence: { ref: 'file:1' } })),
    ).toMatchObject({ why: 'reason', evidence: { ref: 'file:1' } })
    expect(() => validateInsert(validInsert({ why: 1 }))).toThrow(/why/)
    expect(() => validateInsert(validInsert({ evidence: [] }))).toThrow(/evidence/)
    expect(() => validateInsert(validInsert({ evidence: { runId: 1 } }))).toThrow(/runId/)
  })

  it('throws for null', () => {
    expect(() => validateInsert(null)).toThrow(InstinctValidationError)
  })

  it('throws for empty trigger', () => {
    expect(() => validateInsert(validInsert({ trigger: '' }))).toThrow(/trigger/)
  })

  it('throws for invalid source', () => {
    expect(() => validateInsert(validInsert({ source: 'robot' }))).toThrow(/source/)
  })
})

// ── schema helpers ─────────────────────────────────────────────────────────────

describe('lessonState', () => {
  it('derives proposed, in-use and off', () => {
    expect(lessonState({ status: 'active', verified: false })).toBe('proposed')
    expect(lessonState({ status: 'active', verified: true })).toBe('in-use')
    expect(lessonState({ status: 'review', verified: true })).toBe('off')
    expect(lessonState({ status: 'retired', verified: false })).toBe('off')
  })
})

describe('store — insert and get', () => {
  it('inserts and retrieves an instinct', () => {
    const inserted = insertInstinct({
      trigger: 'When API returns 500 [test-unique]',
      action: 'Log the error and retry',
      source: 'auto',
      verified: false,
    })
    expect(inserted.id).toBeTruthy()
    expect(inserted.trigger).toBe('When API returns 500 [test-unique]')
    expect(inserted.verified).toBe(false)
    expect(inserted.source).toBe('auto')
    expect(inserted.created_at).toBeTruthy()

    const loaded = getInstinct(inserted.id)
    expect(loaded).not.toBeNull()
    expect(loaded!.id).toBe(inserted.id)
    expect(loaded!.trigger).toBe('When API returns 500 [test-unique]')
    deleteInstinct(inserted.id)
  })

  it('returns null for non-existent id', () => {
    expect(getInstinct('non-existent-id')).toBeNull()
  })

  it('returns null evidence for corrupt evidence JSON', () => {
    const inserted = insertInstinct({
      trigger: 'Corrupt evidence test',
      action: 'Ignore corrupt evidence',
      source: 'manual',
      verified: false,
    })
    db.run('UPDATE instincts SET evidence_json = ? WHERE id = ?', ['{', inserted.id])
    expect(getInstinct(inserted.id)?.evidence).toBeNull()
    deleteInstinct(inserted.id)
  })

  it('delete removes an instinct', () => {
    const inserted = insertInstinct({
      trigger: 'To be deleted',
      action: 'Delete me',
      source: 'manual',
      verified: false,
    })
    expect(deleteInstinct(inserted.id)).toBe(true)
    expect(getInstinct(inserted.id)).toBeNull()
  })

  it('delete returns false for non-existent id', () => {
    expect(deleteInstinct('non-existent')).toBe(false)
  })
})

describe('store — list', () => {
  const ids: string[] = []

  beforeAll(() => {
    // Insert a few instincts for listing tests
    ids.push(
      insertInstinct({
        trigger: 'ListTest A',
        action: 'Action A',
        source: 'manual',
        verified: true,
      }).id,
    )
    ids.push(
      insertInstinct({
        trigger: 'ListTest B',
        action: 'Action B',
        source: 'manual',
        verified: true,
      }).id,
    )
    ids.push(
      insertInstinct({
        trigger: 'ListTest C',
        action: 'Action C',
        source: 'auto',
        verified: false,
      }).id,
    )
    ids.push(
      insertInstinct({
        trigger: 'ListTest D',
        action: 'Action D',
        source: 'auto',
        verified: false,
      }).id,
    )
  })

  afterAll(() => {
    for (const id of ids) deleteInstinct(id)
  })

  it('list all returns inserted instincts', () => {
    const all = listInstincts()
    const ours = all.filter((s) => s.trigger.startsWith('ListTest'))
    expect(ours.length).toBe(4)
  })

  it('list filtered by source', () => {
    const manuals = listInstincts({ source: 'manual' })
    const ours = manuals.filter((s) => s.trigger.startsWith('ListTest'))
    expect(ours.length).toBe(2)
  })

  it('list filtered by verified', () => {
    const verified = listInstincts({ verified: true })
    const ours = verified.filter((s) => s.trigger.startsWith('ListTest'))
    expect(ours.length).toBe(2)
  })

  it('listApplicable includes verified global instincts', () => {
    const applicable = listApplicable()
    const ours = applicable.filter((s) => s.trigger.startsWith('ListTest'))
    expect(ours.length).toBe(2)
    expect(ours[0]?.trigger).toBe('ListTest B')
  })

  it('listUnverified returns only unverified instincts', () => {
    const unverified = listUnverified()
    const ours = unverified.filter((s) => s.trigger.startsWith('ListTest'))
    expect(ours.length).toBe(2) // C and D
  })
})

describe('store — approveInstinct', () => {
  it('sets verified to true and puts it in use', () => {
    const inserted = insertInstinct({
      trigger: 'Approve Test',
      action: 'Test action',
      source: 'auto',
      verified: false,
    })
    const ok = approveInstinct(inserted.id)
    expect(ok).toBe(true)

    const loaded = getInstinct(inserted.id)
    expect(loaded!.verified).toBe(true)
    deleteInstinct(inserted.id)
  })

  it('returns false for non-existent id', () => {
    expect(approveInstinct('non-existent')).toBe(false)
  })
})

describe('store — updateInstinct', () => {
  it('updates partial fields', () => {
    const inserted = insertInstinct({
      trigger: 'Update Test',
      action: 'Original action',
      source: 'auto',
      verified: false,
    })
    updateInstinct(inserted.id, { action: 'Updated action' })
    const loaded = getInstinct(inserted.id)
    expect(loaded!.action).toBe('Updated action')
    deleteInstinct(inserted.id)
  })
})

// ── S34.7: proposeInstinctsFromPatterns tests ──────────────────────────────────

function pattern(overrides: Partial<PatternSuggestion> = {}): PatternSuggestion {
  return {
    pattern: 'Test pattern',
    frequency: 3,
    fix_hint: 'Fix this pattern',
    confidence: 'medium',
    ...overrides,
  }
}

describe('proposeInstinctsFromPatterns', () => {
  const createdIds: string[] = []

  afterAll(() => {
    for (const id of createdIds) deleteInstinct(id)
  })

  it('creates proposals for patterns with frequency >= threshold', () => {
    const result = proposeInstinctsFromPatterns([
      pattern({ pattern: 'S34.7 pattern A', fix_hint: 'Fix A', frequency: 3 }),
      pattern({ pattern: 'S34.7 pattern B', fix_hint: 'Fix B', frequency: 5 }),
    ])
    expect(result.length).toBe(2)
    for (const r of result) {
      expect(r.verified).toBe(false)
      expect(r.source).toBe('auto')
      expect(r.created_at).toBeTruthy()
      createdIds.push(r.id)
    }
  })

  it('returns empty for patterns with frequency < threshold', () => {
    const result = proposeInstinctsFromPatterns([
      pattern({ pattern: 'Low freq', fix_hint: 'Fix', frequency: PATTERN_FREQUENCY_THRESHOLD - 1 }),
    ])
    expect(result).toHaveLength(0)
  })

  it('deduplicates against existing instincts (case-insensitive)', () => {
    // Insert an instinct with a known trigger first
    const existing = insertInstinct({
      trigger: 'dedup-test-trigger',
      action: 'existing action',
      source: 'auto',
      verified: false,
    })
    createdIds.push(existing.id)

    const result = proposeInstinctsFromPatterns([
      pattern({ pattern: 'DEDUP-TEST-TRIGGER', fix_hint: 'Fix dedup', frequency: 4 }),
    ])
    expect(result).toHaveLength(0)
  })

  it('skips patterns with empty trigger or action', () => {
    const result = proposeInstinctsFromPatterns([
      pattern({ pattern: '', fix_hint: 'Has action but empty trigger', frequency: 3 }),
      pattern({ pattern: 'Has trigger', fix_hint: '', frequency: 3 }),
    ])
    expect(result).toHaveLength(0)
  })

  it('never throws (graceful error handling)', () => {
    // @ts-expect-error — intentionally passing invalid input
    const result = proposeInstinctsFromPatterns(null)
    expect(result).toEqual([])

    // @ts-expect-error — intentionally passing undefined
    const result2 = proposeInstinctsFromPatterns(undefined)
    expect(result2).toEqual([])

    const result3 = proposeInstinctsFromPatterns([])
    expect(result3).toEqual([])
  })
})
