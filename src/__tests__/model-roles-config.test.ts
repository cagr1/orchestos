import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  defaultCliAssignment,
  loadOrcheConfig,
  NO_AGENT_CLI_MESSAGE,
  RoleUnassignedError,
  resolveRole,
  taskCreationBlocker,
} from '../config/load.ts'
import { handleApiConfigGet, handleApiConfigSet } from '../dashboard/handlers/config.ts'
import { taskFieldsFromRule } from '../router/engine-cascade.ts'

const cwd = process.cwd()
afterEach(() => process.chdir(cwd))
const request = (body: unknown) =>
  new Request('http://localhost/api/config', { method: 'PUT', body: JSON.stringify(body) })
const temp = () => mkdtempSync(join(tmpdir(), 'model-roles-'))

describe('model roles config', () => {
  it('blocks chat task creation only for an invalid rule or a non-git project', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  orchestrator: { agent: codex, model: m }\n  executor: { agent: codex, model: m }\n  reviewer: { agent: codex, model: m }\n',
      )
      expect(taskCreationBlocker(loadOrcheConfig(root))).toBeNull()
      const gitCfg = loadOrcheConfig(root)
      expect(taskCreationBlocker(gitCfg, [], { isGitRepo: false })).toContain(
        'not a git repository',
      )
      expect(taskCreationBlocker(gitCfg, [], { isGitRepo: true })).toBeNull()
      gitCfg.taskAgentRules = [{ match: { output: ['**'] }, agent: 'api' }]
      expect(taskCreationBlocker(gitCfg, ['src/app.ts'], { isGitRepo: false })).toContain(
        'codex agent',
      )
      gitCfg.taskAgentRules[0]!.model = 'api-model'
      expect(taskCreationBlocker(gitCfg, ['src/app.ts'], { isGitRepo: false })).toBeNull()
      gitCfg.roles.executor = { agent: 'api', model: 'm' }
      expect(taskCreationBlocker(gitCfg, [], { isGitRepo: false })).toBeNull()

      writeFileSync(join(root, 'orchestos.config.yaml'), '')
      expect(taskCreationBlocker(loadOrcheConfig(root))).toBeNull()
      expect(
        taskCreationBlocker(loadOrcheConfig(root), [], { isGitRepo: false, chatAgent: 'codex' }),
      ).toContain('not a git repository')
      expect(
        taskCreationBlocker(loadOrcheConfig(root), [], { isGitRepo: false, chatAgent: 'api' }),
      ).toBeNull()
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  orchestrator: { agent: codex, model: m }\n  executor: { agent: codex, model: m }\n',
      )
      expect(taskCreationBlocker(loadOrcheConfig(root))).toBeNull()
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'taskAgentRules:\n  - match: { output: ["src/**"] }\n    agent: codex\nroles:\n  orchestrator: { agent: codex, model: m }\n  reviewer: { agent: codex, model: m }\n',
      )
      const cfg = loadOrcheConfig(root)
      expect(taskCreationBlocker(cfg, ['src/app.ts'])).toContain('Task rule for codex has no model')
      cfg.taskAgentRules![0]!.model = 'm'
      expect(taskCreationBlocker(cfg, ['src/app.ts'])).toBeNull()
      expect(taskCreationBlocker(cfg, ['src/app.ts'], { isGitRepo: false })).toContain(
        'codex agent',
      )
      expect(taskCreationBlocker(cfg, ['docs/hola.md'])).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('default CLI skips unauthenticated and unmeasured CLIs', () => {
    const detect = () => [
      { id: 'claude', installed: true },
      { id: 'codex', installed: true },
    ]
    const health = (entries: [string, boolean][]) => () =>
      new Map(entries.map(([id, functional]) => [id, { functional }]))
    expect(defaultCliAssignment({ detect, health: health([]) })).toBeUndefined()
    expect(
      defaultCliAssignment({
        detect,
        health: health([
          ['claude', false],
          ['codex', true],
        ]),
      }),
    ).toEqual({ agent: 'codex', model: '' })
  })
  it('persists roleChoice as its own field, without assigning a role', async () => {
    const root = temp()
    const previousCwd = process.cwd()
    try {
      writeFileSync(join(root, 'orchestos.config.yaml'), 'agent: codex\n')
      process.chdir(root)
      expect((await handleApiConfigSet(request({ roleChoice: 'solo' }))).status).toBe(200)
      expect(loadOrcheConfig(root).roleChoice).toBe('solo')
      expect(loadOrcheConfig(root).roles.reviewer).toBeUndefined()
      const read = (await (await handleApiConfigGet(root)).json()) as { roleChoice: unknown }
      expect(read.roleChoice).toBe('solo')
      expect((await handleApiConfigSet(request({ roleChoice: 'otro' }))).status).toBe(400)
    } finally {
      process.chdir(previousCwd)
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('accepts an empty model on a CLI task rule but not on an api rule', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'taskAgentRules:\n  - match: { output: ["src/**"] }\n    agent: codex\n    model: ""\n  - match: { output: ["api/**"] }\n    agent: api\n    model: ""\n',
      )
      const cfg = loadOrcheConfig(root)
      expect(cfg.taskAgentRules![0]!.model).toBe('')
      expect(cfg.taskAgentRules![1]!.model).toBeUndefined()
      expect(taskCreationBlocker(cfg, ['src/app.ts'])).toBeNull()
      expect(taskFieldsFromRule(cfg.taskAgentRules![0]!, cfg)).toMatchObject({
        executor_model: '',
      })
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('migrates legacy API model values in memory', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'models:\n  planner: { provider: openrouter, model: p }\n  executor_heavy: { provider: openrouter, model: e }\n  qa: { provider: openrouter, model: q }\n',
      )
      const roles = loadOrcheConfig(root).roles
      expect(roles).toEqual({
        orchestrator: { agent: 'api', model: 'p', provider: 'openrouter' },
        executor: { agent: 'api', model: 'e', provider: 'openrouter' },
        reviewer: { agent: 'api', model: 'q', provider: 'openrouter' },
      })
      expect(roles.auxiliary).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('ignores the removed adversarialQA and refuterQA keys of an old config (ERP.5.2)', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'adversarialQA: true\nrefuterQA: true\npermissionMode: manual\n',
      )
      const cfg = loadOrcheConfig(root) as unknown as Record<string, unknown>
      expect(cfg.permissionMode).toBe('manual')
      expect('adversarialQA' in cfg).toBe(false)
      expect('refuterQA' in cfg).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('has no role defaults and gives the no-CLI error', () => {
    const root = temp()
    try {
      const cfg = loadOrcheConfig(root)
      expect(cfg.roles).toEqual({})
      const none = { detect: () => [] }
      expect(() => resolveRole(cfg, 'executor', undefined, none)).toThrow(
        new RoleUnassignedError('executor', NO_AGENT_CLI_MESSAGE),
      )
      expect(new RoleUnassignedError('executor').message).toBe(
        'Executor role is unassigned — assign it in Settings → Model routing',
      )
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('explicit role wins and rejects unknown agent ids', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'models:\n  executor_heavy: { provider: openrouter, model: legacy }\n  qa: { provider: openrouter, model: legacy-qa }\nroles:\n  executor: { agent: codex, model: gpt-6-luna, effort: medium }\n  reviewer: { agent: foo, model: bad }\n',
      )
      const roles = loadOrcheConfig(root).roles
      expect(roles.executor).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'medium' })
      expect(roles.reviewer).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('USO.80 accepts a palette color on a role and ignores an invalid one', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  executor: { agent: codex, model: m, color: rose }\n  reviewer: { agent: codex, model: m, color: hotpink }\n',
      )
      const roles = loadOrcheConfig(root).roles
      expect(roles.executor?.color).toBe('rose')
      expect(roles.reviewer).toEqual({ agent: 'codex', model: 'm' })
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('explicit null leaves a legacy role unassigned without warning', () => {
    const root = temp()
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'models:\n  qa: { provider: openrouter, model: legacy-qa }\nroles:\n  reviewer: null\n',
      )
      expect(loadOrcheConfig(root).roles.reviewer).toBeUndefined()
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('loads OpenCode as the orchestrator without throwing', () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  orchestrator: { agent: opencode, model: opencode/test }\n',
      )
      expect(loadOrcheConfig(root).roles.orchestrator).toEqual({
        agent: 'opencode',
        model: 'opencode/test',
      })
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('PUT/GET persists role assignments without changing models or unrelated YAML; null deletes and invalid is atomic', async () => {
    const root = temp()
    const original =
      'custom: keep\nmodels:\n  default: { provider: openrouter, model: old }\n  executor_heavy: { provider: openrouter, model: legacy }\nagent: codex\n'
    try {
      writeFileSync(join(root, 'orchestos.config.yaml'), original)
      process.chdir(root)
      expect(
        (
          await handleApiConfigSet(
            request({
              roleAssignments: {
                executor: { agent: 'codex', model: 'gpt-6-luna', effort: 'medium' },
              },
            }),
          )
        ).status,
      ).toBe(200)
      const read = (await (await handleApiConfigGet(root)).json()) as {
        roleAssignments: Record<string, unknown>
      }
      expect(read.roleAssignments.executor).toEqual({
        agent: 'codex',
        model: 'gpt-6-luna',
        effort: 'medium',
      })
      const yaml = readFileSync(join(root, 'orchestos.config.yaml'), 'utf8')
      expect(yaml).toContain('custom: keep')
      expect(yaml).toContain('default: { provider: openrouter, model: old }')
      expect(yaml).toContain('agent: codex')
      expect(
        (await handleApiConfigSet(request({ roleAssignments: { executor: null } }))).status,
      ).toBe(200)
      expect(loadOrcheConfig(root).roles.executor).toBeUndefined()
      const bytes = readFileSync(join(root, 'orchestos.config.yaml'))
      expect(
        (
          await handleApiConfigSet(
            request({ roleAssignments: { executor: { agent: 'bad', model: 'x' } } }),
          )
        ).status,
      ).toBe(400)
      expect(
        await handleApiConfigSet(
          request({
            roleAssignments: { orchestrator: { agent: 'opencode', model: 'opencode/test' } },
          }),
        ),
      ).toMatchObject({ status: 400 })
      expect(readFileSync(join(root, 'orchestos.config.yaml'))).toEqual(bytes)
    } finally {
      process.chdir(cwd)
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
  it('warns when reviewer and executor use the same agent and model', async () => {
    const root = temp()
    try {
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  executor: { agent: codex, model: m }\n  reviewer: { agent: codex, model: m }\n',
      )
      const data = (await (await handleApiConfigGet(root)).json()) as { roleWarnings: string[] }
      expect(data.roleWarnings).toContain('reviewer-same-as-executor')
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
  })
})
