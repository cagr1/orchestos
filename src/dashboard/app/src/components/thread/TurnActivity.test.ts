import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TurnActivity } from './TurnActivity'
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

test('finished turns render their blocks without an entrance', () => {
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, new Date().toISOString())] }),
  )
  expect(html).toContain('data-block-enter="static"')
  expect(html).not.toContain('opacity:0')
})

test('a resumed turn does not replay its steps even when they are recent', () => {
  const live = { elapsed: '1 s' }
  const resumed = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, '2026-01-01T00:00:00Z')], live }),
  )
  expect(resumed).toContain('data-block-enter="static"')
  expect(resumed).not.toContain('opacity:0')
  const fresh = renderToStaticMarkup(
    createElement(TurnActivity, { steps: [step(1, new Date().toISOString())], live }),
  )
  expect(fresh).toContain('data-block-enter="static"')
  expect(fresh).not.toContain('opacity:0')
})

test('a finished turn shows its time once and without a pulse', () => {
  const steps = [step(1, '2026-12-13T10:00:00Z')]
  const finished = renderToStaticMarkup(createElement(TurnActivity, { steps, workedMs: 192_000 }))
  expect(finished.match(/Worked for 3 m 12 s/g)).toHaveLength(1)
  expect(finished).not.toContain('data-glyph')
  const live = renderToStaticMarkup(
    createElement(TurnActivity, { steps, workedMs: 192_000, live: { elapsed: '1 s' } }),
  )
  expect(live).not.toContain('Worked for')
  expect(renderToStaticMarkup(createElement(TurnActivity, { steps, workedMs: 400 }))).toContain(
    'Worked for 0 s',
  )
})

test('streamed text replaces Thinking and the elapsed time stays outside the live announcement', () => {
  const base = step(1, '2026-12-13T10:00:00Z')
  const steps = [
    { ...base, seq: 1, type: 'reasoning' as const, tool: null, detail: 'Texto anterior' },
    { ...base, seq: 2, type: 'text' as const, tool: null, detail: 'Respuesta parcial' },
    { ...base, seq: 3, type: 'reasoning' as const, tool: null, detail: null },
  ]
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps, live: { elapsed: '2 s', hasLiveText: true } }),
  )
  expect(html).toContain('Thought')
  expect(html).not.toContain('data-state="open"')
  expect(html).not.toContain('Thinking')
  expect(html).toMatch(/aria-live="polite"[^>]*>Writing<\/span>/)
  expect(html).toContain('tabular-nums">2 s</span>')
})

test('the live action shows the basename and exposes the relative path by keyboard', () => {
  const reading = { ...step(1, '2026-12-13T10:00:00Z'), ok: null, target: '/repo/src/factura.ts' }
  const html = renderToStaticMarkup(
    createElement(TurnActivity, {
      steps: [reading],
      projectPath: '/repo',
      live: { elapsed: '2 s' },
    }),
  )
  expect(html).toContain('title="src/factura.ts"')
  expect(html).toContain('tabindex="0"')
  expect(html).toContain('Reading · <code aria-hidden="true">factura.ts</code>')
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

test('el glifo solo aparece mientras el turno está activo', () => {
  const steps = [step(1, '2026-12-13T10:00:00Z')]
  const live = renderToStaticMarkup(
    createElement(TurnActivity, { steps, live: { elapsed: '1 s' } }),
  )
  expect(live).toContain('data-glyph')
  expect(live).not.toContain('data-animated')
})
