import { afterAll, beforeEach, expect, test } from 'bun:test'
import {
  activateTab,
  activeTab,
  closeTab,
  MAX_PREVIEW_TABS,
  navigateTab,
  openTab,
  previewTabsKey,
  readPreviewTabs,
  serverTarget,
  writePreviewTabs,
} from './preview-tabs'
import { previewOpenTab, previewOptionsKey, previewUrlKey } from './preview-url'

const storage = new Map<string, string>()
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
beforeEach(() => {
  storage.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
  })
})
afterAll(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

const tabsOf = (...urls: string[]) => ({
  tabs: urls.map((url, index) => ({ id: `t${index}`, url, zoom: 100, viewport: 'Default' })),
  active: 't0',
})

test('the single saved page migrates to the first tab and its old keys go away', () => {
  storage.set(previewUrlKey('p'), 'http://localhost:5173/shop')
  storage.set(previewOptionsKey('p'), JSON.stringify({ zoom: 125, viewport: 'Tablet' }))
  const state = readPreviewTabs('p')
  expect(state.tabs).toHaveLength(1)
  expect(state.tabs[0]).toMatchObject({
    url: 'http://localhost:5173/shop',
    zoom: 125,
    viewport: 'Tablet',
  })
  expect(storage.has(previewUrlKey('p'))).toBe(false)
  expect(storage.has(previewOptionsKey('p'))).toBe(false)
  expect(readPreviewTabs('p')).toEqual(state)
})

test('unreadable or partly wrong storage still gives a usable list', () => {
  for (const raw of ['{', '[]', '{"tabs":[]}', '{"tabs":[null,{"url":1}]}']) {
    storage.set(previewTabsKey('p'), raw)
    const state = readPreviewTabs('p')
    expect(state.tabs).toHaveLength(1)
    expect(activeTab(state).url).toBe('')
  }
  storage.set(
    previewTabsKey('p'),
    JSON.stringify({ tabs: [{ id: 'a', url: 'javascript:alert(1)', zoom: 3 }], active: 'gone' }),
  )
  expect(readPreviewTabs('p')).toEqual({
    tabs: [{ id: 'a', url: '', zoom: 100, viewport: 'Default' }],
    active: 'a',
  })
})

test('opening stops at the limit and goes to the right of the active tab', () => {
  let state = activateTab(tabsOf('http://a.test/', 'http://b.test/'), 't0')
  state = openTab(state, 'http://c.test/')
  expect(state.tabs.map((tab) => tab.url)).toEqual([
    'http://a.test/',
    'http://c.test/',
    'http://b.test/',
  ])
  expect(activeTab(state).url).toBe('http://c.test/')
  while (state.tabs.length < MAX_PREVIEW_TABS) state = openTab(state)
  expect(openTab(state)).toBe(state)
  writePreviewTabs('p', state)
  expect(readPreviewTabs('p')).toEqual(state)
})

test('closing the active tab moves right, then left; the last one leaves an empty tab', () => {
  let state = activateTab(tabsOf('http://a.test/', 'http://b.test/', 'http://c.test/'), 't1')
  state = closeTab(state, 't1')
  expect(state.active).toBe('t2')
  state = closeTab(state, 't2')
  expect(state.active).toBe('t0')
  state = closeTab(state, 't0')
  expect(state.tabs).toHaveLength(1)
  expect(activeTab(state).url).toBe('')
})

test("a server takes its own tab, an empty one or a new one, never another page's", () => {
  const server = 'http://localhost:5173/'
  const own = tabsOf('http://a.test/', 'http://localhost:5173/about')
  expect(serverTarget(own, [server])?.id).toBe('t1')
  expect(serverTarget(tabsOf(''), [server])?.id).toBe('t0')
  const other = serverTarget(tabsOf('http://a.test/'), [server])
  expect(other?.state.tabs).toHaveLength(2)
  expect(other?.id).not.toBe('t0')
  const full = tabsOf(...Array.from({ length: 8 }, (_, i) => `http://s${i}.test/`))
  expect(serverTarget(full, [server])).toBeNull()
  expect(serverTarget(full, [server], 'active')?.id).toBe('t0')
  expect(navigateTab(own, 't1', server).tabs[0]).toBe(own.tabs[0] as (typeof own.tabs)[0])
})

test('open-tab is accepted only from its own frame, with http(s), and keeps the real address', () => {
  const proxy = 'http://127.0.0.1:6000/'
  const mine = {} as Window
  const twin = {} as Window
  const message = (href: string, source = mine, origin = 'http://127.0.0.1:6000') =>
    ({ source, origin, data: { type: 'orchestos:open-tab', href } }) as unknown as MessageEvent
  const open = (event: MessageEvent, real = 'https://shop.test/') =>
    previewOpenTab(event, proxy, real, mine)
  expect(open(message('https://docs.test/a?b=1'))).toBe('https://docs.test/a?b=1')
  expect(open(message(`${proxy}linked?b=1`), 'http://localhost:5173/')).toBe(
    'http://localhost:5173/linked?b=1',
  )
  // Two tabs of one site share the proxy origin: only the frame tells them apart.
  expect(open(message('https://docs.test/', twin))).toBeNull()
  expect(open(message('https://docs.test/', mine, 'http://other.test'))).toBeNull()
  expect(open(message('javascript:alert(1)'))).toBeNull()
  expect(open(message('http://192.168.1.1/'))).toBeNull()
  expect(open(message('http://localhost:3000/'), 'http://localhost:5173/')).toBe(
    'http://localhost:3000/',
  )
})
