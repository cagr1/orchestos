import { describe, expect, test } from 'bun:test'
import { modelLogoId } from './AgentComposer'

describe('modelLogoId', () => {
  test('alias de Claude usan el logo de Claude', () => {
    expect(modelLogoId({ id: 'opus' }, 'claude')).toBe('claude')
    expect(modelLogoId({ id: 'claude-sonnet-5-5' }, 'opencode')).toBe('claude')
  })
  test('el vendor manda y un modelo sin marca cae al CLI', () => {
    expect(modelLogoId({ id: 'x/y/z', vendor: 'deepseek' }, 'opencode')).toBe('deepseek')
    expect(modelLogoId({ id: 'gpt-6.2-sol' }, 'codex')).toBe('gpt-6.2-sol')
    expect(modelLogoId({ id: 'big-pickle' }, 'opencode')).toBe('opencode')
  })
})
