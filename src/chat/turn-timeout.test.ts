import { expect, test } from 'bun:test'
import { chatTurnTimeoutMs } from './turn-timeout.ts'

test('a Dev turn that edits gets 30 min; a read-only turn keeps 2 min; the env override wins', () => {
  expect(chatTurnTimeoutMs(true, '')).toBe(30 * 60_000)
  expect(chatTurnTimeoutMs(false, '')).toBe(120_000)
  expect(chatTurnTimeoutMs(true, '5000')).toBe(5000)
  expect(chatTurnTimeoutMs(false, 'x')).toBe(120_000)
})
