import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as config from '../config/load.ts'
import { DEFAULT_CONFIG, type RoleAssignment } from '../config/schema.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import * as catalog from '../router/model-catalog.ts'
import { externalEngine } from '../run/executors/external.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'

const roots: string[] = []
const runs: string[] = []
const spies: Array<{ mockRestore(): void }> = []
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
  for (const id of runs.splice(0)) db.run('DELETE FROM runs WHERE id = ?', [id])
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('fails an incompatible engine before launching the executor', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-executor-capability-'))
  roots.push(root)
  const run = spyOn(externalEngine, 'run').mockImplementation(async () => {
    throw new Error('executor must not launch')
  })
  spies.push(run)
  const result = await runTask({
    projectRoot: root,
    contextText: '',
    sandboxMode: 'cwd',
    logger: new RunLogger(root, 'capability'),
    orcheConfig: { ...DEFAULT_CONFIG, roles: {} },
    task: {
      id: 'capability',
      description: 'Generate an image',
      executor: 'openrouter',
      engine: 'external',
      executor_model: '',
      needs: ['image_generation'],
      input: [],
      output: ['out.png'],
      depends_on: [],
      status: 'pending',
      retry_count: 0,
    },
  })
  runs.push(result.runId)
  expect(result.status).toBe('failed')
  expect(getRun(result.runId)?.result).toContain(
    'This task needs image generation and none of your installed CLIs can do it (Codex can).',
  )
  expect(run).not.toHaveBeenCalled()
})

test.each([
  [undefined, undefined, undefined, 'chat-agent', undefined, undefined, undefined],
  [
    { agent: 'claude', model: 'configured' },
    undefined,
    undefined,
    'config',
    undefined,
    undefined,
    undefined,
  ],
  [
    { agent: 'claude', model: 'configured' },
    'override',
    undefined,
    'override',
    undefined,
    undefined,
    undefined,
  ],
  [
    { agent: 'claude', model: 'configured' },
    'configured',
    undefined,
    'config',
    undefined,
    undefined,
    undefined,
  ],
  [
    { agent: 'claude', model: 'configured' },
    undefined,
    'task-model',
    'task',
    undefined,
    undefined,
    undefined,
  ],
  // El chat fija su agente en la tarea al crearla sin rol Executor (chatAgentTaskFields): sigue siendo respaldo.
  [undefined, undefined, 'chat-model', 'chat-agent', undefined, undefined, undefined],
  // Una regla de proyecto eligió otro modelo que el del chat: no es respaldo.
  [undefined, undefined, 'rule-model', 'task', 'chat-model', undefined, undefined],
  [
    { agent: 'claude', model: 'mechanical' },
    undefined,
    undefined,
    'config',
    undefined,
    'judgment',
    { agent: 'claude', model: 'sonnet' },
  ],
  [
    { agent: 'claude', model: 'mechanical' },
    undefined,
    undefined,
    'config',
    undefined,
    'judgment',
    undefined,
  ],
] as const)(
  'persists executor provenance (%s, %s, %s)',
  async (executor, modelOverride, taskModel, source, chatModel, level, judgment) => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-executor-receipt-'))
    roots.push(root)
    spies.push(
      spyOn(config, 'primeCliHealth').mockResolvedValue(undefined),
      spyOn(config, 'defaultCliAssignment').mockReturnValue({ agent: 'claude', model: '' }),
      spyOn(catalog, 'ensureCatalogLoaded').mockResolvedValue(undefined),
      spyOn(externalEngine, 'run').mockImplementation(async () => {
        throw new Error('receipt fixture failure')
      }),
    )
    const result = await runTask({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'cwd',
      logger: new RunLogger(root, 'receipt'),
      modelOverride,
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          ...(executor ? { executor: executor as RoleAssignment } : {}),
          ...(judgment ? { executor_judgment: judgment } : {}),
        },
      },
      task: {
        id: 'receipt',
        description: 'Executor receipt',
        executor: 'openrouter',
        executor_level: level,
        ...(taskModel ? { engine: 'external', executor_model: taskModel } : {}),
        ...(taskModel && !executor
          ? { chat_origin: { agent: 'claude', model: chatModel ?? taskModel } }
          : {}),
        input: [],
        output: ['out.txt'],
        depends_on: [],
        status: 'pending',
        retry_count: 0,
      },
    })
    expect(result.runId).toBeTruthy()
    runs.push(result.runId)
    const roles = JSON.parse(getRun(result.runId)!.roles_json!)
    expect(roles.executor).toEqual({
      agent: 'claude',
      model: modelOverride ?? taskModel ?? judgment?.model ?? executor?.model ?? '',
      source,
      level: level ?? 'mechanical',
      ...(level === 'judgment' && !judgment ? { levelFallback: true } : {}),
    })
    expect(roles.configured).toEqual(
      judgment ?? (executor ? { agent: executor.agent, model: executor.model } : undefined),
    )
    expect(externalEngine.run).toHaveBeenCalledTimes(1)
  },
)
