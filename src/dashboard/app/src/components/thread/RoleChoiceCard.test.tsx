import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProviderSnapshot } from '@/api/settings'
import {
  chatModelLabel,
  RoleChoiceCardContent,
  roleChoiceBody,
  roleChoiceFor,
} from './RoleChoiceCard'

const provider = (id: string, over: Partial<ProviderSnapshot> = {}): ProviderSnapshot => ({
  id,
  label: id === 'claude' ? 'Claude' : 'Codex',
  installed: true,
  functional: true,
  auth: { status: 'ok' },
  version: null,
  latestVersion: null,
  updateAvailable: false,
  checkedAt: 0,
  models: [],
  ...over,
})

test('card appears only with 2+ ready CLIs and no saved choice', () => {
  const both = [provider('claude'), provider('codex')]
  expect(roleChoiceFor(both, 'claude', null)?.other.id).toBe('codex')
  expect(roleChoiceFor([provider('claude')], 'claude', null)).toBeNull()
  expect(
    roleChoiceFor([provider('claude'), provider('codex', { installed: false })], 'claude', null),
  ).toBeNull()
  expect(
    roleChoiceFor(
      [provider('claude'), provider('codex', { auth: { status: 'missing' } })],
      'claude',
      null,
    ),
  ).toBeNull()
  expect(roleChoiceFor(both, 'claude', 'solo')).toBeNull()
  expect(roleChoiceFor(both, 'claude', 'team')).toBeNull()
  expect(roleChoiceFor(both, 'api', null)).toBeNull()
})

test('card never appears when any role is assigned', () => {
  const both = [provider('claude'), provider('codex')]
  expect(roleChoiceFor(both, 'claude', null, { reviewer: null, qa: null })?.other.id).toBe('codex')
  expect(roleChoiceFor(both, 'claude', null, { executor_judgment: null })?.other.id).toBe('codex')
  expect(
    roleChoiceFor(both, 'claude', null, { reviewer: { agent: 'codex', model: '' } }),
  ).toBeNull()
})

test('card offers Solo and Team with the CLI names', () => {
  const choice = roleChoiceFor([provider('claude'), provider('codex')], 'claude', undefined)
  if (!choice) throw new Error('no choice')
  const html = renderToStaticMarkup(
    createElement(RoleChoiceCardContent, {
      choice,
      chatModel: 'opus',
      onSolo: () => {},
      onTeam: () => {},
    }),
  )
  expect(html).toContain('Claude · Codex detected')
  expect(html).toContain('Solo opus')
  expect(html).toContain('Team — Claude writes · Codex reviews')
})

test('Solo saves only the choice; Team also assigns the Reviewer to the other CLI', () => {
  const choice = roleChoiceFor([provider('claude'), provider('codex')], 'claude', null)
  if (!choice) throw new Error('no choice')
  expect(roleChoiceBody('solo', choice)).toEqual({ roleChoice: 'solo' })
  expect(roleChoiceBody('team', choice)).toEqual({
    roleChoice: 'team',
    roleAssignments: { reviewer: { agent: 'codex', model: '' } },
  })
})

test('Solo names the model with the composer label', () => {
  const catalogs = [
    {
      id: 'claude',
      efforts: [],
      models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', short: 'Opus 5.5' }],
    },
  ]
  expect(chatModelLabel(catalogs, 'claude', 'claude-opus-5-5')).toBe('Opus 5.5')
  expect(chatModelLabel(catalogs, 'codex', 'gpt-6-luna')).toBe('gpt-6-luna')
})
