import { expect, it } from 'bun:test'
import { taskTitle } from './TaskDetailPanel'

it('PUL.1 keeps the whole first line of the description', () => {
  const line = 'Build ONE self-contained HTML page '.repeat(5).trim()
  expect(taskTitle({ description: `${line}\nsecond line` })).toBe(line)
})
