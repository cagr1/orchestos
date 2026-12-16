import { describe, expect, it } from 'bun:test'
import { type Criterion, validateTask, validateTasksFile } from '../tasks/schema.ts'

const base = { id: 'a', description: 'd', output: ['x.ts'] }

describe('strict task schema validation', () => {
  it('validates optional executor levels', () => {
    for (const executor_level of ['mechanical', 'judgment'] as const)
      expect(validateTask({ ...base, executor_level }, 0).executor_level).toBe(executor_level)
    expect(validateTask(base, 0).executor_level).toBeUndefined()
    for (const executor_level of ['design', '', 3, null])
      expect(() => validateTask({ ...base, executor_level }, 0)).toThrow('executor_level')
  })
  it('rejects non-string output entries', () => {
    expect(() => validateTask({ ...base, output: [123] }, 0)).toThrow('output[0]')
  })

  it('rejects empty output entries', () => {
    expect(() => validateTask({ ...base, output: ['ok', ''] }, 0)).toThrow('output[1]')
  })

  it('rejects null input entries', () => {
    expect(() => validateTask({ ...base, input: [null] }, 0)).toThrow('input[0]')
  })

  it('rejects non-string dependencies', () => {
    expect(() => validateTask({ ...base, depends_on: [1] }, 0)).toThrow('depends_on[0]')
  })

  it('treats null input and dependencies as omitted', () => {
    const task = validateTask({ ...base, input: null, depends_on: null }, 0)
    expect(task.input).toEqual([])
    expect(task.depends_on).toEqual([])
  })

  it('defaults undeclared input and dependencies to empty arrays', () => {
    const task = validateTask(base, 0)
    expect(task.input).toEqual([])
    expect(task.depends_on).toEqual([])
  })

  it('rejects unknown status values', () => {
    expect(() => validateTask({ ...base, status: 'banana' }, 0)).toThrow('unknown status')
  })

  it('accepts a known status', () => {
    expect(validateTask({ ...base, status: 'done' }, 0).status).toBe('done')
  })

  it('defaults missing status to pending', () => {
    expect(validateTask(base, 0).status).toBe('pending')
  })

  it('rejects unknown QA verdicts', () => {
    expect(() => validateTask({ ...base, qa_verdict: 'maybe' }, 0)).toThrow('unknown qa_verdict')
  })

  it('accepts a known QA verdict', () => {
    expect(validateTask({ ...base, qa_verdict: 'pass' }, 0).qa_verdict).toBe('pass')
  })

  it('treats null QA verdict as undefined', () => {
    expect(validateTask({ ...base, qa_verdict: null }, 0).qa_verdict).toBeUndefined()
  })

  it('rejects NaN timeout values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', timeout_ms: NaN }] }, 0),
    ).toThrow('timeout_ms')
  })

  it('rejects infinite timeout values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', timeout_ms: Infinity }] }, 0),
    ).toThrow('timeout_ms')
  })

  it('rejects zero timeout values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', timeout_ms: 0 }] }, 0),
    ).toThrow('timeout_ms')
  })

  it('rejects negative timeout values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', timeout_ms: -5 }] }, 0),
    ).toThrow('timeout_ms')
  })

  it('rejects fractional timeout values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', timeout_ms: 1.5 }] }, 0),
    ).toThrow('timeout_ms')
  })

  it('rejects negative expected exit values', () => {
    expect(() =>
      validateTask({ ...base, checks: [{ cmd: 'bun test', expect_exit: -1 }] }, 0),
    ).toThrow('expect_exit')
  })

  it('accepts expected exit zero', () => {
    expect(
      validateTask({ ...base, checks: [{ cmd: 'bun test', expect_exit: 0 }] }, 0).checks?.[0]
        ?.expect_exit,
    ).toBe(0)
  })

  it('rejects a null tasks file root', () => {
    expect(() => validateTasksFile(null)).toThrow('root must be a mapping')
  })

  it('rejects an array tasks file root', () => {
    expect(() => validateTasksFile([])).toThrow('root must be a mapping')
  })

  it('rejects a string tasks file root', () => {
    expect(() => validateTasksFile('x')).toThrow('root must be a mapping')
  })
})

describe('VER.3.1 — criterios tipados', () => {
  const ok = (c: unknown) =>
    validateTask({ ...base, acceptance_criteria: [c] }, 0).acceptance_criteria
  const bad = (c: unknown, message: string) =>
    expect(() => validateTask({ ...base, acceptance_criteria: [c] }, 0)).toThrow(message)

  it('acepta el string legado y cada kind válido', () => {
    expect(ok('funciona')).toEqual(['funciona'])
    for (const criterion of [
      { kind: 'file', text: 't', path: 'a/b.txt', contains: 'x' },
      { kind: 'command', text: 't', cmd: 'bun test', expect_exit: 0 },
      { kind: 'http', text: 't', path: '/about', status: 200, contains: 'x' },
      { kind: 'dom', text: 't', selector: '#a', path: '/x', contains: 'y', width: 390 },
      { kind: 'dom', text: 't', selector: '#a', width: 1280 },
      { kind: 'visual', text: 't' },
      { kind: 'judgment', text: 't' },
    ])
      expect(ok(criterion)).toEqual([criterion] as Criterion[])
  })

  it('rechaza kind desconocido, text vacío, campos que faltan o sobran', () => {
    bad({ kind: 'magic', text: 't' }, "unknown kind 'magic'")
    bad({ text: 't' }, 'unknown kind')
    bad({ kind: 'visual', text: '  ' }, '"text" must be a non-empty string')
    bad({ kind: 'file', text: 't' }, '"path" is required')
    bad({ kind: 'command', text: 't' }, '"cmd" is required')
    bad({ kind: 'dom', text: 't' }, '"selector" is required')
    bad({ kind: 'visual', text: 't', path: 'a' }, '"path" is not valid for kind')
    bad({ kind: 'command', text: 't', cmd: 'x', expect_exit: 'no' }, 'expect_exit')
    bad('  ', 'non-empty string')
    bad(3, 'acceptance_criteria[0]')
  })

  it('rechaza rutas absolutas o con .. y anchos distintos de 390 o 1280', () => {
    bad({ kind: 'file', text: 't', path: '../x' }, 'must not contain ".."')
    bad({ kind: 'file', text: 't', path: 'a/../../x' }, 'must not contain ".."')
    bad({ kind: 'http', text: 't', path: '/etc/../passwd' }, 'must not contain ".."')
    bad({ kind: 'file', text: 't', path: '/etc/passwd' }, 'relative')
    bad({ kind: 'dom', text: 't', selector: '#a', width: 800 }, '"width" must be 390 or 1280')
  })
})
