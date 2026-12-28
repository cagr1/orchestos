import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import {
  checkProblem,
  type EscapedFix,
  findRepeats,
  type RepeatedTask,
  repeatedTasks,
  repeatsNotice,
} from './method-repeats.ts'

const files: Record<string, string> = {
  'src/a.test.ts': "test('para al segundo rechazo', () => {})",
  'AGENTS.md': 'para al segundo rechazo',
}
const read = (path: string) => files[path] ?? null
const task = (failed: number): RepeatedTask => ({
  task: 'chat-1',
  project: '/p',
  failed,
  kinds: 'qa',
  last: '2026-10-05T00:00:00Z',
})
const fix = (sha: string, hasCheck: boolean): EscapedFix => ({
  item: 'A.1',
  sha,
  why: 'w',
  hasCheck,
})
const opened = (input: Partial<Parameters<typeof findRepeats>[0]>) =>
  findRepeats({ tasks: [], fixes: [], checks: [], read, ...input }).map(({ open }) => open)

test('una tarea que pasó del tope sin check está abierta; con check, cerrada', () => {
  expect(opened({ tasks: [task(5)] })).toEqual(['sin check'])
  const check = 'src/a.test.ts#para al segundo rechazo'
  expect(opened({ tasks: [task(5)], checks: [{ case: 'chat-1', check, failed: 5 }] })).toEqual([''])
})

test('si vuelve a fallar después de registrar el check, se reabre', () => {
  const checks = [{ case: 'chat-1', check: 'src/a.test.ts#para al segundo rechazo', failed: 5 }]
  expect(opened({ tasks: [task(6)], checks })).toEqual(['volvió a fallar: 5 → 6 con el check'])
})

test('una lección en texto, un archivo que no existe o una prueba borrada no son un check', () => {
  expect(checkProblem('AGENTS.md#para al segundo rechazo', read)).toContain('no es un test')
  expect(checkProblem('src/b.test.ts#x', read)).toContain('no existe')
  expect(checkProblem('src/a.test.ts#otra', read)).toContain('no contiene')
  expect(checkProblem('src/a.test.ts', read)).toContain('falta decir')
})

test('un ítem que falla dos veces tras cerrarse exige check en cada arreglo', () => {
  expect(opened({ fixes: [fix('s1', false)] })).toEqual([])
  expect(opened({ fixes: [fix('s1', true), fix('s2', true)] })).toEqual([''])
  expect(opened({ fixes: [fix('s1', false), fix('s2', true)] })).toEqual(['s1 sin check (w)'])
  const checks = [{ case: 's1', check: 'src/a.test.ts#para al segundo rechazo' }]
  expect(opened({ fixes: [fix('s1', false), fix('s2', true)], checks })).toEqual([''])
})

test('cuenta por tarea los fallos por encima del tope y deja fuera los proyectos purgados', () => {
  const database = new Database(':memory:')
  database.run('CREATE TABLE projects (id TEXT, path TEXT)')
  database.run(
    'CREATE TABLE runs (project_id TEXT, task_id TEXT, status TEXT, failure_kind TEXT, created_at TEXT)',
  )
  database.run("INSERT INTO projects VALUES ('p1', '/real')")
  const add = (project: string, id: string, status: string, times: number) => {
    for (let i = 0; i < times; i++)
      database.run("INSERT INTO runs VALUES (?, ?, ?, 'qa', '2026-10-05')", [project, id, status])
  }
  add('p1', 'mala', 'failed', 4)
  add('p1', 'en-el-tope', 'failed', 3)
  add('p1', 'sana', 'done', 9)
  add('gate', 'purgada', 'failed', 9)
  expect(repeatedTasks(database)).toEqual([
    { task: 'mala', project: '/real', failed: 4, kinds: 'qa', last: '2026-10-05' },
  ])
  database.close()
})

test('el arranque solo habla si hay algo abierto', () => {
  expect(repeatsNotice([{ case: 'a', detail: '', open: '' }])).toBe('')
  expect(repeatsNotice([{ case: 'a', detail: '', open: 'sin check' }])).toContain('sin check: a')
})
