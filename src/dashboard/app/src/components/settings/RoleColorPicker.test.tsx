import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { roleColor } from '@/lib/roleColors'
import { RoleColorPicker } from './RoleColorPicker'

test('renders a labelled group of six native radios swatches with the value checked', () => {
  const html = renderToStaticMarkup(
    createElement(RoleColorPicker, { label: 'Reviewer', value: 'rose', onChange: () => {} }),
  )
  expect(html).toContain('aria-label="Reviewer color"')
  expect(html.match(/type="radio"/g)).toHaveLength(6)
  expect(html.match(/checked=""/g)).toHaveLength(1)
  expect(html).toContain('aria-label="Reviewer color: rose"')
})

test('role color falls back to the role default for missing or invalid values', () => {
  expect(roleColor('reviewer')).toBe('amber')
  expect(roleColor('executor', { executor: { color: 'nope' } })).toBe('sky')
  expect(roleColor('executor', { executor: { color: 'emerald' } })).toBe('emerald')
})
