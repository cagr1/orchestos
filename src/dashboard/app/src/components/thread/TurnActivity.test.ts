import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { isFreshTurn, TurnActivity } from './TurnActivity'
import { workedMs } from './thinking'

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

test('a finished turn shows how long it worked; a live or instant one does not', () => {
  const steps = [step(1, '2026-12-13T10:00:00Z')]
  const finished = renderToStaticMarkup(createElement(TurnActivity, { steps, workedMs: 192_000 }))
  expect(finished).toContain('Worked for 3 m 12 s')
  const live = renderToStaticMarkup(
    createElement(TurnActivity, { steps, workedMs: 192_000, live: { elapsed: '1 s' } }),
  )
  expect(live).not.toContain('Worked for')
  expect(renderToStaticMarkup(createElement(TurnActivity, { steps, workedMs: 400 }))).not.toContain(
    'Worked for',
  )
})

test('an empty live reasoning keeps earlier reasoning closed and shows the live line', () => {
  const base = step(1, '2026-12-13T10:00:00Z')
  const steps = [
    { ...base, seq: 1, type: 'reasoning' as const, tool: null, detail: 'Texto anterior' },
    { ...base, seq: 2, type: 'text' as const, tool: null, detail: 'Respuesta parcial' },
    { ...base, seq: 3, type: 'reasoning' as const, tool: null, detail: null },
  ]
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps, live: { elapsed: '2 s' } }),
  )
  expect(html).toContain('Thought')
  expect(html).not.toContain('data-state="open"')
  expect(html).toContain('Thinking…')
})

test('worked time comes from finished turns only', () => {
  const turn = {
    id: 't',
    settled: null,
    error: null,
    steps: [],
    createdAt: '2026-12-13T10:00:00Z',
    updatedAt: '2026-12-13T10:03:12Z',
  }
  expect(workedMs({ ...turn, status: 'completed' })).toBe(192_000)
  expect(workedMs({ ...turn, status: 'pending' })).toBeUndefined()
  expect(workedMs({ ...turn, status: 'interrupted' })).toBeUndefined()
})
