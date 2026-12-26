import { expect, test } from 'bun:test'
import type { ElementPayload } from '../../../../../preview/picker'
import {
  designFeedbackBlock,
  drawingBlock,
  feedbackAfterTask,
  feedbackAfterTurn,
  feedbackSelectors,
  samePage,
  visibleFeedback,
} from './design-feedback'

const selectorsOf = (content: string) => feedbackSelectors(content).map(({ selector }) => selector)
const at = (...selectors: string[]) => selectors.map((selector) => ({ selector, url: '' }))

test('parts from several pages each carry their URL, and so do their selectors', () => {
  const element: ElementPayload = {
    id: 'a',
    url: 'http://localhost:5173/',
    tag: 'h1',
    text: 'Hi',
    selector: '#a',
    html: '<h1></h1>',
    styles: {},
    rect: { x: 0, y: 0, width: 1, height: 1 },
  }
  const urls = ['http://localhost:5173/', 'https://one.test/x', 'https://two.test/y']
  const block = designFeedbackBlock(
    urls.map((url, index) => ({
      element: { ...element, url, selector: `#s${index}` },
      feedback: '',
    })),
  )
  expect(block).toStartWith(
    '## Design feedback: 3 pages\n\n### 1. h1 "Hi"\n**URL:** http://localhost:5173/\n**Selector:** `#s0`',
  )
  expect(block).toContain('### 3. h1 "Hi"\n**URL:** https://two.test/y\n')
  expect(feedbackSelectors(block)).toEqual(
    urls.map((url, index) => ({ selector: `#s${index}`, url })),
  )
  expect(samePage('https://one.test/x?q=1', 'https://one.test/x')).toBe(true)
  expect(samePage('https://one.test/x', 'https://two.test/x')).toBe(false)
})

test('feedback numbers elements and includes the real URL and empty feedback', () => {
  const element: ElementPayload = {
    id: 'pick-1',
    url: 'http://localhost:5173/about',
    tag: 'h1',
    text: 'Hello',
    selector: '#title',
    html: '<h1 id="title">Hello</h1>',
    styles: { color: 'red' },
    rect: { x: 0, y: 0, width: 20, height: 10 },
  }
  expect(
    designFeedbackBlock([
      { element, feedback: '' },
      { element: { ...element, tag: 'button' }, feedback: 'Bigger' },
    ]),
  ).toBe(
    '## Design feedback: /about\n\n**URL:** http://localhost:5173/about\n\n' +
      '### 1. h1 "Hello"\n**Selector:** `#title`\n**Text:** "Hello"\n**Feedback:** (none)\n**HTML:**\n```html\n<h1 id="title">Hello</h1>\n```\n\n' +
      '### 2. button "Hello"\n**Selector:** `#title`\n**Text:** "Hello"\n**Feedback:** Bigger\n**HTML:**\n```html\n<h1 id="title">Hello</h1>\n```',
  )
  const withShot = designFeedbackBlock([
    { element, feedback: '' },
    { element, feedback: '', dataUrl: 'data:image/png;base64,YQ==' },
  ])
  expect(selectorsOf(withShot)).toEqual(['#title', '#title'])
  expect(selectorsOf(`Please update this.\n\n${withShot}`)).toEqual(['#title', '#title'])
  expect(withShot.match(/\*\*Screenshot:\*\*/g)).toHaveLength(1)
  expect(withShot).toContain(
    '**Text:** "Hello"\n**Screenshot:** element-2.png (attached)\n**Feedback:**',
  )
})

test('only selectors in the design feedback block are returned in order', () => {
  expect(feedbackSelectors('**Selector:** `#outside`')).toEqual([])
  expect(
    selectorsOf(
      '**Selector:** `#outside`\n## Design feedback: /\n**Selector:** `#first`\n**Selector:** `main > h1`\n## Other\n**Selector:** `#outside`',
    ),
  ).toEqual(['#first', 'main > h1'])
})

test('after capture requires the pending transition, design feedback, edits and an unseen turn', () => {
  const content = '## Design feedback: /\n**Selector:** `h1`'
  const requested = new Set<string>()
  const edits = [{ tool: 'Edit', added: null, removed: null }]
  const decide = (wasPending = true, pending = false, message = content, steps = edits) =>
    feedbackAfterTurn(wasPending, pending, 'turn-1', message, steps, requested)
  expect(decide()).toEqual(at('h1'))
  expect(decide(false)).toEqual([])
  expect(decide(true, true)).toEqual([])
  expect(decide(true, false, 'Hello')).toEqual([])
  expect(decide(true, false, content, [])).toEqual([])
  expect(decide(true, false, content, [{ tool: 'Read', added: null, removed: null }])).toEqual([])
  expect(decide(true, false, content, [{ tool: 'Write', added: null, removed: null }])).toEqual(
    at('h1'),
  )
  for (const step of [
    { tool: 'apply_patch', added: 1, removed: 0 },
    { tool: null, added: 0, removed: 1 },
  ])
    expect(feedbackAfterTurn(true, false, 'turn-1', content, [step], requested)).toEqual(at('h1'))
  requested.add('turn-1')
  expect(decide()).toEqual([])
})

test('a pointed element is captured again when the task its turn created is integrated', () => {
  const content = '## Design feedback: /\n\n### 1. h1 "Hi"\n**Selector:** `h1`\n'
  const requested = new Set<string>()
  expect(feedbackAfterTask('running', 'done', 'task:a', content, requested)).toEqual(at('h1'))
  // Already done when first seen (reload, old session): no capture.
  expect(feedbackAfterTask(undefined, 'done', 'task:a', content, requested)).toEqual([])
  expect(feedbackAfterTask('done', 'done', 'task:a', content, requested)).toEqual([])
  expect(feedbackAfterTask('running', 'failed', 'task:a', content, requested)).toEqual([])
  expect(feedbackAfterTask('running', 'done', 'task:a', 'no block', requested)).toEqual([])
  requested.add('task:a')
  expect(feedbackAfterTask('running', 'done', 'task:a', content, requested)).toEqual([])
})

test('a drawing block keeps selectors readable and names the image only when there is one', () => {
  const element: ElementPayload = {
    id: 'el-1',
    url: 'http://localhost:9999/shop',
    tag: 'button',
    text: 'Buy',
    selector: '#buy',
    html: `<button id="buy">${'x'.repeat(700)}</button>`,
    styles: {},
    rect: { x: 0, y: 0, width: 20, height: 10 },
  }
  const drawing = {
    url: 'http://localhost:5173/shop',
    snapshot: { html: '', width: 800, height: 600, scale: 2, scroll: { x: 0, y: 120.4 } },
    marks: [
      { tool: 'arrow' as const, color: '#ff3b30' as const, elements: [element] },
      { tool: 'text' as const, color: '#0d99ff' as const, text: 'Bigger', elements: [] },
    ],
    feedback: '',
  }
  const block = drawingBlock({ ...drawing, image: 'drawing.png' })
  expect(block).toStartWith(
    '## Design feedback: /shop\n\n**URL:** http://localhost:5173/shop\n**Viewport:** 800×600 · scroll 120\n**Screenshot:** drawing.png (attached)\n**Feedback:** (none)',
  )
  expect(block).toContain('### 1. arrow · red\n**Selector:** `#buy`')
  expect(block).toContain('### 2. text · blue\n**Text:** "Bigger"')
  expect(block).not.toContain('x'.repeat(600))
  expect(feedbackSelectors(block)).toEqual([
    { selector: '#buy', url: 'http://localhost:5173/shop' },
  ])
  expect(visibleFeedback(block)).toBe('Bigger')
  const noted = drawingBlock({ ...drawing, feedback: 'Start here\n\nNo gap', image: 'drawing.png' })
  expect(visibleFeedback(`Look\n\n${noted}\n\nThanks`)).toBe(
    'Look\n\nStart here\n\nNo gap\n\nBigger\n\nThanks',
  )
  const wordless = drawingBlock({
    ...drawing,
    marks: drawing.marks.slice(0, 1),
    image: 'drawing.png',
  })
  expect(visibleFeedback(wordless)).toBe('arrow · red')
  const picked = designFeedbackBlock([{ element, feedback: '' }])
  expect(visibleFeedback(`Make it blue\n\n${picked}`)).toBe('Make it blue\n\nbutton "Buy"')
  expect(visibleFeedback('**URL:** kept')).toBe('**URL:** kept')
  expect(drawingBlock({ ...drawing, image: undefined })).not.toContain('drawing.png')
})

test('a stroke never takes the picture of the element that follows it', () => {
  const content =
    '## Design feedback: /\n\n**URL:** http://a.test/\n**Screenshot:** drawing-1.png (attached)\n\n### 1. pen · red\n**Selector:** `#a`\n**Selector:** `#b`\n\n' +
    '## Design feedback: /\n\n**URL:** http://a.test/\n\n### 1. h1 "Hi"\n**Selector:** `h1`\n**Screenshot:** element-2.png (attached)'
  expect(feedbackSelectors(content).map(({ image }) => image)).toEqual([
    undefined,
    undefined,
    'element-2.png',
  ])
})
