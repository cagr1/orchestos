import { afterEach, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createTaskRecord } from '../dashboard/handlers/tasks.ts'
import { runGraph } from '../run/graph-runner.ts'
import { loadTasks, tasksPath, updateTaskStatus } from '../tasks/loader.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function git(root: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  return result.stdout.toString().trim()
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-task-state-'))
  dirs.push(root)
  git(root, 'init', '-q')
  writeFileSync(join(root, 'README.md'), 'fixture\n')
  git(root, 'add', 'README.md')
  git(
    root,
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'initial',
  )
  return root
}

it('creates, runs and completes a task without committing task state', async () => {
  const root = fixture()
  const before = git(root, 'log', '--format=%H %s')
  expect(
    createTaskRecord(root, {
      id: 'one',
      description: 'Fixture',
      output: ['result.txt'],
      executor: 'openrouter',
    }),
  ).toEqual({ id: 'one' })
  expect(git(root, 'status', '--porcelain')).toBe('')
  let launched = false
  const result = await runGraph({
    projectRoot: root,
    contextText: '',
    sandboxMode: 'cwd',
    runTaskFn: async () => {
      launched = true
      expect(loadTasks(root).tasks[0]?.status).toBe('running')
      expect(git(root, 'status', '--porcelain')).toBe('')
      return {
        status: 'done',
        runId: 'fixture',
        qaVerdict: 'pass',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: 0,
        contextWarnings: [],
      }
    },
  })
  expect(launched).toBe(true)
  expect(result.tasks[0]?.outcome).toBe('completed')
  expect(loadTasks(root).tasks[0]?.status).toBe('done')
  expect(git(root, 'log', '--format=%H %s')).toBe(before)
  expect(git(root, 'status', '--porcelain')).toBe('')
  expect(existsSync(resolve(root, 'tasks.yaml'))).toBe(false)
  expect(existsSync(join(root, '.gitignore'))).toBe(false)
})

it('copies legacy tasks once and preserves the user file and history', () => {
  const root = fixture()
  const legacy = 'version: 1\nproject: fixture\ntasks: []\n'
  writeFileSync(resolve(root, 'tasks.yaml'), legacy)
  git(root, 'add', 'tasks.yaml')
  git(
    root,
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'user tasks',
  )
  const before = git(root, 'log', '--format=%H %s')
  expect(loadTasks(root).tasks).toEqual([])
  expect(readFileSync(tasksPath(root), 'utf8')).toBe(legacy)
  writeFileSync(resolve(root, 'tasks.yaml'), 'user changes\n')
  expect(loadTasks(root).tasks).toEqual([])
  expect(readFileSync(resolve(root, 'tasks.yaml'), 'utf8')).toBe('user changes\n')
  expect(git(root, 'log', '--format=%H %s')).toBe(before)
  expect(git(root, 'status', '--porcelain')).toBe('M tasks.yaml')
})

it('shares task state and the lock with a worktree born from HEAD', () => {
  const root = fixture()
  expect(
    createTaskRecord(root, {
      id: 'one',
      description: 'Fixture',
      output: ['result.txt'],
      executor: 'openrouter',
    }),
  ).toEqual({ id: 'one' })
  const worktree = join(root, '.orchestos', 'worktrees', 'fixture')
  git(root, 'worktree', 'add', '-b', 'fixture', worktree)
  expect(existsSync(join(worktree, '.orchestos', 'tasks.yaml'))).toBe(false)
  expect(resolve(tasksPath(worktree))).toBe(resolve(tasksPath(root)))
  updateTaskStatus(worktree, 'one', { status: 'running' })
  expect(loadTasks(root).tasks[0]?.status).toBe('running')
  updateTaskStatus(worktree, 'one', { status: 'done' })
  expect(loadTasks(root).tasks[0]?.status).toBe('done')
  expect(git(worktree, 'status', '--porcelain')).toBe('')
  expect(git(root, 'status', '--porcelain')).toBe('')
  expect(git(root, 'rev-list', '--count', 'HEAD')).toBe('1')
})
