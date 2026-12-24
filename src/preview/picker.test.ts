import { expect, test } from 'bun:test'
import {
  backdropColor,
  captureSelectors,
  chooseLayer,
  elementPayload,
  isEmptyLayer,
  isPageCursor,
  type LayerShape,
  opensAsTab,
  openTabMessage,
  type PickElement,
  pickWithScreenshot,
  previewLocationMessage,
  sightLayer,
  stepLayer,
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
  expect(upstreamLinkTarget(link('https://github.com//a'), upstream, proxy, false)).toBe(
    `${proxy}//a`,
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

test('only full-screen overlays without content are skipped', () => {
  const view = { width: 1000, height: 700 }
  const grain: LayerShape = {
    rect: { x: 0, y: 0, width: 1000, height: 700 },
    position: 'fixed',
    backgroundImage: 'url("noise.svg")',
    text: ' ',
    hasContent: false,
  }
  expect(isEmptyLayer(grain, view)).toBe(true)
  expect(isEmptyLayer({ ...grain, text: 'Accept cookies' }, view)).toBe(false)
  expect(isEmptyLayer({ ...grain, hasContent: true }, view)).toBe(false)
  expect(isEmptyLayer({ ...grain, position: 'static' }, view)).toBe(false)
  expect(isEmptyLayer({ ...grain, position: 'absolute' }, view)).toBe(false)
  expect(isEmptyLayer({ ...grain, position: 'absolute', backgroundImage: 'none' }, view)).toBe(true)
  expect(isEmptyLayer({ ...grain, rect: { x: 0, y: 0, width: 1000, height: 60 } }, view)).toBe(
    false,
  )
})

test('only a small fixed element that ignores the mouse is the cursor of the page', () => {
  const cursor = { width: 16, height: 16 }
  const yes = () => true
  const no = () => false
  expect(isPageCursor(cursor, yes, yes)).toBe(true)
  expect(isPageCursor(cursor, no, yes)).toBe(false)
  expect(isPageCursor(cursor, yes, no)).toBe(false)
  expect(isPageCursor({ width: 1000, height: 60 }, yes, yes)).toBe(false)
  expect(isPageCursor(null, yes, yes)).toBe(false)
})

test('a layer that stays put while the pointer travels does not follow it', () => {
  const first = sightLayer(undefined, { left: 0, top: 0, x: 5, y: 5 })
  expect(first.follows).toBeUndefined()
  expect(sightLayer(first, { left: 0, top: 0, x: 7, y: 5 }).follows).toBeUndefined()
  expect(sightLayer(first, { left: 0, top: 0, x: 30, y: 5 }).follows).toBe(false)
  const moved = sightLayer(first, { left: 2, top: 0, x: 7, y: 5 })
  expect(moved.follows).toBe(true)
  expect(sightLayer(moved, { left: 2, top: 0, x: 30, y: 5 }).follows).toBe(true)
})

test('the pointer lands under empty layers and the arrows reach every layer', () => {
  const stack = ['grain', 'line', 'section', 'html']
  const isEmpty = (el: string) => el === 'grain'
  const start = chooseLayer(stack, isEmpty)
  if (!start) throw new Error('No layer chosen')
  expect(start.chosen).toBe('line')
  expect(stepLayer(stack, start, -1).chosen).toBe('grain')
  const lower = stepLayer(stack, start, 1)
  expect(lower.chosen).toBe('section')
  expect(chooseLayer(stack, isEmpty, lower)?.chosen).toBe('section')
  expect(chooseLayer(['title', 'section', 'html'], isEmpty, lower)?.chosen).toBe('title')
  const last = { base: 'line', chosen: 'html' }
  expect(stepLayer(stack, last, 1)).toEqual(last)
  expect(chooseLayer(['grain'], isEmpty)?.chosen).toBe('grain')
  expect(chooseLayer([], isEmpty)).toBeNull()
})

test('open-tab needs a gesture and http(s), and gives a proxy link its real origin', () => {
  const proxy = 'http://127.0.0.1:6000'
  expect(openTabMessage(`${proxy}/a?b=1#c`, 'https://shop.test', proxy, true)).toEqual({
    type: 'orchestos:open-tab',
    href: 'https://shop.test/a?b=1#c',
  })
  expect(openTabMessage('https://docs.test/', undefined, proxy, true)?.href).toBe(
    'https://docs.test/',
  )
  expect(openTabMessage(`${proxy}//assets/logo`, 'https://shop.test', proxy, true)?.href).toBe(
    'https://shop.test//assets/logo',
  )
  expect(openTabMessage('https://docs.test/', undefined, proxy, false)).toBeNull()
  for (const href of ['mailto:a@b.test', 'javascript:alert(1)'])
    expect(openTabMessage(href, undefined, proxy, true)).toBeNull()
})

test('window.open with window features or a named target stays a real window', () => {
  const url = 'https://docs.test/'
  for (const features of [undefined, '', 'noopener', 'noopener,noreferrer'])
    expect(opensAsTab(url, '_blank', features)).toBe(true)
  expect(opensAsTab(url, undefined, undefined)).toBe(true)
  expect(opensAsTab(url, '_blank', 'width=500,height=600')).toBe(false)
  expect(opensAsTab(url, 'login', undefined)).toBe(false)
  expect(opensAsTab('', '_blank', undefined)).toBe(false)
})
