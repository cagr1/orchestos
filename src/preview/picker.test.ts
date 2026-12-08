import { expect, test } from 'bun:test'
import { elementPayload, type PickElement, uniqueSelector } from './picker'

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
