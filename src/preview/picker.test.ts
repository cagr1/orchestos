import { expect, test } from 'bun:test'
import {
  backdropColor,
  captureSelectors,
  elementPayload,
  type PickElement,
  pickWithScreenshot,
  previewLocationMessage,
  uniqueSelector,
  upstreamLinkTarget,
  validPreviewZoom,
} from './picker'

test('selector captures respond once per selector, including missing, invalid and failed elements', async () => {
  const messages: unknown[] = []
  const found = element()
  const failed = element()
  await captureSelectors(
    'after-1',
    ['#found', '#missing', '[', '#failed'],
    (message) => messages.push(message),
    2,
    (selector) => {
      if (selector === '[') throw new Error('Invalid selector')
      return selector === '#found' ? found : selector === '#failed' ? failed : null
    },
    async (el, options) => {
      expect(options.scale).toBe(2)
      if (el === failed) throw new Error('Capture failed')
      return 'data:image/png;base64,YQ=='
    },
  )
  expect(messages).toHaveLength(4)
  for (const selector of ['#found', '#missing', '[', '#failed'])
    expect(messages).toContainEqual({
      type: 'orchestos:capture-shot',
      requestId: 'after-1',
      selector,
      dataUrl: selector === '#found' ? 'data:image/png;base64,YQ==' : null,
    })
})

function element(tag = 'DIV', classes: string[] = []): PickElement {
  return {
    id: '',
    tagName: tag,
    classList: classes,
    parentElement: null,
    children: [],
    innerText: '',
    outerHTML: '',
    getBoundingClientRect: () => ({ x: 1.4, y: 2.7, width: 20.2, height: 10.6 }),
  }
}

test('selectors use ids, escape classes, and distinguish siblings', () => {
  const el = element('SPAN', ['w-[18px]'])
  el.id = 'a:b'
  expect(uniqueSelector(el, () => false)).toBe('#a\\:b')
  el.id = ''
  const parent = element()
  parent.children = [element('SPAN'), el]
  el.parentElement = parent
  expect(uniqueSelector(el, () => true)).toBe('span.w-\\[18px\\]:nth-of-type(2)')
})

test('pick arrives before its screenshot with the same unique id and a bounded scale', async () => {
  const messages: { type: string; element?: { id: string }; id?: string }[] = []
  const el = element()
  el.getBoundingClientRect = () => ({ x: 0, y: 0, width: 3200, height: 500 })
  let hidden = false
  await pickWithScreenshot(
    el,
    { getPropertyValue: () => '' },
    'http://localhost/',
    (message) => messages.push(message as (typeof messages)[number]),
    async (target, options) => {
      expect(messages.map((message) => message.type)).toEqual(['orchestos:pick'])
      expect(hidden).toBe(true)
      expect(target).toBe(el)
      expect(options.scale).toBe(0.5)
      return 'data:image/png;base64,YQ=='
    },
    3,
    () => {
      hidden = true
      return () => {
        hidden = false
      }
    },
  )
  expect(messages.map((message) => message.type)).toEqual(['orchestos:pick', 'orchestos:pick-shot'])
  expect(messages[1]?.id).toBe(messages[0]?.element?.id)
  expect(hidden).toBe(false)
  expect(elementPayload(el, { getPropertyValue: () => '' }, '').id).not.toBe(messages[1]?.id)
})

test('failed captures leave only the text pick and restore the highlight', async () => {
  const messages: unknown[] = []
  let restored = false
  await pickWithScreenshot(
    element(),
    { getPropertyValue: () => '' },
    'http://localhost/',
    (message) => messages.push(message),
    async () => {
      throw new Error('capture failed')
    },
    1,
    () => () => {
      restored = true
    },
  )
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatchObject({ type: 'orchestos:pick' })
  expect(restored).toBe(true)
})

test('selectors stop at uniqueness or five levels', () => {
  const el = element()
  let current = el
  for (let i = 0; i < 7; i++) {
    const parent = element()
    parent.children = [current]
    current.parentElement = parent
    current = parent
  }
  expect(uniqueSelector(el, () => true)).toBe('div')
  expect(uniqueSelector(el, () => false).split(' > ')).toHaveLength(5)
})

test('payload limits text, HTML, and computed styles', () => {
  const el = element('H1')
  el.innerText = 'a'.repeat(220)
  el.outerHTML = 'b'.repeat(1600)
  const payload = elementPayload(
    el,
    { getPropertyValue: (key: string) => key },
    'http://localhost:5173/',
  )
  expect(payload.text).toHaveLength(200)
  expect(payload.html).toHaveLength(1500)
  expect(payload.html.endsWith('…')).toBe(true)
  expect(Object.keys(payload.styles)).toHaveLength(16)
  expect(payload.rect).toEqual({ x: 1, y: 3, width: 20, height: 11 })
})

test('the capture backdrop is the first opaque ancestor, else white', () => {
  const page = { parentElement: null } as unknown as Element
  const section = { parentElement: page } as unknown as Element
  const title = { parentElement: section } as unknown as Element
  const colors = new Map<Element, string>([
    [title, 'rgba(0, 0, 0, 0)'],
    [section, 'rgb(250, 240, 230)'],
    [page, 'rgb(0, 0, 0)'],
  ])
  expect(backdropColor(title, (el) => colors.get(el) ?? '')).toBe('rgb(250, 240, 230)')
  expect(backdropColor(title, () => 'transparent')).toBe('#ffffff')
})
test('preview zoom accepts only finite numeric factors between 0.25 and 3', () => {
  for (const factor of [0.25, 0.5, 1, 1.5, 2, 3]) expect(validPreviewZoom(factor)).toBe(true)
  for (const factor of [0.24, 3.01, -1, 0, NaN, Infinity, '1', null, undefined, {}])
    expect(validPreviewZoom(factor)).toBe(false)
})

test('absolute upstream links stay inside the proxy unless selecting or opening a new tab', () => {
  const upstream = 'https://github.com'
  const proxy = 'http://127.0.0.1:4000'
  const link = (href: string, target = '') => ({ href, target })
  expect(upstreamLinkTarget(link('https://github.com/a/b?c=1#d'), upstream, proxy, false)).toBe(
    'http://127.0.0.1:4000/a/b?c=1#d',
  )
  expect(upstreamLinkTarget(link('https://github.com/a'), upstream, proxy, true)).toBeNull()
  expect(
    upstreamLinkTarget(link('https://github.com/a', '_blank'), upstream, proxy, false),
  ).toBeNull()
  expect(upstreamLinkTarget(link('https://docs.github.com/a'), upstream, proxy, false)).toBeNull()
  expect(upstreamLinkTarget(link('https://github.com/a'), undefined, proxy, false)).toBeNull()
  expect(upstreamLinkTarget(null, upstream, proxy, false)).toBeNull()
})

test('VIS.6.3 location messages are ok only for a document served below 400', () => {
  const href = 'http://shop.test/a'
  expect(previewLocationMessage(href, 200)).toEqual({ type: 'orchestos:location', href, ok: true })
  for (const status of [404, 500, undefined, '200', null])
    expect(previewLocationMessage(href, status).ok).toBe(false)
})
