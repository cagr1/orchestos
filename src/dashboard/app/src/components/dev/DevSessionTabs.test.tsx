import { expect, test } from 'bun:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DevSessionTabs } from './DevSessionTabs'
import { emptySessionTabs, openNewTab, openSessionTab } from './session-tabs'

function tabs(overrides?: Partial<Parameters<typeof DevSessionTabs>[0]>) {
  const props: Parameters<typeof DevSessionTabs>[0] = {
    agents: [],
    state: openNewTab(emptySessionTabs(), 'draft', 'codex'),
    projectId: 'project',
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
    tabs({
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

test('the thread strip contains session tabs without a Browser entry', () => {
  const markup = renderToStaticMarkup(tabs())
  expect(markup).toContain('New session')
  expect(markup).toContain('aria-selected="true"')
  expect(markup).not.toContain('Browser')
})

test('only an unselected done tab gets the accent tint', () => {
  const id = 'done-session'
  const markup = (selected: boolean) => {
    const open = openSessionTab(emptySessionTabs(), id)
    return renderToStaticMarkup(
      tabs({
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
