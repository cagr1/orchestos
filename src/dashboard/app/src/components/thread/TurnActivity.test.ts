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
    createElement(TurnActivity, { steps: [step(1, new Date().toISOString())], defaultOpen: true }),
  )
  expect(html).toContain('data-block-enter="static"')
  expect(html).not.toContain('opacity:0')
})

test('a resumed turn does not replay its steps even when they are recent', () => {
  const live = { elapsed: '1 s' }
  const resumed = renderToStaticMarkup(
    createElement(TurnActivity, {
      steps: [step(1, '2026-01-01T00:00:00Z')],
      live,
      defaultOpen: true,
    }),
  )
  expect(resumed).toContain('data-block-enter="static"')
  expect(resumed).not.toContain('opacity:0')
  const fresh = renderToStaticMarkup(
    createElement(TurnActivity, {
      steps: [step(1, new Date().toISOString())],
      live,
      defaultOpen: true,
    }),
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
    createElement(TurnActivity, {
      steps,
      live: { elapsed: '2 s', hasLiveText: true },
      defaultOpen: true,
    }),
  )
  expect(html).toContain('Thought')
  expect(html).not.toContain('data-state="open"')
  expect(html).not.toContain('Thinking')
  expect(html).toMatch(/aria-live="polite"[^>]*><span[^>]*>Writing<\/span>/)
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

const narrated = [
  {
    ...step(1, '2026-01-01T00:00:00Z'),
    type: 'text' as const,
    tool: null,
    detail: 'Voy a leer. Leo a.',
  },
  step(2, '2026-01-01T00:00:00Z'),
]

test('la narración en curso se pinta una sola vez, con la actividad plegada o abierta', () => {
  const live = { elapsed: '1 s' }
  const closed = renderToStaticMarkup(createElement(TurnActivity, { steps: narrated, live }))
  expect(closed).toContain('data-turn-narration="" ')
  expect(closed.split('Leo a.').length).toBe(2)
  expect(closed).not.toContain('Voy a leer.')
  expect(closed).not.toContain('data-thread-tools')
  const open = renderToStaticMarkup(
    createElement(TurnActivity, { steps: narrated, live, defaultOpen: true }),
  )
  expect(open).not.toContain('data-turn-narration')
})

test('un turno sin texto final deja la última narración como respuesta, fuera de la fila', () => {
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps: narrated, answerMissing: true }),
  )
  expect(html).toContain('data-turn-fallback')
  expect(html).toContain('Leo a.')
  expect(html).toContain('Activity')
  expect(html).not.toContain('data-turn-details')
})

test('doce capturas son una miniatura', () => {
  const shots = Array.from({ length: 12 }, (_, index) => ({
    ...step(index + 1, '2026-01-01T00:00:00Z'),
    tool: 'preview_screenshot',
    output: `preview-shot:${index}.png`,
  }))
  const html = renderToStaticMarkup(createElement(TurnActivity, { steps: shots, projectId: 'p' }))
  expect(html.split('data-turn-shots').length).toBe(2)
})

test('el verbo cuenta el grupo en curso y la fila sin actividad reciente queda quieta', () => {
  const steps = [1, 2, 3].map((seq) => ({ ...step(seq, '2026-01-01T00:00:00Z'), ok: null }))
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps, live: { elapsed: '1 s' } }),
  )
  expect(html).toContain('Reading 3 files')
  expect(html).not.toContain('data-pulse')
})

test('un turno sin herramientas ni razonamiento no pinta fila', () => {
  const html = renderToStaticMarkup(createElement(TurnActivity, { steps: [], workedMs: 1000 }))
  expect(html).not.toContain('data-turn-toggle')
  expect(html).not.toContain('Worked for')
})

test('el verbo no toma el conteo de otra herramienta del grupo', () => {
  const steps = [
    { ...step(1, '2026-01-01T00:00:00Z'), ok: null },
    { ...step(2, '2026-01-01T00:00:00Z'), tool: 'WebFetch' },
    { ...step(3, '2026-01-01T00:00:00Z'), tool: 'WebFetch' },
  ]
  const html = renderToStaticMarkup(
    createElement(TurnActivity, { steps, live: { elapsed: '1 s' } }),
  )
  expect(html).not.toContain('2 pages')
})
