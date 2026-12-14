import { expect, test } from 'bun:test'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DevSessionTabs } from './DevSessionTabs'
import { emptySessionTabs, openNewTab, openSessionTab } from './session-tabs'

function tabs(
  browserOpen: boolean,
  onCloseBrowser = () => {},
  overrides?: Partial<Parameters<typeof DevSessionTabs>[0]>,
) {
  const props: Parameters<typeof DevSessionTabs>[0] = {
    agents: [],
    state: openNewTab(emptySessionTabs(), 'draft', 'codex'),
    projectId: 'project',
    browserOpen,
    browserSelected: false,
    onFocusBrowser: () => {},
    onCloseBrowser,
    onSelect: () => {},
    onClose: () => {},
    onNew: () => {},
    onOpenSettings: () => {},
    onPin: () => {},
    agentStatuses: {
      runningSessionIds: new Set(),
      delegatingSessionIds: new Set(),
      failedSessionIds: new Set(),
      unseenSessionIds: new Set(),
    },
    dirtyFileTabs: new Set(),
    layout: browserOpen ? 'split' : 'chat',
    onLayoutChange: () => {},
    ...overrides,
  }
  let tree: ReactNode
  function Capture() {
    tree = DevSessionTabs(props)
    return null
  }
  renderToStaticMarkup(createElement(Capture))
  return tree
}

test('a working session keeps its provider logo', () => {
  const id = 'working-session'
  const markup = renderToStaticMarkup(
    tabs(false, undefined, {
      agents: [
        {
          id,
          name: 'Agent',
          agent: 'codex',
          model: '',
          duration: '',
          status: 'active',
          shellCommandsCount: 0,
          filesCount: 0,
        },
      ],
      state: openSessionTab(emptySessionTabs(), id),
      agentStatuses: {
        runningSessionIds: new Set([id]),
        delegatingSessionIds: new Set(),
        failedSessionIds: new Set(),
        unseenSessionIds: new Set(),
      },
    }),
  )
  expect(markup).toContain('aria-label="Working"')
  expect(markup).toContain('chatgpt.svg')
  expect(markup).not.toContain('lucide-loader')
})

test('Browser tab appears only while open, after session tabs and before New tab', () => {
  const open = renderToStaticMarkup(tabs(true))
  expect(open).toContain('Close tab Browser')
  expect(open).toContain('lucide-globe')
  expect(open.indexOf('New session')).toBeLessThan(open.indexOf('>Browser<'))
  expect(open.indexOf('>Browser<')).toBeLessThan(open.indexOf('aria-label="New tab"'))
  const closed = renderToStaticMarkup(tabs(false))
  expect(closed).not.toContain('id="dev-browser-tab"')
  expect(closed).toContain('New session')
  expect(closed).toContain('aria-label="Chat layout" aria-pressed="true"')
  expect(closed).toContain('aria-label="Split layout" aria-pressed="false"')
  expect(closed).toContain('aria-label="Browser layout" aria-pressed="false"')
  expect(closed).toContain('lucide-maximize-2')
  expect(open).toContain('aria-label="Split layout" aria-pressed="true"')
})

test('Browser focus and close use separate actions and only Browser is selected', () => {
  let closes = 0
  let focuses = 0
  const tree = tabs(
    true,
    () => {
      closes++
    },
    { browserSelected: true, onFocusBrowser: () => focuses++ },
  )
  const buttons: ReactElement<{
    children?: ReactNode
    'aria-label'?: string
    'aria-controls'?: string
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
  const selected = buttons.filter((button) => button.props['aria-selected'] === true)
  expect(selected).toHaveLength(1)
  expect(selected[0].props['aria-controls']).toBe('dev-browser-panel')
  selected[0].props.onClick?.()
  expect(focuses).toBe(1)
  expect(closes).toBe(0)
  const close = buttons.find((button) => button.props['aria-label'] === 'Close tab Browser')
  expect(close).toBeDefined()
  close?.props.onClick?.()
  expect(closes).toBe(1)
})

test('only an unselected done tab gets the accent tint', () => {
  const id = 'done-session'
  const markup = (selected: boolean) => {
    const open = openSessionTab(emptySessionTabs(), id)
    return renderToStaticMarkup(
      tabs(false, undefined, {
        state: selected ? open : openNewTab(open, 'draft', 'codex'),
        agentStatuses: {
          runningSessionIds: new Set(),
          delegatingSessionIds: new Set(),
          failedSessionIds: new Set(),
          unseenSessionIds: new Set([id]),
        },
      }),
    )
  }
  expect(markup(false)).toContain('bg-app-accent/10 text-app hover:bg-app-accent/20')
  expect(markup(true)).not.toContain('bg-app-accent/10')
  const inactive = markup(false)
  // VIS.7: el seleccionado lleva contorno (antes subrayado `h-0.5`).
  expect(inactive.slice(0, inactive.indexOf('New session'))).not.toContain('inset-ring-app-accent')
  expect(markup(true)).toContain('inset-ring-app-accent')
})
