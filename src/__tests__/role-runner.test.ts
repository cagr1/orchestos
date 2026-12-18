import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  loadOrcheConfig,
  NO_AGENT_CLI_MESSAGE,
  RoleUnassignedError,
  resolveRole,
} from '../config/load.ts'
import type { OrcheConfig } from '../config/schema.ts'
import { autoRoute } from '../router/auto-route.ts'
import { clientFromAssignment } from '../router/role-runner.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'
import { uninstrumentedReadAudit } from '../run/read-audit.ts'
import type { Task } from '../tasks/schema.ts'

const cfg = (roles: OrcheConfig['roles'] = {}): OrcheConfig => ({
  config_version: 1,
  roles,
  models: {},
})
const task: Task = {
  id: 'a',
  description: 'Implement x',
  status: 'pending',
  executor: 'openrouter',
  input: [],
  output: [],
  depends_on: [],
  retry_count: 0,
}

describe('role runner', () => {
  it('passes reviewer context to Claude and returns its response', async () => {
    const client = clientFromAssignment(
      'reviewer',
      { agent: 'claude', model: 'm' },
      {
        cwd: '/project',
        deps: {
          claude: async (cwd, system, message) => {
            expect([cwd, system, message]).toEqual([
              '/project',
              'review instructions',
              '## user\nreview output',
            ])
            return {
              text: 'ok',
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              model: 'm',
              usd: null,
              filesRead: null,
              readAudit: uninstrumentedReadAudit(),
              contextUsed: null,
              contextWindow: null,
            }
          },
        },
      },
    )
    const response = await client.provider.chat({
      model: 'm',
      system: 'review instructions',
      messages: [{ role: 'user', content: 'review output' }],
    })
    expect(response.text).toBe('ok')
  })

  it('forwards API chat input unchanged', async () => {
    let received: unknown
    const provider = {
      name: 'mock-api',
      chat: async (input: unknown) => {
        received = input
        return { text: 'ok', inputTokens: 1, outputTokens: 2, model: 'real-model' }
      },
    }
    const client = clientFromAssignment(
      'reviewer',
      { agent: 'api', model: 'm', provider: 'openrouter' },
      { cwd: '/tmp', deps: { getProvider: (() => provider) as never } },
    )
    const input = {
      model: 'requested',
      system: 'system',
      messages: [{ role: 'user' as const, content: 'hello' }],
      maxTokens: 8,
    }
    expect(await client.provider.chat(input)).toEqual({
      text: 'ok',
      inputTokens: 1,
      outputTokens: 2,
      model: 'real-model',
    })
    expect(received).toBe(input)
  })

  it.each(['claude', 'codex', 'opencode'] as const)(
    '%s runner formats messages and reports its actual model',
    async (agent) => {
      let args: unknown[] = []
      const runner = (async (...values: unknown[]) => {
        args = values
        return { text: 'done', inputTokens: 2, outputTokens: 3, model: 'actual-model', usd: 0.0123 }
      }) as never
      const deps =
        agent === 'claude'
          ? { claude: runner }
          : agent === 'codex'
            ? { codex: runner }
            : { opencode: runner }
      const client = clientFromAssignment(
        'auxiliary',
        { agent, model: 'requested', effort: 'high' },
        { cwd: '/project', timeoutMs: 123, deps },
      )
      const response = await client.provider.chat({
        model: 'ignored',
        system: 'sys',
        messages: [
          { role: 'user', content: 'one' },
          { role: 'assistant', content: 'two' },
        ],
      })
      expect(args.slice(0, 4)).toEqual([
        '/project',
        'sys',
        '## user\none\n\n## assistant\ntwo',
        123,
      ])
      expect(args[4]).toBe('requested')
      if (agent !== 'opencode') expect(args[5]).toBe('high')
      else expect(args).toHaveLength(5)
      expect(response.model).toBe('actual-model')
      expect(response.usd).toBe(0.0123)
    },
  )

  it('R.8.5.1 — pasa la raíz del proyecto aparte del cwd al runner de Codex y al proveedor API', async () => {
    let codexArgs: unknown[] = []
    let apiCtx: unknown
    const deps = {
      codex: (async (...values: unknown[]) => {
        codexArgs = values
        return { text: 'x', inputTokens: 0, outputTokens: 0, model: 'm' }
      }) as never,
      getProvider: (() => ({
        name: 'p',
        chat: async (_input: unknown, ctx: unknown) => {
          apiCtx = ctx
          return { text: 'x', inputTokens: 0, outputTokens: 0, model: 'm' }
        },
      })) as never,
    }
    const input = { model: 'm', system: 's', messages: [{ role: 'user' as const, content: 'q' }] }
    await clientFromAssignment(
      'reviewer',
      { agent: 'codex', model: 'm' },
      { cwd: '/project/wt', projectRoot: '/project', deps },
    ).provider.chat(input)
    expect(codexArgs[0]).toBe('/project/wt')
    expect(codexArgs[10]).toBe('/project')
    await clientFromAssignment(
      'reviewer',
      { agent: 'api', model: 'm', provider: 'codex' },
      { cwd: '/project/wt', projectRoot: '/project', deps },
    ).provider.chat(input)
    expect(apiCtx).toEqual({ projectRoot: '/project' })
  })

  it('throws the no-CLI error when nothing can resolve the role', () => {
    expect(() => resolveRole(cfg(), 'reviewer', undefined, { detect: () => [] })).toThrow(
      NO_AGENT_CLI_MESSAGE,
    )
    expect(() => resolveRole(cfg(), 'reviewer', undefined, { detect: () => [] })).toThrow(
      RoleUnassignedError,
    )
  })

  it('does not migrate an API legacy model into a CLI executor', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orchestos-role-migration-'))
    try {
      writeFileSync(
        join(dir, 'orchestos.config.yaml'),
        'agent: codex\nmodels:\n  executor_heavy: { provider: openrouter, model: old-model }\n',
      )
      expect(loadOrcheConfig(dir).roles.executor).toBeUndefined()
      writeFileSync(
        join(dir, 'orchestos.config.yaml'),
        'agent: api\nmodels:\n  executor_heavy: { provider: openrouter, model: old-model }\n',
      )
      expect(loadOrcheConfig(dir).roles.executor).toEqual({
        agent: 'api',
        model: 'old-model',
        provider: 'openrouter',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('routes explicit task model, executor assignment, or null', () => {
    expect(autoRoute({ ...task, executor_model: 'explicit' }, cfg())).toMatchObject({
      agent: 'api',
      model: 'explicit',
      source: 'task',
    })
    expect(
      autoRoute(task, cfg({ executor: { agent: 'codex', model: 'gpt-6-luna', effort: 'medium' } })),
    ).toMatchObject({ agent: 'codex', model: 'gpt-6-luna', effort: 'medium', source: 'executor' })
    expect(autoRoute(task, cfg())).toBeNull()
  })

  it('does not need a reviewer when no review runs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orchestos-no-reviewer-'))
    const oldFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      return new Response('{}')
    }) as unknown as typeof fetch
    try {
      const result = await runTask({
        projectRoot: dir,
        contextText: '',
        task: { ...task, output: ['out.txt'] },
        logger: new RunLogger(dir, 'no-reviewer'),
        sandboxMode: 'cwd',
        orcheConfig: cfg({
          executor: { agent: 'api', provider: 'openrouter', model: 'executor-model' },
        }),
      })
      expect(result.status).toBe('failed')
      expect(result.retryReason).not.toContain('Reviewer role is unassigned')
    } finally {
      globalThis.fetch = oldFetch
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
