import { afterEach, describe, expect, it } from 'bun:test'
import { tmpdir } from 'node:os'
import type { GitProbe } from '../chat/context-delta.ts'
import { db } from '../db/sqlite.ts'
import { recordTaskMemory } from '../db/task-memory.ts'
import { createProgressContext } from '../run/middlewares/progress-context.ts'
import { buildPrompt } from '../run/prompt.ts'
import type { Task } from '../tasks/schema.ts'

const PROJECT_ID = 'progress-context-test-project'

afterEach(() => {
  db.run('DELETE FROM memory_entries WHERE project_id = ?', [PROJECT_ID])
})

function git(commits: string[], calls: unknown[][] = []): GitProbe {
  return {
    head: () => null,
    commitsSince: () => [],
    worktree: () => null,
    recentCommits: (cwd, paths, limit) => {
      calls.push([cwd, paths, limit])
      return paths.length > 0 ? commits : []
    },
  }
}

function task(over: Partial<Task> = {}): Task {
  return {
    id: 'page',
    description: 'Build the page',
    output: ['src/page.ts'],
    input: ['src/layout.ts'],
    depends_on: [],
    retry_count: 0,
    ...over,
  } as Task
}

async function run(t: Task, probe: GitProbe): Promise<string | undefined> {
  const ctx = {
    task: t,
    effectiveRoot: '/work',
    opts: { projectId: PROJECT_ID, projectRoot: '/work' },
  } as never as { progressBlock?: string }
  await createProgressContext({ git: probe })(ctx as never, async () => {})
  return ctx.progressBlock
}

function recordLayout(): void {
  recordTaskMemory({
    projectId: PROJECT_ID,
    taskId: 'layout',
    description: 'Create the layout',
    outcome: 'done',
    files: ['src/layout.ts'],
    qaVerdict: 'pass',
    qaReason: 'Looks right',
    provider: 'anthropic',
    model: 'sonnet',
    attempts: 1,
  })
}

describe('USO.99 progress block', () => {
  it('carries the memory of each dependency, without the model line', async () => {
    recordLayout()
    const block = await run(task({ depends_on: ['layout'] }), git([]))
    expect(block).toContain('## Progress')
    expect(block).toContain('Task layout — done')
    expect(block).toContain('Files: src/layout.ts')
    expect(block).toContain('QA: pass — Looks right')
    expect(block).not.toContain('anthropic')
  })

  it('lists recent commits on output and input files through the probe', async () => {
    const calls: unknown[][] = []
    const block = await run(task(), git(['abc1234 feat: layout'], calls))
    expect(block).toContain('abc1234 feat: layout')
    expect(calls).toEqual([['/work', ['src/page.ts', 'src/layout.ts'], 5]])
  })

  it('has no block without dependency memory or commits', async () => {
    expect(await run(task({ depends_on: ['missing'] }), git([]))).toBeUndefined()
    expect(await run(task({ output: [], input: [] }), git(['x y']))).toBeUndefined()
  })

  it('caps the block at 1500 characters', async () => {
    const commits = Array.from({ length: 5 }, (_, i) => `c${i} ${'x'.repeat(600)}`)
    const block = await run(task(), git(commits))
    expect(block?.length).toBeLessThanOrEqual(1500)
  })

  it('buildPrompt puts the block in the system prompt, and omits it when empty', () => {
    const withBlock = buildPrompt(task(), 'ctx', tmpdir(), '', '', undefined, '', '## Progress\nx')
    expect(withBlock.system).toContain('## Progress\nx')
    const without = buildPrompt(task(), 'ctx', tmpdir(), '')
    expect(without.system).not.toContain('## Progress')
  })
})
