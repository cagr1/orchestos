import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PhaseRow } from './PhaseRow'
import { agentDisplayName, phaseEvents, phaseRowItems } from './phaseItems'

const step = (phase: string, extra: object = {}) => ({
  type: 'phase',
  detail: JSON.stringify({ phase, agent: 'codex', model: 'gpt-6-luna', ...extra }),
})

test('executor active: later phases dimmed, who names agent and model', () => {
  const items = phaseRowItems(phaseEvents([step('executor')]), agentDisplayName)!
  expect(items.map((item) => item.state)).toEqual(['active', 'future', 'future'])
  expect(items[0]).toMatchObject({ who: 'Codex · gpt-6-luna', color: 'sky' })
})

test('checks active keeps a neutral color and the executor is done', () => {
  const items = phaseRowItems(phaseEvents([step('executor'), step('checks')]), agentDisplayName)!
  expect(items.map((item) => item.state)).toEqual(['done', 'active', 'future'])
  expect(items[1]!.color).toBeUndefined()
})

test('reviewer uses the configured role color; skipped reviewer is struck through', () => {
  const steps = [step('executor'), step('checks'), step('reviewer')]
  const active = phaseRowItems(phaseEvents(steps), agentDisplayName, {
    reviewer: { color: 'rose' },
  })!
  expect(active[2]).toMatchObject({ state: 'active', color: 'rose' })
  const invalid = phaseRowItems(phaseEvents(steps), agentDisplayName, {
    reviewer: { color: 'hotpink' },
  })!
  expect(invalid[2]!.color).toBe('amber')
  const skipped = phaseRowItems(
    phaseEvents([...steps.slice(0, 2), step('reviewer', { skipped: true })]),
    agentDisplayName,
  )!
  expect(skipped[2]!.state).toBe('skipped')
  expect(renderToStaticMarkup(createElement(PhaseRow, { items: skipped }))).toContain(
    'line-through',
  )
})

test('no phase step yet renders no row; a retry reopens executor', () => {
  expect(phaseRowItems(phaseEvents([{ type: 'text', detail: 'x' }]), agentDisplayName)).toBeNull()
  const items = phaseRowItems(
    phaseEvents([step('executor'), step('checks'), step('executor')]),
    agentDisplayName,
  )!
  expect(items.map((item) => item.state)).toEqual(['active', 'future', 'future'])
})

test('active phase renders tint, color token and the animated glyph', () => {
  const html = renderToStaticMarkup(
    createElement(PhaseRow, {
      items: phaseRowItems(phaseEvents([step('executor')]), agentDisplayName)!,
    }),
  )
  expect(html).toContain('--phase-color:var(--role-sky)')
  expect(html).toContain('color-mix(in srgb, var(--phase-color) 12%, transparent)')
  expect(html).toContain('data-glyph="Working"')
  expect(html).toContain('Executor')
  expect(html).toContain('Checks')
  expect(html).toContain('Reviewer')
})

test('agent default model: who names only the agent, no dangling separator', () => {
  const items = phaseRowItems(phaseEvents([step('executor', { model: '' })]), agentDisplayName)
  expect(items?.[0]?.who).toBe('Codex')
})

test('judgment executor takes the executor_judgment color', () => {
  const items = phaseRowItems(
    phaseEvents([step('executor', { level: 'judgment' })]),
    agentDisplayName,
  )
  expect(items?.[0]?.color).toBe('emerald')
})

test('a phase the harness never entered is struck, not ticked', () => {
  const items = phaseRowItems(phaseEvents([step('executor'), step('reviewer')]), agentDisplayName)
  expect(items?.map((item) => item.state)).toEqual(['done', 'skipped', 'active'])
})
