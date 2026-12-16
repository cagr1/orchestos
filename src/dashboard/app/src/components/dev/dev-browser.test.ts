import { expect, test } from 'bun:test'
import {
  browserComposerPlacement,
  devBrowserKey,
  devBrowserLayoutKey,
  readDevBrowserLayouts,
  readDevBrowserState,
} from './dev-browser'
import { readSessionTabs, SESSION_TABS_KEY } from './session-tabs'

test('the browser composer prefers the bottom, then the top, then reserves room', () => {
  expect(browserComposerPlacement(undefined, 600, 150)).toBe('bottom')
  expect(browserComposerPlacement({ y: 80, height: 40 }, 600, 150)).toBe('bottom')
  expect(browserComposerPlacement({ y: 540, height: 40 }, 600, 150)).toBe('top')
  expect(browserComposerPlacement({ y: 90, height: 400 }, 600, 150)).toBe('reserved')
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
  values.set(devBrowserKey('project'), '0')
  values.set(devBrowserLayoutKey('project'), 'browser')
  values.set(devBrowserLayoutKey('other'), 'split')
  values.set(devBrowserLayoutKey('invalid'), 'chat')
  expect(readDevBrowserState(storage)).toEqual({ project: false, other: true })
  expect(readDevBrowserLayouts(storage)).toEqual({ project: 'browser', other: 'split' })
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
