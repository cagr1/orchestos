import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tasksPath as taskFilePath } from '../../tasks/loader.ts'
import { requestTaskRun } from './chat.ts'

const roots: string[] = []
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

function project(config: string, output: string, existing: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-run-task-'))
  roots.push(root)
  writeFileSync(join(root, 'orchestos.config.yaml'), config)
  if (existing) writeFileSync(join(root, output), 'x')
  writeFileSync(
    taskFilePath(root),
    `version: 1\nproject: t\ntasks:\n  - id: task-a\n    description: A\n    executor: openrouter\n    input: []\n    output: [${output}]\n    depends_on: []\n    status: pending\n    retry_count: 0\n`,
  )
  return root
}

test('run_task no retiene por output existente sin permisos Manual', async () => {
  const root = project('permissionMode: yolo\n', 'out.txt', true)
  const result = await requestTaskRun(
    { ok: true, task_id: 'task-a' },
    root,
    null,
    'no-such-session',
  )
  expect(result).toEqual({ error: expect.stringContaining('Session does not belong to project') })
})

test('run_task no lanza con permisos Manual', async () => {
  const root = project('permissionMode: manual\n', 'out.txt', false)
  const result = await requestTaskRun({ ok: true, task_id: 'task-a' }, root, null, undefined)
  expect(result).toEqual({ error: expect.stringContaining('waits for the user to click Run') })
})

test('run_task con intentos agotados exige causa y método nuevo', async () => {
  const root = project('permissionMode: yolo\n', 'out.txt', false)
  const path = taskFilePath(root)
  writeFileSync(path, readFileSync(path, 'utf8').replace('retry_count: 0', 'retry_count: 3'))
  const result = await requestTaskRun(
    { ok: true, task_id: 'task-a', cause: 'x' },
    root,
    null,
    undefined,
  )
  expect(result).toEqual({ error: expect.stringContaining('needs new_method') })
})

test('run_task sobre failed_permanent pide diagnóstico y con él relanza', async () => {
  const root = project('permissionMode: yolo\n', 'out.txt', false)
  const path = taskFilePath(root)
  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace('status: pending', 'status: failed_permanent'),
  )
  expect(await requestTaskRun({ ok: true, task_id: 'task-a' }, root, null, undefined)).toEqual({
    error: expect.stringContaining('needs cause and new_method'),
  })
  // La sesión inexistente corta antes de lanzar: basta para ver que pasó los filtros.
  const result = await requestTaskRun(
    { ok: true, task_id: 'task-a', cause: 'x', new_method: 'y' },
    root,
    null,
    'no-such-session',
  )
  expect(result).toEqual({ error: expect.stringContaining('Session does not belong to project') })
})
