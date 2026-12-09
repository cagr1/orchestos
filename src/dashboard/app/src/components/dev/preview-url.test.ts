import { describe, expect, test } from 'bun:test'
import {
  normalizePreviewUrl,
  previewLocation,
  previewOptionsKey,
  previewUrlKey,
  previewZoomSteps,
  readPreviewOptions,
  stepPreviewZoom,
} from './preview-url'

describe('preview URLs', () => {
  test('normalizes bare hosts and preserves http and https URLs', () => {
    expect(normalizePreviewUrl('localhost:3000')).toBe('http://localhost:3000/')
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
