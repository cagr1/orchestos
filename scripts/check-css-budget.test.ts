import { expect, it } from 'bun:test'
import { countCssLines } from './check-css-budget.ts'

it('counts CSS lines with and without a final newline', () => {
  expect(countCssLines('a {\n  color: red;\n}')).toBe(3)
  expect(countCssLines('a {\n  color: red;\n}\n')).toBe(3)
})
