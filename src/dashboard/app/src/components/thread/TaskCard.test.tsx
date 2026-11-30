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

test('Apply appears only for failed tasks with preserved work and invokes onApply', () => {
  const resume = { worktree: '/project/worktree', branch: 'orchestos/task/1' }
  for (const state of ['failed', 'done', 'running', 'held', 'blocked', 'pending'] as const) {
    const html = renderToStaticMarkup(createElement(TaskCard, { card: { ...base, state, resume } }))
    expect(html.includes('>Apply<')).toBe(state === 'failed')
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
