import { afterEach, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderTaskUserRequest } from '../prompts/task-text.ts'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-loader-test-'))
  tempDirs.push(root)
  return root
}

import {
  hashFile,
  loadTasks,
  mutateTasks,
  saveTasks,
  tasksPath as taskFilePath,
  updateTaskStatus,
  withoutUserRequests,
} from './loader.ts'

function fixture(root: string) {
  const file = {
    version: 1 as const,
    project: 'fixture',
    tasks: ['one', 'two', 'three', 'four'].map((id) => ({
      id,
      description: id,
      executor: 'openrouter' as const,
      input: [],
      output: [`${id}.txt`],
      depends_on: [],
      status: 'pending' as const,
      retry_count: 0,
    })),
  }
  saveTasks(root, file)
  return file
}

it('rejects an invalid task file before writing tasks.yaml', () => {
  const root = tempRoot()
  const path = taskFilePath(root)
  const original = 'version: 1\nproject: fixture\ntasks: []\n'
  writeFileSync(path, original)

  expect(() =>
    saveTasks(root, {
      version: 1,
      project: 'fixture',
      tasks: [
        {
          id: 'missing-output',
          description: 'Invalid task',
          executor: 'openrouter',
          input: [],
          output: [],
          depends_on: [],
          status: 'pending',
          retry_count: 0,
        },
      ],
    }),
  ).toThrow('tasks.yaml[0]: "output" must be a non-empty array — this is the contract')

  expect(readFileSync(path, 'utf8')).toBe(original)
})

it('saveTasks preserves the optimistic conflict error inside its lock', () => {
  const root = tempRoot()
  fixture(root)
  const staleHash = hashFile(taskFilePath(root))
  updateTaskStatus(root, 'one', { retry_reason: 'newer' })
  expect(() => saveTasks(root, loadTasks(root), staleHash)).toThrow(
    /tasks.yaml conflict: file changed since last read/,
  )
})

it('mutateTasks does not write when its callback throws and updateTaskStatus never recreates missing tasks', () => {
  const root = tempRoot()
  fixture(root)
  const before = readFileSync(taskFilePath(root), 'utf8')
  expect(() =>
    mutateTasks(root, (file) => {
      file.tasks.pop()
      throw new Error('abort mutation')
    }),
  ).toThrow('abort mutation')
  expect(readFileSync(taskFilePath(root), 'utf8')).toBe(before)
  mutateTasks(root, (file) => {
    file.tasks = file.tasks.filter((task) => task.id !== 'one')
  })
  expect(() => updateTaskStatus(root, 'one', { retry_reason: 'should not return' })).toThrow(
    'Task "one" not found in tasks.yaml',
  )
  expect(loadTasks(root).tasks.some((task) => task.id === 'one')).toBe(false)
})

it('NORTE.2.17 listing tasks leaves out the literal user request', () => {
  const yaml = [
    'version: 1',
    'project: fixture',
    'tasks:',
    '  - id: one',
    '    description: visible',
    '    user_request:',
    '      text: |-',
    '        only for the executor',
    '      images: [/tmp/private.png]',
  ].join('\n')
  const listed = withoutUserRequests(yaml)
  expect(listed).toContain('visible')
  expect(listed).not.toMatch(/only for the executor|private\.png|user_request/)
})

it('NORTE.2.17 a very long request reaches the agent bounded, with its start and its end', () => {
  const text = `KEEP-START ${'<div></div>'.repeat(20_000)} KEEP-END`
  const rendered = renderTaskUserRequest({ text })
  expect(rendered.length).toBeLessThan(9_000)
  expect(rendered).toContain('KEEP-START')
  expect(rendered).toContain('KEEP-END')
})
