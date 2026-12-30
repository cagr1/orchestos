import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EscapesCard } from './UsageDashboard'

const render = (rows: Parameters<typeof EscapesCard>[0]['rows']) =>
  renderToStaticMarkup(createElement(EscapesCard, { rows }))

test('shows projects with failures and a total without listing projects at zero', () => {
  const html = render([
    { projectId: '1', name: 'alpha', escaped: 1, done: 40 },
    { projectId: '2', name: 'beta', escaped: 0, done: 10 },
    { projectId: '3', name: 'empty', escaped: 0, done: 0 },
  ])
  expect(html).toContain('1 of 40 tasks')
  expect(html).toContain('1 of 50 tasks')
  expect(html).not.toContain('beta')
  expect(html).not.toContain('empty')
})

test('renders nothing without done tasks', () => {
  expect(render([])).toBe('')
  expect(render([{ projectId: '3', name: 'empty', escaped: 0, done: 0 }])).toBe('')
})
