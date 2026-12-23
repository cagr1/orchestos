import { expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runRecordToRow } from '../dashboard/handlers/runs.ts'
import {
  handleApiEscapeDelete,
  handleApiEscapeScenarioDelete,
  handleApiUsage,
} from '../dashboard/handlers/usage.ts'
import { insertChatTurnStep, listChatTurnSteps } from './chat-turn-steps.ts'
import { deleteEscape, escapeScenarios, escapeStats, recordEscape } from './escapes.ts'
import { getProject, purgeProject, upsertProject } from './projects.ts'
import type { RunRecord } from './runs.ts'
import { db } from './sqlite.ts'

const task = (id: string, status: string, kind: string) => `
  - id: ${id}
    title: Title ${id}
    description: Task ${id}
    executor: openrouter
    input: []
    output: [out.txt]
    acceptance_criteria:
      - ${kind}
    depends_on: []
    status: ${status}
    retry_count: 0`
const file = '{ kind: file, text: exists, path: out.txt }'

function project(tasks: string) {
  const root = mkdtempSync(join(tmpdir(), 'escapes-'))
  mkdirSync(join(root, '.orchestos'))
  writeFileSync(join(root, '.orchestos/tasks.yaml'), `version: 1\nproject: test\ntasks:${tasks}\n`)
  upsertProject(root, {} as Parameters<typeof upsertProject>[1], '')
  return { root, id: String(getProject(root)?.id) }
}

const count = (projectId: string) =>
  db
    .query<{ n: number }, [string]>('SELECT COUNT(*) AS n FROM escapes WHERE project_id = ?')
    .get(projectId)?.n

it('records only done tasks of the project, counts each task once, undoes and purges', async () => {
  const one = project(
    task('a', 'done', file) +
      task('b', 'done', file) +
      task('judged', 'done', '{ kind: judgment, text: nice }') +
      task('seen', 'done', '{ kind: visual, text: nice }') +
      task('open', 'pending', file),
  )
  const other = project(task('z', 'done', file))
  const gone = project(task('g', 'done', file))
  rmSync(gone.root, { recursive: true, force: true })
  const record = (taskId: string) =>
    recordEscape({
      projectId: one.id,
      root: one.root,
      taskId,
      note: 'broken',
      source: 'chat',
      message: 'broken',
    })
  try {
    for (const taskId of ['open', 'z', 'missing']) expect(record(taskId)).toBeNull()
    const first = record('a')
    expect(first?.title).toBe('Title a')
    expect(record('a')).toBeNull()
    record('judged')
    const stat = () => escapeStats().find((row) => row.projectId === one.id)
    expect(stat()).toMatchObject({ escaped: 1, done: 2 })
    expect(escapeStats().some((row) => row.projectId === gone.id)).toBe(false)

    const usage = (await (await handleApiUsage(one.root)).json()) as { escapes: unknown[] }
    expect(usage.escapes).toContainEqual(stat())

    expect(deleteEscape(String(first?.id), other.id)).toBe(false)
    expect(handleApiEscapeDelete(String(first?.id), one.id).status).toBe(200)
    expect(handleApiEscapeDelete(String(first?.id), one.id).status).toBe(404)
    expect(count(one.id)).toBe(1)
    expect(record('a')?.title).toBe('Title a')
    expect(count(one.id)).toBe(2)
    purgeProject(one.id)
    expect(count(one.id)).toBe(0)
  } finally {
    for (const entry of [one, other, gone]) {
      purgeProject(entry.id)
      rmSync(entry.root, { recursive: true, force: true })
    }
  }
})

it('undoing an escape takes its chat notice with it', () => {
  const one = project(task('a', 'done', file))
  const sessionId = crypto.randomUUID()
  const notices = () => listChatTurnSteps(sessionId).map((step) => step.type)
  db.run('PRAGMA foreign_keys = OFF')
  try {
    const escaped = recordEscape({
      projectId: one.id,
      root: one.root,
      taskId: 'a',
      note: 'broken',
      source: 'chat',
      message: 'broken',
    })
    if (!escaped) throw new Error('escape was not recorded')
    const turn = { sessionId, turnId: 'turn' }
    const notice = { kind: 'unknown', message: 'Escape recorded: Title a' } as const
    insertChatTurnStep({
      ...turn,
      seq: 1,
      type: 'notice',
      notice: { ...notice, escape: { id: escaped.id, projectId: one.id } },
    })
    insertChatTurnStep({ ...turn, seq: 2, type: 'notice', notice })
    insertChatTurnStep({ ...turn, seq: 3, type: 'text', detail: 'not json' })
    expect(deleteEscape(escaped.id, one.id)).toBe(true)
    expect(notices()).toEqual(['notice', 'text'])
  } finally {
    db.run('DELETE FROM chat_turn_steps WHERE session_id = ?', [sessionId])
    db.run('PRAGMA foreign_keys = ON')
    purgeProject(one.id)
    rmSync(one.root, { recursive: true, force: true })
  }
})

it('keeps the complaint without a bad scenario; Undo and Remove drop it, only in its project', () => {
  const one = project(task('a', 'done', file) + task('b', 'done', file))
  const other = project(task('z', 'done', file))
  const message = 'The history page shows nothing'
  const scenario = {
    title: 'History opens',
    quote: 'history page shows',
    steps: [
      { action: 'goto', path: '/out.txt' },
      { action: 'expect', text: 'History' },
    ],
  }
  const record = (taskId: string, value: unknown) =>
    recordEscape({
      projectId: one.id,
      root: one.root,
      taskId,
      note: 'broken',
      source: 'chat',
      message,
      scenario: value,
    })
  try {
    const bad = record('a', { ...scenario, quote: 'never said this' })
    expect(bad?.title).toBe('Title a')
    expect(bad?.scenario).toBeUndefined()
    expect(escapeScenarios(one.id)).toEqual([])

    const good = record('b', scenario)
    expect(good?.scenario).toBe('History opens')
    expect(escapeScenarios(one.id).map((row) => row.escapeId)).toEqual([String(good?.id)])
    expect(escapeScenarios(other.id)).toEqual([])
    expect(handleApiEscapeScenarioDelete(String(good?.id), other.id).status).toBe(404)
    expect(escapeScenarios(one.id)).toHaveLength(1)
    // Una corrida ya guardada deja de mostrarlo al quitarlo.
    const shown = () =>
      runRecordToRow({
        project_id: one.id,
        checks_json: JSON.stringify([
          {
            scenarios: [
              { escapeId: good?.id, title: 'History opens', status: 'fail', detail: 'not found' },
            ],
          },
        ]),
      } as RunRecord).scenarios
    expect(shown()).toHaveLength(1)
    expect(handleApiEscapeScenarioDelete(String(good?.id), one.id).status).toBe(200)
    expect(shown()).toEqual([])
    expect(escapeScenarios(one.id)).toEqual([])
    expect(count(one.id)).toBe(2)

    deleteEscape(String(good?.id), one.id)
    // Sin `goto` empezaría en la página de la tarea que lo corra después.
    const { steps, ...rest } = scenario
    const homeless = record('b', { ...rest, steps: steps.slice(1) })
    expect(escapeScenarios(one.id)[0]?.scenario.steps[0]).toEqual({ action: 'goto', path: '/' })
    deleteEscape(String(homeless?.id), one.id)
    const again = record('b', scenario)
    deleteEscape(String(again?.id), one.id)
    expect(escapeScenarios(one.id)).toEqual([])
  } finally {
    for (const entry of [one, other]) {
      purgeProject(entry.id)
      rmSync(entry.root, { recursive: true, force: true })
    }
  }
})
