import { expect, test } from 'bun:test'
import type { ElementPayload } from '../../../../../preview/picker'
import { designFeedbackBlock } from './design-feedback'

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
      '### 1. h1 "Hello"\n**Selector:** `#title`\n**Text:** "Hello"\n**Feedback:** (none)\n**Styles:** `color: red`\n**HTML:**\n```html\n<h1 id="title">Hello</h1>\n```\n\n' +
      '### 2. button "Hello"\n**Selector:** `#title`\n**Text:** "Hello"\n**Feedback:** Bigger\n**Styles:** `color: red`\n**HTML:**\n```html\n<h1 id="title">Hello</h1>\n```',
  )
  const withShot = designFeedbackBlock([
    { element, feedback: '' },
    { element, feedback: '', dataUrl: 'data:image/png;base64,YQ==' },
  ])
  expect(withShot.match(/\*\*Screenshot:\*\*/g)).toHaveLength(1)
  expect(withShot).toContain(
    '**Text:** "Hello"\n**Screenshot:** element-2.png (attached)\n**Feedback:**',
  )
})
