import { afterEach, expect, test } from 'bun:test'
import { db } from '../db/sqlite.ts'
import { relevantLessons } from './relevance.ts'
import {
  approveInstinct,
  capLessons,
  deleteInstinct,
  getInstinct,
  insertInstinct,
  LESSON_MAX_COUNT,
  listApplicable,
  setInstinctStatus,
  sweepStaleLessons,
} from './store.ts'
import { lessonUsage } from './usage.ts'

const ids: string[] = []
const runIds: string[] = []
function lesson(trigger: string, action: string, verified = true) {
  const row = insertInstinct({ trigger, action, verified, source: verified ? 'manual' : 'auto' })
  ids.push(row.id)
  return row
}
afterEach(() => {
  for (const id of ids.splice(0)) deleteInstinct(id)
  for (const id of runIds.splice(0)) db.run('DELETE FROM runs WHERE id = ?', [id])
  db.run("DELETE FROM projects WHERE id IN ('usage-a', 'usage-b')")
})

test('only lessons sharing a word with the task enter, in ES, EN and accented identifiers', () => {
  const es = lesson('tocas la migración', 'haz un respaldo')
  const en = lesson('editing the parser', 'run its fixtures')
  const id = lesson('calling validarSesión', 'await the result')
  const foreign = lesson('styling buttons for a project task', 'use tokens from the file')
  const all = [es, en, id, foreign]
  const picked = (text: string) => relevantLessons(all, text).map((l) => l.id)
  expect(picked('Ajustar las MIGRACIONES del proyecto')).toEqual([es.id])
  expect(picked('Fix the Parsers in this project task file')).toEqual([en.id])
  expect(picked('revisar validar_sesion.ts')).toEqual([id.id])
  expect(picked('write a task for the project file')).toEqual([])
  const were = lesson('were parser fixtures stale', 'refresh fixtures')
  expect(relevantLessons([were], 'Were invoices paid?')).toEqual([])
})

test('caps count the trigger too', () => {
  const rows = Array.from({ length: LESSON_MAX_COUNT + 1 }, (_, n) => lesson(`cap ${n}`, 'x'))
  expect(capLessons(rows)).toHaveLength(LESSON_MAX_COUNT)
  const long = lesson('y'.repeat(4000), 'z')
  const short = lesson('short', 'fits')
  expect(capLessons([long, short])).toEqual([short])
})

test('approving puts a proposal in use whatever its stored confidence', () => {
  const row = lesson('low confidence proposal', 'x', false)
  db.run('UPDATE instincts SET confidence = 0.3 WHERE id = ?', [row.id])
  approveInstinct(row.id)
  expect(listApplicable().map((l) => l.id)).toContain(row.id)
})

test('turning an old lesson on does not switch it off on the next read', () => {
  const row = lesson('ancient lesson', 'x')
  db.run('UPDATE instincts SET created_at = ?, last_injected_at = ? WHERE id = ?', [
    '2000-01-01',
    '2000-01-02',
    row.id,
  ])
  setInstinctStatus(row.id, 'active')
  sweepStaleLessons()
  expect(getInstinct(row.id)?.status).toBe('active')
})

test('counts repeated failures by matching reason, per project', () => {
  const row = lesson('editing the parser', 'update parser fixtures')
  for (const project of ['usage-a', 'usage-b'])
    db.run(
      'INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)',
      [project, `/tmp/${project}`, '{}', '', 'now'],
    )
  const run = (id: string, project: string, status: string, reason: string | null) => {
    runIds.push(id)
    db.run(
      `INSERT INTO runs (id, project_id, prompt, task_class, model, provider, task_id, status, qa_reason, instinct_ids_json, created_at)
       VALUES (?, ?, 'p', 'c', 'm', 'p', 't', ?, ?, ?, ?)`,
      [id, project, status, reason, JSON.stringify([row.id]), id],
    )
  }
  run('usage-1', 'usage-a', 'done', null)
  run('usage-2', 'usage-a', 'failed', 'parser fixtures are stale')
  run('usage-3', 'usage-a', 'failed', 'network timeout while fetching')
  run('usage-4', 'usage-b', 'failed', 'parser fixtures are stale')
  expect(lessonUsage([row], 'usage-a').get(row.id)).toEqual({
    usedRuns: 3,
    repeatedRuns: 1,
    lastRepeatedRunId: 'usage-2',
  })
})
