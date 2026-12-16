import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActivityGlyph, type GlyphVerb } from './ActivityGlyph'

const verbs: GlyphVerb[] = [
  'Reading',
  'Searching',
  'Writing',
  'Editing',
  'Running',
  'Browsing',
  'Thinking',
]
const render = (verb: GlyphVerb, animate: boolean) =>
  renderToStaticMarkup(createElement(ActivityGlyph, { verb, animate }))

test('cada verbo dibuja su propio glifo', () => {
  const bodies = verbs.map((verb) => {
    const html = render(verb, true)
    expect(html).toContain(`data-glyph="${verb}"`)
    return html.replace(/^<svg[^>]*>/, '')
  })
  expect(new Set(bodies).size).toBe(verbs.length)
  expect(render('Fetching', true).replace(/^<svg[^>]*>/, '')).toBe(bodies[5])
})

test('sin movimiento el glifo queda estático', () => {
  for (const verb of verbs) expect(render(verb, false)).not.toContain('data-animated')
  expect(render('Reading', true)).toContain('data-animated')
})
