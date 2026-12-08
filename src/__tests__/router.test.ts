import { describe, expect, it } from 'bun:test'
import type { OrcheConfig } from '../config/schema.ts'
import { autoRoute, describeTaskExecutor } from '../router/auto-route.ts'
import { classifyTask, type TaskClass } from '../router/classify.ts'
import type { Task } from '../tasks/schema.ts'

// ── classifyTask ──────────────────────────────────────────────────────────────
describe('classifyTask', () => {
  const cases: [string, TaskClass][] = [
    // plan
    ['Design the architecture for the auth module', 'plan'],
    ['Scaffold a new payment service', 'plan'],
    ['Diseña la estructura del proyecto', 'plan'],
    // fix
    ['Fix the login bug that crashes on empty email', 'fix'],
    ['Corrige el error en el parsing de fechas', 'fix'],
    ['The test fails — find the broken line', 'fix'],
    // doc
    ['Document the authentication flow', 'doc'],
    ['Write a README for the billing module', 'doc'],
    ['Explica cómo funciona el router', 'doc'],
    // review
    ['Review the pull request for security issues', 'review'],
    ['Audit the database queries', 'review'],
    ['Revisa el código del servicio de pagos', 'review'],
    // implement (default)
    ['Add a button to the header', 'implement'],
    ['Create a new endpoint for user registration', 'implement'],
    ['Agrega validación al formulario de contacto', 'implement'],
    // regression 2026-07-17 (Mes 22): "design" mid-sentence as an ordinary
    // UI noun must NOT trigger 'plan' — only a leading imperative does
    ['Build a data-dense crypto terminal with responsive design, no build tooling', 'implement'],
    ['Add a pricing plan selector to the billing page', 'implement'],
  ]

  for (const [prompt, expected] of cases) {
    it(`classifies "${prompt.slice(0, 40)}…" as ${expected}`, () => {
      expect(classifyTask(prompt)).toBe(expected)
    })
  }

  it('returns implement for empty string', () => {
    expect(classifyTask('')).toBe('implement')
  })

  it('is case-insensitive', () => {
    expect(classifyTask('FIX THE BUG')).toBe('fix')
    expect(classifyTask('PLAN THE ARCHITECTURE')).toBe('plan')
  })
})

// ── autoRoute ─────────────────────────────────────────────────────────────────
const baseConfig: OrcheConfig = {
  config_version: 1,
  roles: { executor: { agent: 'codex', model: 'gpt-6-luna', effort: 'medium' } },
  models: {},
}

function makeTask(description: string, overrides: Partial<Task> = {}): Task {
  return {
    id: 'test-task',
    description,
    status: 'pending',
    executor: 'openrouter',
    input: [],
    output: [],
    depends_on: [],
    retry_count: 0,
    ...overrides,
  }
}

describe('autoRoute', () => {
  const judgmentConfig = {
    ...baseConfig,
    roles: {
      ...baseConfig.roles,
      executor_judgment: { agent: 'claude', model: 'sonnet', effort: 'medium' },
    },
  }
  it('routes judgment to its configured role, including a matching CLI engine', () => {
    for (const engine of [undefined, 'external'])
      expect(
        autoRoute(makeTask('Debug', { executor_level: 'judgment', engine }), judgmentConfig),
      ).toEqual({
        agent: 'claude',
        provider: 'claude',
        model: 'sonnet',
        effort: 'medium',
        source: 'executor',
        level: 'judgment',
      })
  })
  it('falls back to mechanical without blocking an unconfigured judgment level', () => {
    expect(autoRoute(makeTask('Debug', { executor_level: 'judgment' }), baseConfig)).toMatchObject({
      agent: 'codex',
      model: 'gpt-6-luna',
      level: 'judgment',
      levelFallback: true,
    })
  })
  it('keeps mechanical as the default and respects task model overrides', () => {
    for (const executor_level of [undefined, 'mechanical'] as const)
      expect(autoRoute(makeTask('Edit', { executor_level }), judgmentConfig)).toMatchObject({
        model: 'gpt-6-luna',
        level: 'mechanical',
      })
    for (const engine of [undefined, 'external'])
      expect(
        autoRoute(
          makeTask('Debug', { executor_level: 'judgment', engine, executor_model: 'own' }),
          judgmentConfig,
        ),
      ).toMatchObject({
        model: 'own',
        source: 'task',
        level: 'judgment',
      })
  })
  it('a project rule that pins another CLI wins over the judgment level', () => {
    expect(
      autoRoute(makeTask('Debug', { executor_level: 'judgment', engine: 'codex' }), judgmentConfig),
    ).toEqual({
      agent: 'codex',
      provider: 'codex',
      model: 'gpt-6-luna',
      effort: 'medium',
      source: 'executor',
      level: 'mechanical',
    })
    expect(
      autoRoute(
        makeTask('Debug', { executor_level: 'judgment', engine: 'codex', executor_model: 'own' }),
        judgmentConfig,
      ),
    ).toEqual({
      agent: 'codex',
      provider: 'codex',
      model: 'own',
      effort: 'medium',
      source: 'task',
      level: 'mechanical',
    })
  })
  it('routes the executor role and carries effort', () => {
    expect(autoRoute(makeTask('Add a feature'), baseConfig)).toEqual({
      agent: 'codex',
      provider: 'codex',
      model: 'gpt-6-luna',
      effort: 'medium',
      source: 'executor',
      level: 'mechanical',
    })
  })
  it('task executor_model is an explicit API route', () => {
    expect(autoRoute(makeTask('Fix it', { executor_model: 'openai/gpt-4.1' }), baseConfig)).toEqual(
      {
        agent: 'api',
        provider: 'openrouter',
        model: 'openai/gpt-4.1',
        source: 'task',
        level: 'mechanical',
      },
    )
  })
  it('routes CLI engine to its declared agent and model', () => {
    expect(
      autoRoute(makeTask('Fix it', { engine: 'external', executor_model: 'haiku' }), baseConfig),
    ).toEqual({
      agent: 'claude',
      provider: 'claude',
      model: 'haiku',
      source: 'task',
      level: 'mechanical',
    })
  })
  it('does not borrow the Executor model for a different CLI', () => {
    expect(autoRoute(makeTask('Fix it', { engine: 'external' }), baseConfig)).toBeNull()
  })
  it('uses the Executor model and effort when engine matches its CLI', () => {
    expect(autoRoute(makeTask('Fix it', { engine: 'codex' }), baseConfig)).toMatchObject({
      agent: 'codex',
      provider: 'codex',
      model: 'gpt-6-luna',
      effort: 'medium',
      source: 'executor',
    })
  })
  it('returns null when executor is unassigned', () => {
    expect(autoRoute(makeTask('Fix it'), { ...baseConfig, roles: {} })).toBeNull()
  })
})

describe('describeTaskExecutor', () => {
  it('sin engine ni executor_model resuelve el rol Executor', () => {
    expect(describeTaskExecutor(makeTask('Add a feature'), baseConfig)).toEqual({
      agent: 'codex',
      model: 'gpt-6-luna',
    })
  })
  it('engine external con executor_model propio resuelve claude y ese modelo', () => {
    expect(
      describeTaskExecutor(
        makeTask('Fix it', { engine: 'external', executor_model: 'haiku' }),
        baseConfig,
      ),
    ).toEqual({ agent: 'claude', model: 'haiku' })
  })
  it('sin rol Executor y sin modelo propio devuelve null', () => {
    expect(describeTaskExecutor(makeTask('Fix it'), { ...baseConfig, roles: {} })).toBeNull()
  })
})
