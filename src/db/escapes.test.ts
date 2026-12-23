import { expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleApiEscapeDelete, handleApiUsage } from '../dashboard/handlers/usage.ts'
import { insertChatTurnStep, listChatTurnSteps } from './chat-turn-steps.ts'
import { deleteEscape, escapeStats, recordEscape } from './escapes.ts'
import { getProject, purgeProject, upsertProject } from './projects.ts'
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
