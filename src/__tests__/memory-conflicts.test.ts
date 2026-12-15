import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { runMigrations } from '../db/migrate.ts'
import { db } from '../db/sqlite.ts'

const { upsertMemory, insertConflict, listConflicts, resolveConflict } = await import(
  '../db/memory.ts'
)

import type { ConflictRecord } from '../db/memory.ts'

const TEST_PROJECT = 's26-3-test'
const OTHER_PROJECT = 's26-3-other'
const EMPTY_PROJECT = 's26-3-empty'

beforeAll(() => {
  runMigrations()
  // clean slate for this test file
  db.run('DELETE FROM memory_conflicts')
  db.run('DELETE FROM memory_entries')
})

afterAll(() => {
  // I.6 (Mes 18) — este archivo dejaba ~16 filas de fixture (topic-a..topic-p,
  // "Alpha"/"Entry A content"/etc.) permanentes en memory_entries: no había
  // afterAll, a diferencia de memory_conflicts que sí se limpiaba. Eso hacía
  // que el dashboard real de User mostrara memory cards con contenido de
  // 1-2 palabras sin sentido, dando la falsa impresión de un bug de UI
  // (docs/done/ideas-2026-07.md #20 — no dejar filas de test en la DB real).
  db.run(
    `DELETE FROM memory_conflicts WHERE entry_a_id IN (SELECT id FROM memory_entries WHERE project_id IN (?, ?, ?)) OR entry_b_id IN (SELECT id FROM memory_entries WHERE project_id IN (?, ?, ?))`,
    [TEST_PROJECT, OTHER_PROJECT, EMPTY_PROJECT, TEST_PROJECT, OTHER_PROJECT, EMPTY_PROJECT],
  )
  db.run('DELETE FROM memory_entries WHERE project_id IN (?, ?, ?)', [
    TEST_PROJECT,
    OTHER_PROJECT,
    EMPTY_PROJECT,
  ])
})

describe('insertConflict', () => {
  it('inserts a conflict record and returns its id', () => {
    const a = upsertMemory(TEST_PROJECT, 'topic-a', 'Entry A content')
    const b = upsertMemory(TEST_PROJECT, 'topic-b', 'Entry B content')

    const id = insertConflict(a.id, b.id, 'conflict_with', 'high')
    expect(id).toBeTruthy()
    expect(typeof id).toBe('string')
  })

  it('stores all fields correctly', () => {
    const a = upsertMemory(TEST_PROJECT, 'topic-c', 'Port should be 3000')
    const b = upsertMemory(TEST_PROJECT, 'topic-d', 'Port should be 4000')

    const id = insertConflict(a.id, b.id, 'conflict_with', 'high')

    const row = db
      .query<ConflictRecord, [string]>('SELECT * FROM memory_conflicts WHERE id = ?')
      .get(id)
    expect(row).not.toBeNull()
    expect(row!.entry_a_id).toBe(a.id)
    expect(row!.entry_b_id).toBe(b.id)
    expect(row!.relation).toBe('conflict_with')
    expect(row!.confidence).toBe('high')
    expect(row!.resolved_at).toBeNull()
    expect(row!.created_at).toBeTruthy()
  })
})

describe('listConflicts', () => {
  it('returns only unresolved conflicts', () => {
    const a = upsertMemory(TEST_PROJECT, 'topic-e', 'Config X')
    const b = upsertMemory(TEST_PROJECT, 'topic-f', 'Config Y not X')

    insertConflict(a.id, b.id, 'conflict_with', 'high')
    const c = upsertMemory(TEST_PROJECT, 'topic-g', 'Unrelated')
    const d = upsertMemory(TEST_PROJECT, 'topic-h', 'Also unrelated')

    const resolvedId = insertConflict(c.id, d.id, 'compatible', 'medium')
    resolveConflict(resolvedId)

    const all = db.query<ConflictRecord, []>('SELECT * FROM memory_conflicts').all()
    const unresolved = listConflicts()

    expect(unresolved.length).toBeLessThan(all.length)
    expect(unresolved.every((r) => r.resolved_at === null)).toBeTrue()
  })

  it('filters by project when projectId is provided', () => {
    const otherProject = 's26-3-other'
    const a = upsertMemory(TEST_PROJECT, 'topic-i', 'Alpha')
    const b = upsertMemory(TEST_PROJECT, 'topic-j', 'Bravo')
    const idA = insertConflict(a.id, b.id, 'related', 'low')

    const c = upsertMemory(otherProject, 'topic-k', 'Charlie')
    const d = upsertMemory(otherProject, 'topic-l', 'Delta')
    const idB = insertConflict(c.id, d.id, 'scoped', 'medium')

    const projectConflicts = listConflicts(TEST_PROJECT)
    const otherConflicts = listConflicts(otherProject)

    expect(projectConflicts.some((r) => r.id === idA)).toBeTrue()
    expect(projectConflicts.some((r) => r.id === idB)).toBeFalse()
    expect(otherConflicts.some((r) => r.id === idB)).toBeTrue()
    expect(otherConflicts.some((r) => r.id === idA)).toBeFalse()
  })

  it('returns empty array when no conflicts', () => {
    const emptyProject = 's26-3-empty'
    expect(listConflicts(emptyProject)).toEqual([])
  })
})

describe('resolveConflict', () => {
  it('sets resolved_at timestamp', () => {
    const a = upsertMemory(TEST_PROJECT, 'topic-m', 'Old value')
    const b = upsertMemory(TEST_PROJECT, 'topic-n', 'New value')
    const id = insertConflict(a.id, b.id, 'supersedes', 'high')

    resolveConflict(id)

    const row = db
      .query<ConflictRecord, [string]>('SELECT * FROM memory_conflicts WHERE id = ?')
      .get(id)
    expect(row!.resolved_at).not.toBeNull()
    expect(row!.resolved_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('is idempotent (updating already resolved does not throw)', () => {
    const a = upsertMemory(TEST_PROJECT, 'topic-o', 'Version 1')
    const b = upsertMemory(TEST_PROJECT, 'topic-p', 'Version 2')
    const id = insertConflict(a.id, b.id, 'compatible', 'low')

    resolveConflict(id)
    resolveConflict(id)

    const row = db
      .query<ConflictRecord, [string]>('SELECT * FROM memory_conflicts WHERE id = ?')
      .get(id)
    expect(row!.resolved_at).not.toBeNull()
  })
})

it('AUD.20 resolves the matched conflict when called with an entry id', () => {
  const a = upsertMemory(TEST_PROJECT, 'aud20-a', 'Old')
  const b = upsertMemory(TEST_PROJECT, 'aud20-b', 'New')
  const id = insertConflict(a.id, b.id, 'supersedes', 'high')
  expect(resolveConflict(a.id)).toBe(true)
  expect(
    db
      .query<{ resolved_at: string | null }, [string]>(
        'SELECT resolved_at FROM memory_conflicts WHERE id = ?',
      )
      .get(id)?.resolved_at,
  ).not.toBeNull()
})

it('AUD.20 deletes memory conflicts with foreign keys enabled', async () => {
  const { deleteMemoryEntry } = await import('../db/memory.ts')
  const prior = db.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()!.foreign_keys
  db.exec('PRAGMA foreign_keys = ON')
  try {
    const a = upsertMemory(TEST_PROJECT, 'aud20-delete-a', 'A')
    const b = upsertMemory(TEST_PROJECT, 'aud20-delete-b', 'B')
    const conflict = insertConflict(a.id, b.id, 'related', 'low')
    expect(deleteMemoryEntry(b.id)).toBe(true)
    expect(db.query('SELECT id FROM memory_conflicts WHERE id = ?').get(conflict)).toBeNull()
    expect(deleteMemoryEntry(a.id)).toBe(true)
  } finally {
    db.exec(`PRAGMA foreign_keys = ${prior}`)
  }
})
