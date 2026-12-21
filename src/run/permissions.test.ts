import { expect, test } from 'bun:test'
import type { OrcheConfig } from '../config/schema.ts'
import { CODEX_TASK_SANDBOX } from './executors/codex.ts'
import { OPENCODE_TASK_AUTO_FLAG } from './executors/opencode.ts'
import { describePermissions } from './permissions.ts'

function cfg(agent?: string, permissionMode?: 'manual'): OrcheConfig {
  return {
    config_version: 1,
    roles: agent ? { executor: { agent, model: 'm' } } : {},
    models: {},
    permissionMode,
  } as unknown as OrcheConfig
}

test('claude: la descripción distingue el catálogo y la aprobación por tarea', () => {
  const d = describePermissions(cfg('claude'))
  expect(d.tasks).toContain('native tools in Full access')
  expect(d.tasks).toContain('approval by task mode')
  expect(d.chat).toBe('read-only')
  expect(d.mode).toBe('yolo')
})

test('codex y opencode leen su flag de la constante', () => {
  expect(describePermissions(cfg('codex')).tasks).toContain(CODEX_TASK_SANDBOX)
  expect(describePermissions(cfg('opencode')).tasks).toContain(OPENCODE_TASK_AUTO_FLAG)
})

test('sin executor asignado: solo worktree; manual se refleja', () => {
  expect(describePermissions(cfg()).tasks).toBe('isolated worktree')
  expect(describePermissions(cfg('claude', 'manual')).mode).toBe('manual')
})
