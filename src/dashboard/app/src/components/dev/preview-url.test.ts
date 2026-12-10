import { describe, expect, test } from 'bun:test'
import {
  normalizePreviewUrl,
  previewLocation,
  previewOptionsKey,
  previewPickAllowed,
  previewRetarget,
  previewUrlKey,
  previewZoomSteps,
  readPreviewOptions,
  stepPreviewZoom,
} from './preview-url'

describe('preview URLs', () => {
  test('normalizes bare hosts and preserves http and https URLs', () => {
    expect(normalizePreviewUrl('localhost:3000')).toBe('http://localhost:3000/')
    expect(normalizePreviewUrl('google.com')).toBe('https://google.com/')
    expect(normalizePreviewUrl('127.0.0.1')).toBe('http://127.0.0.1/')
    expect(normalizePreviewUrl('[::1]:3000')).toBe('http://[::1]:3000/')
    expect(normalizePreviewUrl('app.localhost:3000')).toBe('http://app.localhost:3000/')
    expect(normalizePreviewUrl('  localhost:3000  ')).toBe('http://localhost:3000/')
    expect(normalizePreviewUrl('https://x.dev')).toBe('https://x.dev/')
    expect(normalizePreviewUrl('http://localhost:3000/path?q=1')).toBe(
      'http://localhost:3000/path?q=1',
    )
  })

  test('rejects empty, invalid and non-http URLs', () => {
    for (const input of [
      '',
      '  ',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'ftp://x.dev',
      'http://',
      'bad host',
    ]) {
      expect(normalizePreviewUrl(input)).toBeNull()
    }
  })

  test('keys the saved URL by project', () => {
    expect(previewUrlKey('project-a')).toBe('orchestos-preview-url:project-a')
    expect(previewUrlKey('project-b')).not.toBe(previewUrlKey('project-a'))
  })
})

test('zoom steps stop at 50/200 and traverse 100 in both directions', () => {
  expect(stepPreviewZoom(50, -1)).toBe(50)
  expect(stepPreviewZoom(200, 1)).toBe(200)
  for (let index = 0; index < previewZoomSteps.length - 1; index++) {
    expect(stepPreviewZoom(previewZoomSteps[index], 1)).toBe(previewZoomSteps[index + 1])
    expect(stepPreviewZoom(previewZoomSteps[index + 1], -1)).toBe(previewZoomSteps[index])
  }
})

test('preview options persist by project and reject malformed settings', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map([
    [previewOptionsKey('a'), JSON.stringify({ zoom: 150, viewport: 'Mobile M' })],
    [previewOptionsKey('b'), JSON.stringify({ zoom: 999, viewport: 'unknown' })],
    [previewOptionsKey('c'), '{'],
  ])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => values.get(key) ?? null },
  })
  try {
    expect(readPreviewOptions('a')).toEqual({ zoom: 150, viewport: 'Mobile M' })
    for (const project of ['b', 'c', 'd'])
      expect(readPreviewOptions(project)).toEqual({ zoom: 100, viewport: 'Default' })
    values.set(previewOptionsKey('a'), JSON.stringify({ zoom: 100, viewport: 'Mobile M' }))
    expect(readPreviewOptions('a').zoom).toBe(100)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('location updates translate proxy URLs and require the iframe origin and source', () => {
  const source = {} as Window
  const proxy = 'http://localhost:4567/'
  const real = 'https://localhost:5173/start'
  const valid = {
    origin: new URL(proxy).origin,
    source,
    data: { type: 'orchestos:location', href: `${proxy}about.html?q=1#section` },
  } as unknown as MessageEvent
  expect(previewLocation(valid, proxy, real, source)).toBe(
    'https://localhost:5173/about.html?q=1#section',
  )
  expect(previewLocation(valid, proxy, 'https://github.com/start', source)).toBe(
    'https://github.com/about.html?q=1#section',
  )
  for (const event of [
    { ...valid, origin: 'http://foreign.test' },
    { ...valid, source: {} },
    { ...valid, data: { type: 'orchestos:pick', href: proxy } },
    { ...valid, data: { type: 'orchestos:location', href: 'http://foreign.test/' } },
    { ...valid, data: { type: 'orchestos:location', href: 'bad url' } },
    { ...valid, data: { type: 'orchestos:location', href: 123 } },
  ])
    expect(previewLocation(event as MessageEvent, proxy, real, source)).toBeNull()
  expect(previewLocation(valid, proxy, real, null)).toBeNull()
})

test('picks require an active selector', () => {
  const event = { data: { type: 'orchestos:pick' } } as MessageEvent
  expect(previewPickAllowed(event, false)).toBe(false)
  expect(previewPickAllowed(event, true)).toBe(true)
  expect(previewPickAllowed({ data: { type: 'orchestos:location' } } as MessageEvent, true)).toBe(
    false,
  )
})

test('retargets require the proxy iframe, an HTTP URL and a different address', () => {
  const source = {} as Window
  const proxy = 'http://127.0.0.1:4567/'
  const current = 'http://www.google.com/'
  const href = 'https://www.google.com/?gws_rd=ssl'
  const valid = {
    source,
    origin: new URL(proxy).origin,
    data: { type: 'orchestos:retarget', href },
  } as unknown as MessageEvent
  expect(previewRetarget(valid, proxy, current, source)).toBe(href)
  expect(previewRetarget(valid, proxy, href, source)).toBeNull()
  expect(previewRetarget(valid, proxy, current, null)).toBeNull()
  for (const event of [
    { ...valid, origin: 'https://foreign.test' },
    { ...valid, source: {} },
    { ...valid, data: { type: 'orchestos:pick', href } },
    ...['javascript:alert(1)', 'file:///tmp/a', '/relative', 'bad url', 123].map((href) => ({
      ...valid,
      data: { type: 'orchestos:retarget', href },
    })),
  ])
    expect(previewRetarget(event as MessageEvent, proxy, current, source)).toBeNull()
})

test('VIS.5.1 retarget never leads to this machine or a private network', () => {
  const proxy = 'http://127.0.0.1:45678/'
  const source = {} as Window
  for (const href of [
    'http://localhost:3000/',
    'http://127.0.0.1:4242/api',
    'http://10.0.0.5/',
    'http://172.20.1.1/',
    'http://192.168.1.10:8080/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://0.0.0.0/',
    'http://dev.localhost/',
  ]) {
    const event = {
      source,
      origin: 'http://127.0.0.1:45678',
      data: { type: 'orchestos:retarget', href },
    }
    expect(
      previewRetarget(event as unknown as MessageEvent, proxy, 'https://example.com/', source),
    ).toBeNull()
  }
  const ok = {
    source,
    origin: 'http://127.0.0.1:45678',
    data: { type: 'orchestos:retarget', href: 'https://www.google.com/' },
  }
  expect(previewRetarget(ok as unknown as MessageEvent, proxy, 'https://google.com/', source)).toBe(
    'https://www.google.com/',
  )
})
