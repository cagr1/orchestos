import { expect, test } from 'bun:test'
import { taskReason } from '../../lib/taskReason'
import type { TaskItem } from '../../types/orchestos'
import { groupTasks, searchTasks } from './task-list'

const task = (id: string, status: TaskItem['status'], lastRunAt?: string) =>
  ({ id, status, lastRunAt }) as TaskItem

test('groups hide when empty and put the most recent first', () => {
  const groups = groupTasks([
    task('old', 'failed', '2026-01-01T00:00:00Z'),
    task('new', 'paused', '2026-02-01T00:00:00Z'),
    task('a', 'done'),
    task('b', 'done'),
  ])
  expect(groups.map(({ title, tasks }) => [title, tasks.map(({ id }) => id)])).toEqual([
    ['Needs attention', ['new', 'old']],
    ['Done', ['b', 'a']],
  ])
})

test('the real commit failure of this repo reads as one sentence', () => {
  const retryReason = [
    'unexpected: git commit failed in worktree: 🧭 Verificando protocolo de agentes y hooks...',
    '$ bun run scripts/agent-preflight.ts --hooks-only',
    '✓ Hooks instalados y sincronizados',
    '🔒 Verificando candado de un escritor por árbol...',
    'Un árbol, un escritor: otra sesión (codex, codex) escribe en E:/repo desde hace 2 min.',
    '✗ Commit rechazado: otro agente tiene el candado de este árbol (AGENTS.md § Un árbol, un escritor).',
  ].join('\n')
  expect(taskReason({ retryReason })).toBe(
    'Git commit failed in worktree: Commit rechazado: otro agente tiene el candado de este árbol',
  )
})

test('a failed first line is the reason, not the hint after it', () => {
  expect(
    taskReason({ retryReason: '❌ Commit rechazado por otro agente\nRun bun install to retry' }),
  ).toBe('Commit rechazado por otro agente')
})

test('a plain reason keeps its first sentence', () => {
  expect(taskReason({ retryReason: 'QA no pudo revisar: timeout' })).toBe(
    'QA no pudo revisar: timeout',
  )
  expect(taskReason({ retryReason: 'Check failed. Exit 1.' })).toBe('Check failed.')
  expect(taskReason({})).toBe('')
})

test('search matches title, description and id', () => {
  const tasks = [
    { id: 'T-1', title: 'Login form', description: '' },
    { id: 'T-2', description: 'Fix the logout button' },
  ] as TaskItem[]
  const ids = (query: string) => searchTasks(tasks, query).map(({ id }) => id)
  expect(ids('login')).toEqual(['T-1'])
  expect(ids('LOGOUT')).toEqual(['T-2'])
  expect(ids('t-2')).toEqual(['T-2'])
  expect(ids('  ')).toEqual(['T-1', 'T-2'])
  expect(ids('nothing')).toEqual([])
})
