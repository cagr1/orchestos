import { expect, test } from 'bun:test'
import { taskScopeLines } from './task-prompt.ts'

test('USO.70.2 task scope permits read-only git and demands completion with verification', () => {
  const lines = taskScopeLines(['src/out.ts'])
  expect(lines.length).toBeLessThanOrEqual(6)
  expect(lines[0]).toContain('finished and verified')
  expect(lines[1]).toContain('src/out.ts')
  expect(lines[1]).toContain('guide, not a limit')
  expect(lines[2]).toContain("Run the project's build and tests and fix what fails")
  expect(lines[3]).toContain('work is preserved and a human reviews the diff')
  expect(lines[4]).toContain('Read-only git commands (status, diff, log, show) are allowed')
  expect(lines[4]).toContain('Never run commit, reset, checkout, rebase, push')
  expect(lines[5]).toContain('Never modify .git/, .orchestos/ or orchestos.config.yaml')
  expect(lines[5]).toContain('what you could not verify')
})
