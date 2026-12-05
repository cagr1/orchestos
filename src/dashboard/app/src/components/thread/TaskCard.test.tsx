import { expect, test } from 'bun:test'
import { Children, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from '../ui/button'
import { TaskCard } from './TaskCard'
import type { TaskCardData } from './taskCards'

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
})
