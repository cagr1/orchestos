import { expect, test } from 'bun:test'
import { Children, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage } from '../../types/orchestos'
import { Button } from '../ui/button'
import { TaskCard } from './TaskCard'
import { buildTaskCards, type TaskCardData, taskHeading } from './taskCards'

const base: TaskCardData = {
  taskId: 'task',
  anchorId: '1',
  description: 'Fix lint',
  state: 'failed',
  actionKey: '1',
  reports: [],
  anchorText: '',
  showAnchorText: false,
}

test('executor receipts reach the card and appear in every state', () => {
  for (const state of ['paused', 'failed', 'done', 'running', 'held', 'pending'] as const) {
    for (const [executor, line] of [
      [{ ran: 'Codex', reason: 'no-executor-role' }, 'No Executor role'],
      [{ ran: 'codex/luna', reason: 'no-judgment-level' }, 'No Judgment level'],
      [
        { ran: 'api/actual', configured: 'api/requested', reason: 'mismatch' },
        'Configured api/requested',
      ],
    ] as const) {
      const message: ChatMessage = {
        id: 'receipt',
        timestamp: '2026-12-08T00:00:00Z',
        role: 'assistant',
        content: 'result',
        taskId: 'task',
        taskReport: { outcome: 'done', summary: 'ok', executor },
      }
      const card = buildTaskCards([message]).byTask.get('task')!
      const html = renderToStaticMarkup(createElement(TaskCard, { card: { ...card, state } }))
      expect(html).toContain(line)
      expect(html.split(line)).toHaveLength(2)
    }
    expect(renderToStaticMarkup(createElement(TaskCard, { card: { ...base, state } }))).not.toMatch(
      /No Executor role|Configured /,
    )
  }
})

test('Stop appears only while running and respects busy', () => {
  for (const state of ['paused', 'failed', 'done', 'running', 'held', 'pending'] as const) {
    const html = renderToStaticMarkup(
      createElement(TaskCard, { card: { ...base, state }, busy: true }),
    )
    expect(html.includes('>Stop<')).toBe(state === 'running')
    if (state === 'running') expect(html).toMatch(/disabled="">(?:(?!<button)[\s\S])*?>Stop</)
  }
})

test('Apply appears only for failed tasks with preserved work and invokes onApply', () => {
  const resume = { worktree: '/project/worktree', branch: 'orchestos/task/1' }
  for (const state of ['paused', 'failed', 'done', 'running', 'held', 'pending'] as const) {
    const html = renderToStaticMarkup(createElement(TaskCard, { card: { ...base, state, resume } }))
    expect(html.includes('>Apply<')).toBe(state === 'failed' || state === 'paused')
  }
  expect(renderToStaticMarkup(createElement(TaskCard, { card: base }))).not.toContain('>Apply<')
  let tree: ReactNode
  let clicked = false
  function Capture() {
    tree = TaskCard({
      card: { ...base, resume },
      onApply: () => {
        clicked = true
      },
    })
    return null
  }
  renderToStaticMarkup(createElement(Capture))
  let found = false
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode; onClick?: () => void; variant?: string }>(child))
        return
      if (child.type === Button && child.props.children === 'Apply') {
        expect(child.props.variant).toBe('secondary')
        child.props.onClick?.()
        found = true
      } else visit(child.props.children)
    })
  }
  visit(tree)
  expect(found).toBe(true)
  expect(clicked).toBe(true)
})

test('paused shows one reason, Resume, and Apply only with a worktree', () => {
  const reason = 'QA no pudo revisar: timeout'
  const card: TaskCardData = {
    ...base,
    state: 'paused',
    retryReason: reason,
    reports: [
      { messageId: '1', state: 'paused', content: reason, summary: reason, dirtyFiles: [] },
    ],
  }
  const html = renderToStaticMarkup(createElement(TaskCard, { card, error: reason }))
  expect(html).toContain('>Paused<')
  expect(html).toContain('>Resume<')
  expect(html).not.toContain('>Apply<')
  expect(html.split(reason)).toHaveLength(2)
})

test('done card shows excluded uncommitted files and who reviewed', () => {
  const card = (report: Partial<TaskCardData['reports'][number]>): TaskCardData => ({
    ...base,
    state: 'done',
    reports: [{ outcome: 'done', content: 'x', summary: 'ok', dirtyFiles: [], ...report }] as never,
  })
  const html = (data: TaskCardData) => renderToStaticMarkup(createElement(TaskCard, { card: data }))
  expect(html(card({ excludedFiles: 3 }))).toContain('3 uncommitted files not included')
  expect(html(card({}))).not.toContain('uncommitted')
  expect(html(card({ review: { sameModel: true } }))).toContain('Reviewed by the same model')
  const other = html(card({ review: { sameModel: false, reviewer: 'Codex' } }))
  expect(other).toContain('Reviewed by Codex')
  expect(other).not.toContain('same model')
  expect(other).not.toContain('same provider')
  expect(
    html(card({ review: { sameModel: false, sameProvider: true, reviewer: 'Claude Code' } })),
  ).toContain('Reviewed by Claude Code · same provider')
})

test('the other reviewer is offered once: not while the Solo/Team card offers it', () => {
  const data: TaskCardData = {
    ...base,
    state: 'done',
    reports: [
      {
        outcome: 'done',
        content: 'x',
        summary: 'ok',
        dirtyFiles: [],
        review: { sameModel: true, alternative: { id: 'codex', label: 'Codex' } },
      },
    ] as never,
  }
  const render = (offerReviewer?: boolean) =>
    renderToStaticMarkup(createElement(TaskCard, { card: data, offerReviewer }))
  expect(render()).toContain('Use Codex')
  expect(render(false)).not.toContain('Use Codex')
})

test('without a model in the status line, the receipt names who ran', () => {
  const message: ChatMessage = {
    id: 'receipt',
    timestamp: '2026-12-08T00:00:00Z',
    role: 'assistant',
    content: 'result',
    taskId: 'task',
    taskReport: {
      outcome: 'done',
      summary: 'ok',
      provider: 'codex',
      model: '',
      executor: { ran: 'Codex', reason: 'no-executor-role' },
    },
  }
  const card = buildTaskCards([message]).byTask.get('task')!
  expect(renderToStaticMarkup(createElement(TaskCard, { card }))).toContain(
    'No Executor role · Codex',
  )
})

test('a done task nobody reviewed does not look like a reviewed one', () => {
  const html = (unreviewed?: boolean) => {
    const message: ChatMessage = {
      id: 'review',
      timestamp: '2026-12-23T00:00:00Z',
      role: 'assistant',
      content: 'result',
      taskId: 'task',
      taskReport: { outcome: 'done', summary: 'ok', unreviewed },
    }
    const card = buildTaskCards([message]).byTask.get('task')!
    return renderToStaticMarkup(createElement(TaskCard, { card }))
  }
  expect(html(true)).toContain('Done · not reviewed')
  expect(html(true)).not.toContain('text-app-success')
  expect(html()).not.toContain('not reviewed')
  expect(html()).toContain('text-app-success')
})

test('the card is named after the title given to create_task and keeps the description below', () => {
  const task = {
    id: 'task',
    title: 'Fix the header',
    description: 'Move the logo to the left.',
    status: 'done' as const,
    depends_on: [],
  }
  const message: ChatMessage = {
    id: 'named',
    timestamp: '2026-12-23T00:00:00Z',
    role: 'assistant',
    content: 'On it.',
    taskId: 'task',
    taskDescription: task.description,
  }
  const card = buildTaskCards([message], {}, [task]).byTask.get('task')!
  const html = renderToStaticMarkup(createElement(TaskCard, { card }))
  expect(html).toContain('Fix the header')
  expect(html.split('Move the logo to the left.')).toHaveLength(2)
})

test('a given title is shown as written and is not repeated below', () => {
  expect(taskHeading({ title: 'Fix user_id', description: 'Rename it.' })).toEqual({
    name: 'Fix user_id',
    detail: 'Rename it.',
  })
  expect(
    taskHeading({ title: 'Fix header', description: '**Fix header**\nMove the logo left.' }),
  ).toEqual({ name: 'Fix header', detail: 'Move the logo left.' })
})

test('every action stays outside Details in its state', () => {
  const actions = {
    held: ['Approve &amp; Run', 'Reject'],
    pending: ['Run', 'Commit &amp; Run'],
    running: ['Stop'],
    failed: ['Retry'],
    paused: ['Resume'],
  } as const
  const report = { messageId: '1', content: 'x', summary: 'x', dirtyFiles: ['a.ts'] }
  for (const [state, labels] of Object.entries(actions)) {
    const card = { ...base, state, reports: [{ ...report, state }] } as TaskCardData
    const closed = renderToStaticMarkup(createElement(TaskCard, { card })).replace(
      /<details[\s\S]*<\/details>/,
      '',
    )
    for (const label of labels)
      expect([state, label, closed.includes(`${label}</`)]).toEqual([state, label, true])
  }
})

test('a repeated rejection shows its one stopped line', () => {
  const retryReason = 'Stopped: rejected twice for the same reason · bun test — 1) a 2) b'
  const html = renderToStaticMarkup(
    createElement(TaskCard, {
      card: { ...base, state: 'paused', retryReason, failureKind: 'check' },
    }),
  )
  expect(html).toContain(retryReason)
})

test('CUPO.1.3 the card shows what the task spent and in which attempts', () => {
  const attempt = { runId: 'a', failed: true, tokens: 900_000, usd: 3, reviewUsd: 0.5 }
  const done = { runId: 'b', failed: false, tokens: 300_000, usd: 1, reviewUsd: 0 }
  const render = (spend: TaskCardData['spend']) =>
    renderToStaticMarkup(createElement(TaskCard, { card: { ...base, state: 'done', spend } }))
  const priced = render([attempt, done])
  expect(priced).toContain('$4.00 · 2 attempts · 75% failed')
  expect(priced).toContain('$3.00 · review $0.500')
  // One attempt without a price: a partial sum in dollars would read as the total.
  const mixed = render([attempt, { ...done, usd: null }])
  expect(mixed).toContain('1.2M tokens · 2 attempts · 75% failed')
  expect(mixed).not.toContain('$')
  expect(render([])).not.toContain('data-task-spend')
})
