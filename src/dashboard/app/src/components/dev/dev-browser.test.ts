import { expect, test } from 'bun:test'
import {
  browserInspectorTransition,
  isBrowserTabSelected,
  readDevBrowserState,
} from './dev-browser'
import { readSessionTabs, SESSION_TABS_KEY } from './session-tabs'

test('Browser selection follows the focused panel or falls back to the only visible tab', () => {
  expect(isBrowserTabSelected(false, true, 'session')).toBe(false)
  expect(isBrowserTabSelected(true, false, 'session')).toBe(false)
  expect(isBrowserTabSelected(true, true, 'session')).toBe(true)
  expect(isBrowserTabSelected(true, false, null)).toBe(true)
})

test('legacy preview tabs restore an open browser beside the surviving session', () => {
  const values = new Map([
    [
      SESSION_TABS_KEY,
      JSON.stringify({
        project: {
          tabs: [
            { type: 'session', id: 'session' },
            { type: 'preview', id: 'preview' },
          ],
          activeId: 'preview',
        },
      }),
    ],
    ['orchestos-dev-browser-other', '1'],
  ])
  const storage = {
    get length() {
      return values.size
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
  }
  expect(readDevBrowserState(storage)).toEqual({ project: true, other: true })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    expect(readSessionTabs().project).toEqual({
      tabs: [{ type: 'session', id: 'session' }],
      activeId: 'session',
    })
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('browser restores the inspector state from before it opened', () => {
  for (const inspectorOpen of [true, false]) {
    const opened = browserInspectorTransition(null, 'project', true, inspectorOpen)
    expect(opened.inspectorOpen).toBe(false)
    const closed = browserInspectorTransition(opened.memory, 'project', false, false)
    expect(closed.inspectorOpen).toBe(inspectorOpen)
  }
})

test('reopening the inspector while browsing is respected; projects restore independently', () => {
  const opened = browserInspectorTransition(null, 'a', true, true)
  expect(browserInspectorTransition(opened.memory, 'a', true, true).inspectorOpen).toBe(true)
  const switched = browserInspectorTransition(opened.memory, 'b', true, false)
  expect(switched.inspectorOpen).toBe(false)
  expect(browserInspectorTransition(switched.memory, 'b', false, false).inspectorOpen).toBe(true)
})
