import { expect, test } from 'bun:test'
import { render } from './render.ts'

test('renders every occurrence and preserves literal placeholders inside data', () => {
  expect(render('{{title}}: {{body}} ({{title}})', { title: 'Plan', body: '{{example}}' })).toBe(
    'Plan: {{example}} (Plan)',
  )
})

test('rejects missing and unresolved template placeholders', () => {
  expect(() => render('{{missing}}', {})).toThrow('Missing prompt variable: missing')
  expect(() => render('{{toString}}', {})).toThrow('Missing prompt variable: toString')
  expect(() => render('{{{{title}}}}', { title: 'Plan' })).toThrow('Unresolved prompt placeholder')
})
