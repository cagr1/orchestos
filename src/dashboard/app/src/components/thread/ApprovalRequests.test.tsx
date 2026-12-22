import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { agentIndicator } from '../common/AgentStatusIcon'
import { ApprovalRequests } from './ApprovalRequests'
import { TaskCard } from './TaskCard'
import type { TaskCardData } from './taskCards'

const approvals = [
  { runId: 'run', approvalId: 'a', kind: 'command' as const, detail: { command: 'git push' } },
]

test('a task card and a chat turn render the same block; only the task offers Always', () => {
  const chat = renderToStaticMarkup(createElement(ApprovalRequests, { approvals, runId: 'run' }))
  const task = renderToStaticMarkup(
    createElement(ApprovalRequests, { approvals, runId: 'run', allowAlways: true }),
  )
  const card: TaskCardData = {
    taskId: 't',
    anchorId: '1',
    description: 'Publish',
    state: 'running',
    actionKey: '1',
    reports: [],
    anchorText: '',
    showAnchorText: false,
  }
  const rendered = renderToStaticMarkup(
    createElement(TaskCard, { card, approvals, activeRunId: 'run' }),
  )
  expect(rendered).toContain(task)
  expect(chat).toContain('git push')
  expect(chat).toContain('Reject')
  expect(chat).not.toContain('Always')
  expect(task).toContain('Always approve in this task')
})

test('a session waiting on a turn permission shows approval over working', () => {
  const sessions = {
    runningSessionIds: new Set(['s']),
    delegatingSessionIds: new Set<string>(),
    failedSessionIds: new Set<string>(),
    unseenSessionIds: new Set<string>(),
  }
  expect(agentIndicator('s', undefined, sessions)).toBe('working')
  expect(agentIndicator('s', undefined, { ...sessions, approvalSessionIds: new Set(['s']) })).toBe(
    'approval',
  )
})
