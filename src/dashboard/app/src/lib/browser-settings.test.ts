import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  browserSettingsKey,
  clearRecentSites,
  DEFAULT_BROWSER_SETTINGS,
  readBrowserSettings,
  recentOrigin,
  recordRecentSite,
  resetBrowserSettingsCache,
  writeBrowserSettings,
} from './browser-settings'

const originalStorage = globalThis.localStorage
const originalWindow = globalThis.window
const values = new Map<string, string>()
let failing = false
const storage = {
  getItem: (key: string) => {
    if (failing) throw new Error('blocked')
    return values.get(key) ?? null
  },
  setItem: (key: string, value: string) => {
    if (failing) throw new Error('quota')
    values.set(key, value)
  },
}
const PROXY = 'http://127.0.0.1:4500'
const DASHBOARD = 'http://localhost:4242'

function install(value: unknown) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value })
}

beforeEach(() => {
  install(storage)
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: DASHBOARD }, addEventListener() {}, removeEventListener() {} },
  })
})

afterEach(() => {
  values.clear()
  failing = false
  resetBrowserSettingsCache()
  install(originalStorage)
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
})

const visit = (address: string, ok: unknown = true) => recordRecentSite('p1', address, ok, [PROXY])

test('only HTTP(S) origins are kept, without path, query, fragment or credentials', () => {
  expect(recentOrigin('https://shop.test/a/b?q=1#x')).toBe('https://shop.test')
  expect(recentOrigin('http://localhost:5173/')).toBe('http://localhost:5173')
  for (const address of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pw@shop.test/',
    'https://user@shop.test/',
    'not a url',
    42,
    `${DASHBOARD}/settings`,
  ])
    expect(recentOrigin(address)).toBeNull()
  expect(recentOrigin(`${PROXY}/page`, [PROXY])).toBeNull()
})

test('visits dedupe by origin, newest first, capped at five per project', () => {
  for (const host of ['a', 'b', 'c', 'd', 'e', 'f']) visit(`http://${host}.test/page`)
  visit('http://c.test/other?x=1')
  expect(readBrowserSettings('p1').sites).toEqual([
    'http://c.test',
    'http://f.test',
    'http://e.test',
    'http://d.test',
    'http://b.test',
  ])
  expect(readBrowserSettings('p2').sites).toEqual([])
})

test('errors, unconfirmed navigations, the proxy and the dashboard are not recorded', () => {
  visit('http://shop.test/', false)
  recordRecentSite('p1', 'http://shop.test/', undefined, [PROXY])
  visit(`${PROXY}/`)
  visit(`${DASHBOARD}/`)
  visit('https://user:pw@shop.test/')
  expect(readBrowserSettings('p1').sites).toEqual([])
})

test('Recent sites off suspends recording in every project but keeps the data', () => {
  visit('http://shop.test/')
  writeBrowserSettings('', { recentSites: false })
  visit('http://blog.test/')
  recordRecentSite('p2', 'http://blog.test/', true, [PROXY])
  expect(readBrowserSettings('p1').sites).toEqual(['http://shop.test'])
  expect(readBrowserSettings('p2').sites).toEqual([])
})

test('Clear empties only that project, even with Recent sites off, and keeps preferences', () => {
  visit('http://shop.test/')
  recordRecentSite('p2', 'http://blog.test/', true, [PROXY])
  writeBrowserSettings('p1', { onLaunch: 'keep' })
  writeBrowserSettings('', { recentSites: false })
  clearRecentSites('p1')
  expect(readBrowserSettings('p1')).toEqual({ recentSites: true, onLaunch: 'keep', sites: [] })
  expect(readBrowserSettings('p2').sites).toEqual(['http://blog.test'])
})

test('preferences persist across a reload of the page', () => {
  writeBrowserSettings('p1', { onLaunch: 'keep' })
  visit('http://shop.test/')
  resetBrowserSettingsCache()
  expect(JSON.parse(values.get(browserSettingsKey('p1')) ?? '{}').onLaunch).toBe('keep')
  expect(readBrowserSettings('p1')).toEqual({
    recentSites: true,
    onLaunch: 'keep',
    sites: ['http://shop.test'],
  })
})

test('corrupt data falls back to defaults and drops invalid entries', () => {
  for (const raw of ['{broken', 'null', '[]', 'true', '42']) {
    values.set(browserSettingsKey('p1'), raw)
    resetBrowserSettingsCache()
    expect(readBrowserSettings('p1')).toEqual(DEFAULT_BROWSER_SETTINGS)
  }
  values.set(
    browserSettingsKey('p1'),
    JSON.stringify({
      recentSites: 'no',
      onLaunch: 'sometimes',
      sites: ['http://a.test', 'http://a.test', 'http://a.test/path', 'ftp://b.test', 7, 'http://c.test'],
    }),
  )
  resetBrowserSettingsCache()
  expect(readBrowserSettings('p1')).toEqual({
    recentSites: true,
    onLaunch: 'follow',
    sites: ['http://a.test', 'http://c.test'],
  })
})

test('a storage that throws keeps working in memory', () => {
  failing = true
  expect(readBrowserSettings('p1')).toEqual(DEFAULT_BROWSER_SETTINGS)
  visit('http://shop.test/')
  writeBrowserSettings('p1', { onLaunch: 'keep' })
  expect(readBrowserSettings('p1')).toEqual({
    recentSites: true,
    onLaunch: 'keep',
    sites: ['http://shop.test'],
  })
  expect(values.size).toBe(0)
})

test('without localStorage the store still answers defaults and records in memory', () => {
  install(undefined)
  visit('http://shop.test/')
  expect(readBrowserSettings('p1').sites).toEqual(['http://shop.test'])
})
