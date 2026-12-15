import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '../db/sqlite.ts'
import { listSpecs, loadSpec, type Spec, saveSpec } from '../spec/store.ts'
import { validateSpec } from '../spec/validate.ts'
import type { TaskExecutor } from '../tasks/schema.ts'

// docs/done/ideas-2026-07.md #20 (2026-07-05): los 4 `runTask()` de este archivo (spec-gate
// tests) persisten en ~/.orchestos/db.sqlite, la misma DB del dashboard real.
afterAll(() => {
  db.run(
    "DELETE FROM runs WHERE task_id IN ('no-spec-task', 'draft-task', 'approved-gate-task', 'no-gate-task')",
  )
})

// ── helpers ──────────────────────────────────────────────────────────────────

function tmpDir(): string {
  const dir = join(
    import.meta.dir,
    '..',
    '..',
    `.tmp-spec-test-${Math.random().toString(36).slice(2)}`,
  )
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeSpec(overrides?: Partial<Spec['frontmatter']>, body?: string): Spec {
  return {
    frontmatter: {
      id: 'test-task',
      status: 'draft',
      createdAt: new Date().toISOString(),
      clarify: 'none',
      ...overrides,
    },
    body:
      body ??
      `## Contexto\nFoo\n\n## Descripción\nBar\n\n## Criterios de aceptación\n- [ ] Unit tests pass\n- [ ] Types check\n\n## Notas\nNone\n`,
  }
}

// ── store tests ───────────────────────────────────────────────────────────────

describe('loadSpec', () => {
  it('returns null if file does not exist', () => {
    const dir = tmpDir()
    try {
      expect(loadSpec(dir, 'nonexistent')).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('saveSpec + loadSpec', () => {
  it('round-trips frontmatter and body', () => {
    const dir = tmpDir()
    try {
      const original = makeSpec({ id: 'round-trip-task', status: 'draft', clarify: 'none' })
      saveSpec(dir, original)

      const loaded = loadSpec(dir, 'round-trip-task')
      expect(loaded).not.toBeNull()
      expect(loaded!.frontmatter.id).toBe('round-trip-task')
      expect(loaded!.frontmatter.status).toBe('draft')
      expect(loaded!.frontmatter.clarify).toBe('none')
      expect(loaded!.body).toContain('Criterios de aceptación')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves approvedAt when present', () => {
    const dir = tmpDir()
    try {
      const ts = '2026-01-01T00:00:00.000Z'
      const s = makeSpec({ id: 'approved-task', status: 'approved', approvedAt: ts })
      saveSpec(dir, s)
      const loaded = loadSpec(dir, 'approved-task')
      expect(loaded!.frontmatter.approvedAt).toBe(ts)
      expect(loaded!.frontmatter.status).toBe('approved')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // AA (IDEAS #6) — design.md condicional. Ausente = spec simple, cero cambio de
  // comportamiento: la propia serialización no debe escribir la clave `design` en
  // absoluto cuando no está presente (mismo criterio que `capabilities`).
  it('does not write a design key when the field is absent (spec simple, cero regresión)', () => {
    const dir = tmpDir()
    try {
      saveSpec(dir, makeSpec({ id: 'no-design-task' }))
      const loaded = loadSpec(dir, 'no-design-task')
      expect(loaded!.frontmatter.design).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves design and designApprovedAt when present', () => {
    const dir = tmpDir()
    try {
      const ts = '2026-01-01T00:00:00.000Z'
      const s = makeSpec({ id: 'design-task', design: 'approved', designApprovedAt: ts })
      saveSpec(dir, s)
      const loaded = loadSpec(dir, 'design-task')
      expect(loaded!.frontmatter.design).toBe('approved')
      expect(loaded!.frontmatter.designApprovedAt).toBe(ts)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('round-trips design: pending distinctly from design: approved', () => {
    const dir = tmpDir()
    try {
      saveSpec(dir, makeSpec({ id: 'design-pending-task', design: 'pending' }))
      const loaded = loadSpec(dir, 'design-pending-task')
      expect(loaded!.frontmatter.design).toBe('pending')
      expect(loaded!.frontmatter.designApprovedAt).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('listSpecs', () => {
  it('returns empty array when no specs dir exists', () => {
    const dir = tmpDir()
    try {
      expect(listSpecs(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns all saved specs', () => {
    const dir = tmpDir()
    try {
      saveSpec(dir, makeSpec({ id: 'spec-a' }))
      saveSpec(dir, makeSpec({ id: 'spec-b' }))
      saveSpec(dir, makeSpec({ id: 'spec-c' }))
      const specs = listSpecs(dir)
      const ids = specs.map((s) => s.frontmatter.id).sort()
      expect(ids).toEqual(['spec-a', 'spec-b', 'spec-c'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ── validate tests ────────────────────────────────────────────────────────────

describe('validateSpec', () => {
  it('fails if acceptance criteria section is missing', () => {
    const s = makeSpec({}, '## Contexto\nFoo\n\n## Descripción\nBar\n\n## Notas\nNone\n')
    const result = validateSpec(s)
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBeGreaterThan(0)
  })

  it('fails if acceptance criteria section is empty', () => {
    const s = makeSpec({}, '## Contexto\nFoo\n\n## Criterios de aceptación\n\n## Notas\nNone\n')
    const result = validateSpec(s)
    expect(result.valid).toBe(false)
    expect(
      result.errors.some(
        (e) => e.toLowerCase().includes('empty') || e.toLowerCase().includes('vac'),
      ),
    ).toBe(true)
  })

  it('fails if criteria only contain the placeholder <criterio 1>', () => {
    const s = makeSpec(
      {},
      '## Contexto\nFoo\n\n## Criterios de aceptación\n- [ ] <criterio 1>\n- [ ] <criterio 2>\n\n## Notas\nNone\n',
    )
    const result = validateSpec(s)
    expect(result.valid).toBe(false)
    expect(result.errors.some((e) => e.toLowerCase().includes('placeholder'))).toBe(true)
  })

  it('passes if acceptance criteria has real criteria', () => {
    const s = makeSpec()
    const result = validateSpec(s)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('passes with accented section header (aceptación)', () => {
    const s = makeSpec(
      {},
      '## Contexto\nFoo\n\n## Criterios de aceptación\n- [ ] All unit tests pass\n\n## Notas\nNone\n',
    )
    const result = validateSpec(s)
    expect(result.valid).toBe(true)
  })
})

// ── spec approve gate (clarify: pending) ──────────────────────────────────────

describe('spec approve gate', () => {
  it('approve is blocked when clarify is pending', () => {
    // We test this via validateSpec + clarify check logic as used in cli.ts
    // The CLI blocks before validateSpec when clarify === 'pending'.
    // Here we verify that a spec with clarify: pending would be caught.
    const s = makeSpec({ clarify: 'pending' })
    // The gate in cli.ts checks: if (s.frontmatter.clarify === 'pending') -> error
    expect(s.frontmatter.clarify).toBe('pending')
    // Simulate the check
    const blocked = s.frontmatter.clarify === 'pending'
    expect(blocked).toBe(true)
  })

  it('approve proceeds when clarify is resolved and spec is valid', () => {
    const dir = tmpDir()
    try {
      const s = makeSpec({ id: 'approvable', clarify: 'resolved' })
      saveSpec(dir, s)
      const loaded = loadSpec(dir, 'approvable')!
      expect(loaded.frontmatter.clarify).toBe('resolved')
      const validation = validateSpec(loaded)
      expect(validation.valid).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // AA (IDEAS #6) — mismo gate simulado que clarify arriba. Cobertura real de
  // integración (POST /api/specs/*/approve vía route()) en
  // src/dashboard/__tests__/specs-design-gate.test.ts.
  it('approve is blocked when design is pending', () => {
    const s = makeSpec({ design: 'pending' })
    const blocked = s.frontmatter.design === 'pending'
    expect(blocked).toBe(true)
  })

  it('approve is not blocked when design is undefined (spec simple) or approved', () => {
    const simple = makeSpec()
    const approved = makeSpec({ design: 'approved' })
    expect(simple.frontmatter.design === 'pending').toBe(false)
    expect(approved.frontmatter.design === 'pending').toBe(false)
  })
})

// ── harness gate ──────────────────────────────────────────────────────────────

describe('harness spec gate', () => {
  it('returns a failed result (never throws) when requireSpec=true and no spec exists', async () => {
    const dir = tmpDir()
    try {
      // Import lazily to avoid side effects at module load time
      const { runTask } = await import('../run/harness.ts')
      const { RunLogger } = await import('../run/logger.ts')

      const fakeTask = {
        id: 'no-spec-task',
        description: 'Do something',
        status: 'pending' as const,
        executor: 'openrouter' as TaskExecutor,
        input: [],
        output: ['src/foo.ts'],
        depends_on: [],
        retry_count: 0,
      }

      const log = new RunLogger(dir, 'no-spec-task')

      const result = await runTask({
        projectRoot: dir,
        contextText: '',
        task: fakeTask,
        logger: log,
        orcheConfig: {
          config_version: 1,
          roles: {
            executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
          requireSpec: true,
          models: {
            planner: { provider: 'openrouter', model: 'x' },
            executor_heavy: { provider: 'openrouter', model: 'x' },
            executor_light: { provider: 'openrouter', model: 'x' },
            default: { provider: 'openrouter', model: 'x' },
          },
        },
      })
      // El catch-all de harness.ts (S9.4) nunca deja propagar una excepción —
      // un throw del spec gate debe mapear a status:'failed', igual que cualquier
      // otro error inesperado (ver harness.ts: bug real encontrado dogfooding
      // donde un throw fuera del try dejaba la tarea atascada en 'running' para
      // siempre sin pasar por este catch-all).
      expect(result.status).toBe('failed')
      expect(result.retryReason).toContain(
        `Task 'no-spec-task' requires an approved spec. Run: orchestos spec approve no-spec-task`,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns a failed result (never throws) when requireSpec=true and spec is draft (not approved)', async () => {
    const dir = tmpDir()
    try {
      const { runTask } = await import('../run/harness.ts')
      const { RunLogger } = await import('../run/logger.ts')

      // Save a draft spec
      const draftSpec = makeSpec({ id: 'draft-task', status: 'draft' })
      saveSpec(dir, draftSpec)

      const fakeTask = {
        id: 'draft-task',
        description: 'Do something',
        status: 'pending' as const,
        executor: 'openrouter' as TaskExecutor,
        input: [],
        output: ['src/foo.ts'],
        depends_on: [],
        retry_count: 0,
      }

      const log = new RunLogger(dir, 'draft-task')

      const result = await runTask({
        projectRoot: dir,
        contextText: '',
        task: fakeTask,
        logger: log,
        orcheConfig: {
          config_version: 1,
          roles: {
            executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
          requireSpec: true,
          models: {
            planner: { provider: 'openrouter', model: 'x' },
            executor_heavy: { provider: 'openrouter', model: 'x' },
            executor_light: { provider: 'openrouter', model: 'x' },
            default: { provider: 'openrouter', model: 'x' },
          },
        },
      })
      expect(result.status).toBe('failed')
      expect(result.retryReason).toContain(
        `Task 'draft-task' requires an approved spec. Run: orchestos spec approve draft-task`,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not throw when requireSpec=true and spec is approved', async () => {
    const dir = tmpDir()
    try {
      const { runTask } = await import('../run/harness.ts')
      const { RunLogger } = await import('../run/logger.ts')

      // Save an approved spec
      const approvedSpec = makeSpec({
        id: 'approved-gate-task',
        status: 'approved',
        approvedAt: new Date().toISOString(),
      })
      saveSpec(dir, approvedSpec)

      const fakeTask = {
        id: 'approved-gate-task',
        description: 'Do something',
        status: 'pending' as const,
        executor: 'openrouter' as TaskExecutor,
        input: [],
        output: ['src/foo.ts'],
        depends_on: [],
        retry_count: 0,
      }

      const log = new RunLogger(dir, 'approved-gate-task')

      // dryRun=true avoids LLM calls; spec gate must pass (spec is approved)
      const result = await runTask({
        projectRoot: dir,
        contextText: '',
        task: fakeTask,
        logger: log,
        dryRun: true,
        orcheConfig: {
          config_version: 1,
          roles: {
            executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
          requireSpec: true,
          models: {
            planner: { provider: 'openrouter', model: 'x' },
            executor_heavy: { provider: 'openrouter', model: 'x' },
            executor_light: { provider: 'openrouter', model: 'x' },
            default: { provider: 'openrouter', model: 'x' },
          },
        },
      })

      // dry-run always returns 'done' without calling LLM
      expect(result.status).toBe('done')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not gate when requireSpec is false or absent', async () => {
    const dir = tmpDir()
    try {
      const { runTask } = await import('../run/harness.ts')
      const { RunLogger } = await import('../run/logger.ts')

      // No spec file created — gate should not trigger
      const fakeTask = {
        id: 'no-gate-task',
        description: 'Do something',
        status: 'pending' as const,
        executor: 'openrouter' as TaskExecutor,
        input: [],
        output: ['src/foo.ts'],
        depends_on: [],
        retry_count: 0,
      }

      const log = new RunLogger(dir, 'no-gate-task')

      const result = await runTask({
        projectRoot: dir,
        contextText: '',
        task: fakeTask,
        logger: log,
        dryRun: true,
        orcheConfig: {
          config_version: 1,
          roles: {
            executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
          requireSpec: false,
          models: {
            planner: { provider: 'openrouter', model: 'x' },
            executor_heavy: { provider: 'openrouter', model: 'x' },
            executor_light: { provider: 'openrouter', model: 'x' },
            default: { provider: 'openrouter', model: 'x' },
          },
        },
      })

      expect(result.status).toBe('done')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

it('AUD.20 rejects escaping spec ids before creating directories or modifying files', () => {
  const root = tmpDir()
  try {
    writeFileSync(join(root, 'README.md'), 'keep')
    expect(() => saveSpec(root, makeSpec({ id: '../../README' }))).toThrow(
      'Invalid spec id: ../../README',
    )
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('keep')
    expect(readdirSync(root)).toEqual(['README.md'])
    expect(existsSync(join(root, '.orchestos'))).toBe(false)
    expect(() => loadSpec(root, '../x')).toThrow('Invalid spec id: ../x')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('AUD.20 redrafting clears stale approvals and absent capabilities', async () => {
  const { redraftFrontmatter } = await import('../spec/store.ts')
  const original = makeSpec({
    status: 'approved',
    approvedAt: 'old',
    design: 'approved',
    designApprovedAt: 'old',
    capabilities: { added: ['old'], modified: [], removed: [] },
  })
  const fresh = redraftFrontmatter(original.frontmatter)
  expect(fresh.status).toBe('draft')
  expect(fresh.design).toBe('pending')
  expect(fresh.approvedAt).toBeUndefined()
  expect(fresh.designApprovedAt).toBeUndefined()
  expect(fresh.capabilities).toBeUndefined()
  expect(original.frontmatter.status).toBe('approved')
  const caps = { added: ['new'], modified: [], removed: [] }
  expect(redraftFrontmatter(original.frontmatter, caps).capabilities).toEqual(caps)
})
