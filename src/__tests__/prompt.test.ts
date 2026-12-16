import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPrompt } from '../run/prompt.ts'
import type { Task } from '../tasks/schema.ts'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    description: 'do the thing',
    executor: 'openrouter',
    input: [],
    output: ['out.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...overrides,
  }
}

it('VER.1.2 keeps verify_web out of the shared prompt: OpenCode and the API engine do not get the tool', () => {
  const root = mkdtempSync(join(tmpdir(), 'ver12-prompt-'))
  try {
    writeFileSync(join(root, 'index.html'), '<h1>Web</h1>')
    expect(buildPrompt(makeTask(), '', root).userContent).not.toContain('verify_web')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('buildPrompt — F1.1 retry feedback', () => {
  it('without previousFailure returns the current prompt unchanged', () => {
    const task = makeTask()
    const a = buildPrompt(task, '# context', '/tmp')
    const b = buildPrompt(task, '# context', '/tmp')
    expect(a).toEqual(b)
    expect(a.userContent).not.toContain('PREVIOUS ATTEMPT FAILED')
    expect(a.system).not.toContain('PREVIOUS ATTEMPT FAILED')
  })

  it('appends the PREVIOUS ATTEMPT FAILED block to userContent (not system) when given a reason', () => {
    const task = makeTask()
    const { system, userContent } = buildPrompt(
      task,
      '# context',
      '/tmp',
      undefined,
      undefined,
      'spec_violation: missing output foo.txt',
    )

    expect(userContent).toContain('## PREVIOUS ATTEMPT FAILED')
    expect(userContent).toContain('The last attempt at this task failed for this reason:')
    expect(userContent).toContain('spec_violation: missing output foo.txt')
    expect(userContent).toContain('Fix the cause described above. Do not repeat the same mistake.')
    expect(userContent.endsWith('Do not repeat the same mistake.')).toBe(true)
    expect(system).not.toContain('PREVIOUS ATTEMPT FAILED')
  })

  it('truncates a previousFailure longer than 2000 chars to exactly 2000 in the block', () => {
    const long = 'X'.repeat(5000)
    const { userContent } = buildPrompt(makeTask(), '# context', '/tmp', undefined, undefined, long)

    const marker = 'failed for this reason:\n'
    const idx = userContent.indexOf(marker)
    expect(idx).toBeGreaterThan(-1)
    const tail = userContent.slice(idx + marker.length)
    const reasonInBlock = tail.slice(0, tail.indexOf('\nFix the cause described above.'))
    expect(reasonInBlock.length).toBe(2000)
    expect(reasonInBlock).toBe(`${'X'.repeat(300)}\n…\n${'X'.repeat(1697)}`)
  })

  it('keeps the first line and final error of a multiline reason', () => {
    const reason = `check failed: test exit 1\n${'noise\n'.repeat(1000)}TRUST1-MARKER`
    const { userContent } = buildPrompt(makeTask(), '', '/tmp', undefined, undefined, reason)
    const block = userContent.split('failed for this reason:\n')[1]!.split('\nFix the cause')[0]!
    expect(block).toHaveLength(2000)
    expect(block).toStartWith('check failed: test exit 1\n…\n')
    expect(block).toEndWith('TRUST1-MARKER')
  })

  it('preserves a previousFailure shorter than 2000 chars verbatim', () => {
    const reason = 'short reason'
    const { userContent } = buildPrompt(
      makeTask(),
      '# context',
      '/tmp',
      undefined,
      undefined,
      reason,
    )
    expect(userContent).toContain(
      `failed for this reason:\n${reason}\nFix the cause described above.`,
    )
  })

  it('appends the block at the end of userContent (after task description and inputs)', () => {
    const { userContent } = buildPrompt(
      makeTask({ description: 'MY-TASK-DESC' }),
      '# context',
      '/tmp',
      undefined,
      undefined,
      'last fail',
    )
    const descIdx = userContent.indexOf('MY-TASK-DESC')
    const blockIdx = userContent.indexOf('## PREVIOUS ATTEMPT FAILED')
    expect(descIdx).toBeGreaterThan(-1)
    expect(blockIdx).toBeGreaterThan(descIdx)
  })
})

describe('buildPrompt — USO.35 acceptance criteria', () => {
  const block =
    '\n## ACCEPTANCE CRITERIA\nThe result is reviewed against each of these criteria; satisfy every one:\n1. A\n2. B\n'

  it('leaves userContent unchanged without criteria', () => {
    for (const acceptance_criteria of [undefined, [], ['  ']]) {
      const { userContent } = buildPrompt(makeTask({ acceptance_criteria }), '# context', '/tmp')
      expect(userContent).toBe('Task: do the thing\n')
    }
  })

  it('adds the numbered block to userContent only', () => {
    const { system, userContent } = buildPrompt(
      makeTask({ acceptance_criteria: ['A', 'B'] }),
      '# context',
      '/tmp',
    )
    expect(userContent).toBe(`Task: do the thing\n${block}`)
    expect(system).not.toContain('ACCEPTANCE CRITERIA')
  })

  it('collapses multi-line criteria to one line', () => {
    const { userContent } = buildPrompt(
      makeTask({ acceptance_criteria: ['A\n  x', ' B '] }),
      '# context',
      '/tmp',
    )
    expect(userContent).toContain('1. A x\n2. B\n')
  })

  it('VER.3.1: lista el texto y, entre paréntesis, la prueba de los ejecutables', () => {
    const { userContent } = buildPrompt(
      makeTask({
        acceptance_criteria: [
          'legado',
          { kind: 'command', text: 'pasan los tests', cmd: 'npm test' },
          { kind: 'dom', text: 'hay contacto', selector: '#contacto' },
          { kind: 'file', text: 'hay guía', path: 'docs/guia.md', contains: 'Hola' },
          { kind: 'visual', text: 'se ve bien' },
        ],
      }),
      '# context',
      '/tmp',
    )
    expect(userContent).toContain(
      '1. legado\n2. pasan los tests (checked: npm test exits 0)\n' +
        '3. hay contacto (checked on the served page: #contacto visible)\n' +
        '4. hay guía (checked: docs/guia.md exists and contains "Hola")\n5. se ve bien\n',
    )
  })

  it('places the block after Task, before inputs and before the previous failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'uso35-'))
    try {
      writeFileSync(join(dir, 'in.txt'), 'hello')
      const { userContent } = buildPrompt(
        makeTask({ acceptance_criteria: ['A', 'B'], input: ['in.txt'] }),
        '# context',
        dir,
        undefined,
        undefined,
        'boom',
      )
      const at = userContent.indexOf('## ACCEPTANCE CRITERIA')
      expect(at).toBeGreaterThan(userContent.indexOf('Task:'))
      expect(at).toBeLessThan(userContent.indexOf('### in.txt'))
      expect(at).toBeLessThan(userContent.indexOf('## PREVIOUS ATTEMPT FAILED'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
