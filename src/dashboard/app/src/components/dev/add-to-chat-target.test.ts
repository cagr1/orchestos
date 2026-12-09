import { describe, expect, test } from 'bun:test'
import { addToChatTarget } from './add-to-chat-target'

const claude = { id: 'session-claude', name: 'Claude', agent: 'claude' }
const codex = { id: 'session-codex', name: 'Codex', agent: 'codex' }

describe('addToChatTarget', () => {
  test('returns null without sessions', () => {
    expect(addToChatTarget([], null)).toBeNull()
    expect(addToChatTarget([], 'file-tab', claude.id)).toBeNull()
  })

  test('uses the only session regardless of the active tab', () => {
    expect(addToChatTarget([claude], claude.id)).toBe(claude.id)
    expect(addToChatTarget([claude], 'file-tab')).toBe(claude.id)
  })

  test('uses the active session or the first in tab order', () => {
    expect(addToChatTarget([claude, codex], codex.id)).toBe(codex.id)
    expect(addToChatTarget([claude, codex], 'file-tab')).toBe(claude.id)
    expect(addToChatTarget([codex, claude], null)).toBe(codex.id)
  })

  test('an explicit choice overrides the active session', () => {
    expect(addToChatTarget([claude, codex], claude.id, codex.id)).toBe(codex.id)
  })
})
