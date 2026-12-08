import { describe, expect, test } from 'bun:test'
import {
  missingRoleModels,
  ROUTING_ROLE_KEYS,
  type RoutingAgent,
  routingAgentAllowed,
  routingAssignment,
  suggestReplacement,
  suggestUnassignedRoles,
} from './routing-roles'

const cli: RoutingAgent = {
  id: 'codex',
  label: 'Codex',
  installed: true,
  taskEngine: true,
  models: [
    { id: 'first', name: 'First' },
    { id: 'preferred', name: 'Preferred', default: true },
  ],
  efforts: [],
}

describe('ONB.2 routing suggestions', () => {
  test('places the judgment executor directly after mechanical', () => {
    expect(ROUTING_ROLE_KEYS).toEqual([
      'orchestrator',
      'executor',
      'executor_judgment',
      'reviewer',
      'auxiliary',
    ])
    expect(routingAgentAllowed('executor_judgment', { ...cli, taskEngine: false }, [])).toBe(false)
  })
  test('fills each unassigned role with the selector default model', () => {
    const roles = suggestUnassignedRoles({}, [cli], 'codex', [])
    for (const role of ROUTING_ROLE_KEYS)
      expect(roles[role]).toEqual({ agent: 'codex', model: 'preferred' })
    expect(routingAssignment({ ...cli, models: [cli.models[0]] }).model).toBe('first')
  })
  test('keeps assigned roles intact and disappears when nothing can be filled', () => {
    const assignment = { agent: 'other', model: 'kept', effort: 'medium' }
    const roles = suggestUnassignedRoles({ executor: assignment }, [cli], 'codex', [])
    expect(roles.executor).toBe(assignment)
    expect(suggestUnassignedRoles(roles, [cli], 'codex', [])).toBe(roles)
  })
  test('OpenCode cannot fill orchestrator', () => {
    const opencode = { ...cli, id: 'opencode' }
    const roles = suggestUnassignedRoles({}, [opencode], 'opencode', [])
    expect(roles.orchestrator).toBeUndefined()
    for (const role of ['executor', 'reviewer', 'auxiliary'])
      expect(roles[role]?.agent).toBe('opencode')
    expect(suggestUnassignedRoles(roles, [opencode], 'opencode', [])).toBe(roles)
  })
  test('generic CLIs fill only executor and use its default model fallback', () => {
    const generic = { ...cli, id: 'custom', generic: true, models: [] }
    expect(suggestUnassignedRoles({}, [generic], 'custom', [])).toEqual({
      executor: { agent: 'custom', model: 'default' },
      executor_judgment: { agent: 'custom', model: 'default' },
    })
  })
  test('taskEngine false excludes executor, matching the selector', () => {
    const noEngine = { ...cli, taskEngine: false }
    expect(routingAgentAllowed('executor', noEngine, [])).toBe(false)
    const roles = suggestUnassignedRoles({}, [noEngine], 'codex', [])
    expect(roles.executor).toBeUndefined()
    expect(roles.reviewer?.agent).toBe('codex')
  })
  test('null, API, missing, uninstalled, hidden and disabled candidates do not suggest', () => {
    const empty = {}
    for (const suggestion of [null, 'api', 'missing'])
      expect(suggestUnassignedRoles(empty, [cli], suggestion, [])).toBe(empty)
    for (const candidate of [
      { ...cli, installed: false },
      { ...cli, models: [] },
    ])
      expect(suggestUnassignedRoles(empty, [candidate], 'codex', [])).toBe(empty)
    expect(suggestUnassignedRoles(empty, [cli], 'codex', ['codex'])).toBe(empty)
    expect(routingAgentAllowed('executor', cli, ['codex'], 'codex')).toBe(true)
  })
})

describe('CLI.1 missing role models', () => {
  test('only judges assigned roles with a populated catalog for their agent', () => {
    expect(
      missingRoleModels(
        {
          executor: { agent: 'codex', model: 'missing' },
          reviewer: { agent: 'codex', model: 'preferred' },
          auxiliary: null,
          orchestrator: { agent: 'claude', model: 'unknown' },
        },
        [cli],
      ),
    ).toEqual(['executor'])
    expect(
      missingRoleModels({ executor: { agent: 'codex', model: 'missing' } }, [
        { ...cli, models: [] },
      ]),
    ).toEqual([])
  })
  test('suggests the highest numeric version in the same family', () => {
    const models = (ids: string[]) => ids.map((id) => ({ id, name: id }))
    expect(suggestReplacement('gpt-6.1-sol', models(['gpt-6.2-sol', 'gpt-6-luna']))).toBe(
      'gpt-6.2-sol',
    )
    expect(
      suggestReplacement('gpt-6.1-sol', models(['gpt-6.9-sol', 'gpt-6.10-sol', 'gpt-7-sol'])),
    ).toBe('gpt-7-sol')
    expect(
      suggestReplacement(
        'claude-opus-4-5',
        models(['claude-opus-4-6', 'claude-opus-4-10', 'claude-sonnet-5']),
      ),
    ).toBe('claude-opus-4-10')
    expect(suggestReplacement('gpt-6.1-sol', models(['gpt-6-luna']))).toBeNull()
    expect(suggestReplacement('gpt-6.1-sol', [])).toBeNull()
  })
})
