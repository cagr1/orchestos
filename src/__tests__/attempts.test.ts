import { afterEach, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  deleteTaskAttempts,
  finishTaskAttempts,
  pruneAttempts,
  recordAttempt,
  restoreAttempt,
  saveRejected,
} from '../run/attempts.ts'
import { restoreContents, snapshotContents } from '../run/qa.ts'
import { saveTasks, tasksPath as taskFilePath } from '../tasks/loader.ts'
import { type Task, validateTask } from '../tasks/schema.ts'

const roots: string[] = []
const now = Date.parse('2026-12-02T12:00:00Z')
const day = 24 * 60 * 60 * 1000
const attempt = '.orchestos/attempts/run-1'
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'uso703-attempt-')))
  roots.push(root)
  return root
}
function task(status: Task['status'] = 'paused'): Task {
  return {
    id: 'task',
    description: 'work',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status,
    retry_count: 0,
  }
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('save, rollback and resume preserve modified, created, deleted and binary files', () => {
  const root = fixture()
  writeFileSync(join(root, 'out.txt'), 'before')
  writeFileSync(join(root, 'deleted.bin'), Buffer.from([0, 255, 1]))
  const before = snapshotContents(root, ['out.txt', 'new.txt', 'deleted.bin'])
  writeFileSync(join(root, 'out.txt'), 'attempt')
  writeFileSync(join(root, 'new.txt'), 'created')
  rmSync(join(root, 'deleted.bin'))
  expect(saveRejected(root, attempt, 'task', before)).toBe(attempt)
  const manifest = JSON.parse(readFileSync(join(root, attempt, 'manifest.json'), 'utf8'))
  expect(manifest.files.find((entry: { path: string }) => entry.path === 'out.txt')).toMatchObject({
    before: createHash('sha256').update('before').digest('hex'),
    saved: createHash('sha256').update('attempt').digest('hex'),
    created: false,
    deleted: false,
  })
  expect(manifest.files.find((entry: { path: string }) => entry.path === 'new.txt')).toMatchObject({
    before: null,
    created: true,
  })
  expect(
    manifest.files.find((entry: { path: string }) => entry.path === 'deleted.bin'),
  ).toMatchObject({ saved: null, deleted: true })
  restoreContents(root, before)
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('before')
  expect(existsSync(join(root, 'new.txt'))).toBe(false)
  expect(readFileSync(join(root, 'deleted.bin'))).toEqual(Buffer.from([0, 255, 1]))
  expect(restoreAttempt(root, attempt, 'task')).toEqual([])
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('attempt')
  expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('created')
  expect(existsSync(join(root, 'deleted.bin'))).toBe(false)
})

test('resume refuses to overwrite user changes, including newly created files', () => {
  const root = fixture()
  writeFileSync(join(root, 'out.txt'), 'before')
  const before = snapshotContents(root, ['out.txt', 'new.txt'])
  writeFileSync(join(root, 'out.txt'), 'attempt')
  writeFileSync(join(root, 'new.txt'), 'attempt')
  saveRejected(root, attempt, 'task', before)
  restoreContents(root, before)
  writeFileSync(join(root, 'out.txt'), 'user edit')
  writeFileSync(join(root, 'new.txt'), 'user file')
  expect(restoreAttempt(root, attempt, 'task')).toEqual(['out.txt', 'new.txt'])
  expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('user edit')
  expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('user file')
})

test('no writes creates no saved attempt; invalid paths and wrong owners fail closed', () => {
  const root = fixture()
  expect(saveRejected(root, attempt, 'task', snapshotContents(root, ['out.txt']))).toBeUndefined()
  expect(existsSync(join(root, attempt))).toBe(false)
  expect(() => validateTask({ ...task(), saved_attempt: '../outside' }, 0)).toThrow('saved_attempt')
  expect(() =>
    validateTask({ ...task(), saved_attempt: '.orchestos/attempts/../outside' }, 0),
  ).toThrow('saved_attempt')
  const before = snapshotContents(root, ['out.txt'])
  writeFileSync(join(root, 'out.txt'), 'attempt')
  saveRejected(root, attempt, 'task', before)
  expect(() => restoreAttempt(root, attempt, 'other')).toThrow('another task')
})

test('pruning respects the 30 day boundary, terminal time and missing tasks', () => {
  const root = fixture()
  saveTasks(root, { version: 1, project: 'test', tasks: [task('done')] })
  recordAttempt(root, attempt, 'task')
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 30 * day })
  expect(existsSync(join(root, attempt))).toBe(true)
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 30 * day - 1 })
  expect(existsSync(join(root, attempt))).toBe(false)
  recordAttempt(root, attempt, 'missing')
  utimesSync(join(root, attempt), (now - 31 * day) / 1000, (now - 31 * day) / 1000)
  pruneAttempts(root, { now: () => now, finishedAt: () => undefined })
  expect(existsSync(join(root, attempt))).toBe(false)
})

for (const status of ['paused', 'pending', 'running', 'blocked', 'failed_permanent'] as const) {
  test(`pruning preserves ${status} attempts regardless of age`, () => {
    const root = fixture()
    saveTasks(root, { version: 1, project: 'test', tasks: [task(status)] })
    recordAttempt(root, attempt, 'task')
    pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
    expect(existsSync(join(root, attempt))).toBe(true)
  })
}

test('pruning leaves legacy folders, unreadable tasks and symlinks intact', () => {
  const root = fixture()
  const outside = fixture()
  saveTasks(root, { version: 1, project: 'test', tasks: [task('failed')] })
  recordAttempt(outside, attempt, 'task')
  mkdirSync(join(root, '.orchestos/attempts/legacy'), { recursive: true })
  utimesSync(
    join(root, '.orchestos/attempts/legacy'),
    (now - 90 * day) / 1000,
    (now - 90 * day) / 1000,
  )
  symlinkSync(join(outside, attempt), join(root, '.orchestos/attempts/link'))
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
  expect(existsSync(join(root, '.orchestos/attempts/legacy'))).toBe(true)
  expect(existsSync(join(root, '.orchestos/attempts/link'))).toBe(true)
  expect(existsSync(join(outside, attempt))).toBe(true)
  recordAttempt(root, attempt, 'task')
  utimesSync(join(root, attempt), (now - 90 * day) / 1000, (now - 90 * day) / 1000)
  writeFileSync(taskFilePath(root), 'invalid: [')
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
  expect(existsSync(join(root, attempt))).toBe(true)
})

test('deleting a task removes only its owned attempts', () => {
  const root = fixture()
  recordAttempt(root, attempt, 'task')
  recordAttempt(root, '.orchestos/attempts/other', 'other')
  deleteTaskAttempts(root, 'task')
  expect(existsSync(join(root, attempt))).toBe(false)
  expect(existsSync(join(root, '.orchestos/attempts/other'))).toBe(true)
})

test('legacy attempts never expose nested foreign task.json files to cleanup', () => {
  const root = fixture()
  saveTasks(root, { version: 1, project: 'test', tasks: [task('done')] })
  const legacy = '.orchestos/attempts/legacy/project'
  mkdirSync(join(root, legacy), { recursive: true })
  writeFileSync(join(root, legacy, 'task.json'), JSON.stringify({ taskId: 'task' }))
  recordAttempt(root, '.orchestos/attempts/unmarked', 'task')
  writeFileSync(
    join(root, '.orchestos/attempts/unmarked/task.json'),
    JSON.stringify({ taskId: 'task' }),
  )
  recordAttempt(root, '.orchestos/attempts/legacy/nested', 'task')
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
  deleteTaskAttempts(root, 'task')
  expect(existsSync(join(root, legacy, 'task.json'))).toBe(true)
  expect(existsSync(join(root, '.orchestos/attempts/unmarked/task.json'))).toBe(true)
  expect(existsSync(join(root, '.orchestos/attempts/legacy/nested/task.json'))).toBe(true)
})

test('branch attempts retain their ownership marker when finished', () => {
  const root = fixture()
  const branch = '.orchestos/attempts/orchestos/task/1796212800000'
  recordAttempt(root, branch, 'task')
  finishTaskAttempts(root, 'task')
  expect(JSON.parse(readFileSync(join(root, branch, 'task.json'), 'utf8'))).toEqual({
    kind: 'orchestos-attempt',
    taskId: 'task',
    finishedAt: expect.any(Number),
  })
  deleteTaskAttempts(root, 'task')
  expect(existsSync(join(root, branch))).toBe(false)
})

test('an invalid JSON marker does not prevent pruning other attempts', () => {
  const root = fixture()
  saveTasks(root, { version: 1, project: 'test', tasks: [task('done')] })
  recordAttempt(root, '.orchestos/attempts/a-broken', 'task')
  recordAttempt(root, '.orchestos/attempts/b-valid', 'task')
  writeFileSync(join(root, '.orchestos/attempts/a-broken/task.json'), '{')
  pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
  expect(existsSync(join(root, '.orchestos/attempts/a-broken'))).toBe(true)
  expect(existsSync(join(root, '.orchestos/attempts/b-valid'))).toBe(false)
})

test('a removal failure does not prevent pruning other attempts', () => {
  const root = fixture()
  saveTasks(root, { version: 1, project: 'test', tasks: [task('done')] })
  const broken = join(root, '.orchestos/attempts/a-broken')
  recordAttempt(root, '.orchestos/attempts/a-broken', 'task')
  recordAttempt(root, '.orchestos/attempts/b-valid', 'task')
  const originalRemove = fs.rmSync
  const remove = spyOn(fs, 'rmSync').mockImplementation((path, options) => {
    if (path === broken) throw new Error('removal failed')
    originalRemove(path, options)
  })
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    pruneAttempts(root, { now: () => now, finishedAt: () => now - 90 * day })
    expect(remove).toHaveBeenCalledWith(broken, { recursive: true, force: true })
    expect(existsSync(broken)).toBe(true)
    expect(existsSync(join(root, '.orchestos/attempts/b-valid'))).toBe(false)
    expect(error).toHaveBeenCalledWith(`[attempts] Could not prune ${broken}`, expect.any(Error))
  } finally {
    remove.mockRestore()
    error.mockRestore()
  }
})
