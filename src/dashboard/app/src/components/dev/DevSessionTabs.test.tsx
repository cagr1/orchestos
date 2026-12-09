import { expect, test } from 'bun:test'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DevSessionTabs } from './DevSessionTabs'
import { emptySessionTabs, openNewTab } from './session-tabs'

function tabs(browserOpen: boolean, onCloseBrowser = () => {}) {
  const props: Parameters<typeof DevSessionTabs>[0] = {
    agents: [],
    state: openNewTab(emptySessionTabs(), 'draft', 'codex'),
    projectId: 'project',
    browserOpen,
    onCloseBrowser,
    onSelect: () => {},
    onClose: () => {},
    onNew: () => {},
    onOpenSettings: () => {},
    onPin: () => {},
    runningSessionIds: new Set(),
    dirtyFileTabs: new Set(),
  }
  let tree: ReactNode
  function Capture() {
    tree = DevSessionTabs(props)
    return null
  }
  renderToStaticMarkup(createElement(Capture))
  return tree
}

test('Browser tab appears only while open, after session tabs and before New tab', () => {
  const open = renderToStaticMarkup(tabs(true))
  expect(open).toContain('Close tab Browser')
  expect(open).toContain('lucide-globe')
  expect(open.indexOf('New session')).toBeLessThan(open.indexOf('>Browser<'))
  expect(open.indexOf('>Browser<')).toBeLessThan(open.indexOf('aria-label="New tab"'))
  const closed = renderToStaticMarkup(tabs(false))
  expect(closed).not.toContain('Browser')
  expect(closed).toContain('New session')
})

test('closing Browser calls its callback and its active tab has no selection handler', () => {
  let closes = 0
  const tree = tabs(true, () => {
    closes++
  })
  const buttons: ReactElement<{
    children?: ReactNode
    'aria-label'?: string
    'aria-selected'?: boolean
    onClick?: () => void
  }>[] = []
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<(typeof buttons)[number]['props']>(child)) return
      if (child.type === 'button') buttons.push(child)
      visit(child.props.children)
    })
  }
  visit(tree)
  const browser = buttons.filter((button) => button.props['aria-selected'] === true).at(-1)
  expect(browser).toBeDefined()
  expect(browser?.props.onClick).toBeUndefined()
  const close = buttons.find((button) => button.props['aria-label'] === 'Close tab Browser')
  expect(close).toBeDefined()
  close?.props.onClick?.()
  expect(closes).toBe(1)
})
