import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isFreshTurn, TurnActivity } from './TurnActivity'

test('turn activity text can be selected', () => {
  // Text steps render ThreadMarkdown, whose reduced-motion hook reads window.
  // Children exercise the selectable container without browser-only descendants.
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [] }, 'Informe seleccionable'),
  )
  expect(html).toMatch(/<div class="space-y-1 select-text" data-turn-activity="">/)
  expect(html).toContain('Informe seleccionable')
})

const step = (seq: number, createdAt: string) => ({
  seq,
  type: 'tool_use' as const,
  tool: 'Read',
  target: 'a.ts',
  added: null,
  removed: null,
  exitCode: null,
  ok: true,
  output: null,
  detail: null,
  durationMs: null,
  createdAt,
})

test('a live turn enters animated only when it just started', () => {
  const now = Date.parse('2026-12-13T10:00:10Z')
  expect(isFreshTurn([step(1, '2026-12-13T10:00:09Z')], now)).toBe(true)
  expect(isFreshTurn([step(1, '2026-12-13T10:00:00Z'), step(2, '2026-12-13T10:00:09Z')], now)).toBe(
    false,
  )
  expect(isFreshTurn([], now)).toBe(false)
})

test('finished turns render their blocks without an entrance', () => {
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, new Date().toISOString())] }),
  )
  expect(html).toContain('data-block-enter="static"')
  expect(html).not.toContain('opacity:0')
})

test('a resumed live turn shows its blocks still; a fresh one fades them in', () => {
  const live = { elapsed: '1 s' }
  const resumed = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, '2026-01-01T00:00:00Z')], live }),
  )
  expect(resumed).toContain('data-block-enter="static"')
  expect(resumed).not.toContain('opacity:0')
  const fresh = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, new Date().toISOString())], live }),
  )
  expect(fresh).toContain('data-block-enter="animate"')
  expect(fresh).toContain('opacity:0')
})
