import { describe, expect, it } from 'bun:test'
import { RoleUnassignedError, resolveRole } from '../config/load.ts'
import type { OrcheConfig } from '../config/schema.ts'
import { runQA } from '../run/qa.ts'

describe('reviewer role assignment', () => {
  it('without a reviewer role and without any CLI it stays unassigned', () => {
    const cfg: OrcheConfig = { config_version: 1, roles: {}, models: {} }
    expect(() => resolveRole(cfg, 'reviewer', undefined, { detect: () => [] })).toThrow(
      RoleUnassignedError,
    )
  })
  it('without a reviewer role it uses the fallback, then the first installed CLI', () => {
    const cfg: OrcheConfig = { config_version: 1, roles: {}, models: {} }
    expect(resolveRole(cfg, 'reviewer', { agent: 'codex', model: 'm' }).agent).toBe('codex')
    expect(
      resolveRole(cfg, 'reviewer', undefined, {
        detect: () => [{ id: 'opencode', installed: true }],
        health: () => new Map([['opencode', { functional: true }]]),
      }),
    ).toEqual({ agent: 'opencode', model: '' })
  })
  it('uses the configured reviewer model', () => {
    const cfg: OrcheConfig = {
      config_version: 1,
      roles: { reviewer: { agent: 'api', provider: 'openrouter', model: 'review-model' } },
      models: {},
    }
    expect(resolveRole(cfg, 'reviewer').model).toBe('review-model')
  })
})

describe('runQA — K.1 criterion evidence', () => {
  it('forces a criterion without evidence to fail', async () => {
    const result = await runQA({
      description: 'Add a greeting',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      acceptance_criteria: ['The module exports greeting'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'Looks good',
            criteria: [{ text: 'The module exports greeting', pass: true }],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    expect(result.verdict).toBe('fail')
    expect(result.criteria).toEqual([
      { text: 'The module exports greeting', pass: false, kind: 'judgment', source: 'judge' },
    ])
  })

  it('preserves literal evidence for a passing criterion', async () => {
    const result = await runQA({
      description: 'Add a greeting',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      acceptance_criteria: ['The module exports greeting'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'Evidence found',
            criteria: [
              {
                text: 'The module exports greeting',
                pass: true,
                evidence: { file: 'src/greeting.ts', excerpt: 'export const greeting = "hello"' },
              },
            ],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.evidence).toEqual({
      file: 'src/greeting.ts',
      excerpt: 'export const greeting = "hello"',
    })
  })

  it('K.4a — forces a criterion to fail when the cited excerpt is fabricated (not a literal substring)', async () => {
    const result = await runQA({
      description: 'Add a greeting',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      acceptance_criteria: ['The module exports greeting'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'Evidence found',
            criteria: [
              {
                text: 'The module exports greeting',
                pass: true,
                evidence: {
                  file: 'src/greeting.ts',
                  excerpt: 'export function greeting() { return "hello" }',
                },
              },
            ],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    expect(result.verdict).toBe('fail')
    expect(result.criteria?.[0]?.pass).toBe(false)
  })

  it('K.4a limitation — accepts literal evidence from the wrong context', async () => {
    const written = [
      {
        path: 'src/math.ts',
        content: '// TODO: implement sum(a, b)\nexport const label = "unrelated module"',
      },
    ]
    const result = await runQA({
      description: 'Implement a function sum that adds two numbers',
      output: ['src/math.ts'],
      written,
      model: 'test-model',
      acceptance_criteria: ['The module exports a function sum that adds two numbers'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'The excerpt mentions sum',
            criteria: [
              {
                text: 'The module exports a function sum that adds two numbers',
                pass: true,
                evidence: { file: 'src/math.ts', excerpt: '// TODO: implement sum(a, b)' },
              },
            ],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    // Hallazgo: evidencia literal, pero solo comentario; K.4a deja pasar.
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.pass).toBe(true)
  })

  it('K.4a limitation — accepts literal evidence for unreachable code', async () => {
    const written = [
      {
        path: 'src/math.ts',
        content: 'if (false) {\n  export function sum(a, b) { return a + b }\n}\n',
      },
    ]
    const result = await runQA({
      description: 'Implement a function sum that adds two numbers',
      output: ['src/math.ts'],
      written,
      model: 'test-model',
      acceptance_criteria: ['The module provides a callable sum function that adds two numbers'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'The sum implementation is present',
            criteria: [
              {
                text: 'The module provides a callable sum function that adds two numbers',
                pass: true,
                evidence: {
                  file: 'src/math.ts',
                  excerpt: 'export function sum(a, b) { return a + b }',
                },
              },
            ],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    // Hallazgo: la cita es código real, pero está en un branch muerto; K.4a deja pasar.
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.pass).toBe(true)
  })

  it('K.4a limitation — accepts literal evidence that contradicts the criterion', async () => {
    const written = [
      {
        path: 'src/validate.ts',
        content:
          'export function validate(input) {\n  if (isInvalid(input)) return null\n  return input\n}\n',
      },
    ]
    const result = await runQA({
      description: 'Reject invalid input by throwing an error',
      output: ['src/validate.ts'],
      written,
      model: 'test-model',
      acceptance_criteria: ['The function throws an error when the input is invalid'],
      checksResults: [],
      provider: {
        name: 'test',
        chat: async () => ({
          text: JSON.stringify({
            verdict: 'pass',
            reason: 'The invalid-input branch is handled',
            criteria: [
              {
                text: 'The function throws an error when the input is invalid',
                pass: true,
                evidence: { file: 'src/validate.ts', excerpt: 'if (isInvalid(input)) return null' },
              },
            ],
          }),
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
        }),
      },
    })

    // Hallazgo: la cita hace lo contrario de lo pedido, pero es literal; K.4a deja pasar.
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.pass).toBe(true)
  })
})

describe('runQA — K.2 checks context', () => {
  it('includes command and exit code for executed checks', async () => {
    let userContent = ''
    await runQA({
      description: 'Run checks',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      checksResults: [
        {
          cmd: 'bunx tsc --noEmit',
          exitCode: 0,
          stdout: '',
          stderr: '',
          elapsedMs: 12,
          timedOut: false,
        },
      ],
      provider: {
        name: 'test',
        chat: async (opts) => {
          userContent = opts.messages[0]?.content ?? ''
          return {
            text: '{"verdict":"pass","reason":"ok"}',
            inputTokens: 1,
            outputTokens: 1,
            model: 'test-model',
          }
        },
      },
    })

    expect(userContent).toContain('## Checks executed')
    expect(userContent).toContain('bunx tsc --noEmit')
    expect(userContent).toContain('exitCode: 0')
  })

  it('explicitly reports when no mechanical checks ran', async () => {
    let userContent = ''
    await runQA({
      description: 'Review output',
      output: ['notes.md'],
      written: [{ path: 'notes.md', content: 'A useful note.' }],
      model: 'test-model',
      checksResults: [],
      provider: {
        name: 'test',
        chat: async (opts) => {
          userContent = opts.messages[0]?.content ?? ''
          return {
            text: '{"verdict":"pass","reason":"ok"}',
            inputTokens: 1,
            outputTokens: 1,
            model: 'test-model',
          }
        },
      },
    })

    expect(userContent).toContain('## Checks executed')
    expect(userContent).toContain('NINGUNA verificación mecánica corrió.')
  })
})

describe('USO.61 — declared outputs guide QA', () => {
  it('includes unchanged declarations and instructs QA to judge by criteria', async () => {
    let prompt = ''
    const result = await runQA({
      description: 'Update one file',
      output: ['out.txt', 'existing.txt', 'absent.txt'],
      untouchedDeclared: ['existing.txt', 'absent.txt'],
      written: [{ path: 'out.txt', content: 'completed' }],
      model: 'test-model',
      checksResults: [],
      provider: {
        name: 'test',
        chat: async (request) => {
          prompt = String(request.messages[0]?.content)
          return {
            text: JSON.stringify({ verdict: 'pass', reason: 'completed' }),
            inputTokens: 1,
            outputTokens: 1,
            model: 'test-model',
          }
        },
      },
    })
    expect(result.verdict).toBe('pass')
    expect(prompt).toContain(
      'Declared but unchanged (may already be correct): existing.txt, absent.txt',
    )
    expect(prompt).toContain(
      'Judge by the acceptance criteria, not by whether every declared file was touched.',
    )
  })
})

describe('VER.8 — a judged image is evidence by itself', () => {
  const judgeSays = (file: string, pass = true) => ({
    name: 'test',
    chat: async () => ({
      text: JSON.stringify({
        verdict: pass ? 'pass' : 'fail',
        reason: 'looked at it',
        criteria: [
          {
            text: 'The cafe photo shows VOLCÁN on the wall',
            pass,
            evidence: { file, excerpt: 'the wall sign reads VOLCÁN' },
          },
        ],
      }),
      inputTokens: 1,
      outputTokens: 1,
      model: 'test-model',
    }),
  })
  const run = (file: string, pass = true) =>
    runQA({
      description: 'Generate photos',
      output: ['assets/img/cafe.jpg'],
      written: [{ path: 'assets/img/cafe.jpg', content: '', binary: true }],
      model: 'test-model',
      acceptance_criteria: ['The cafe photo shows VOLCÁN on the wall'],
      checksResults: [],
      provider: judgeSays(file, pass),
    })

  it('keeps the judge pass when the evidence names a written image', async () => {
    const result = await run('assets/img/cafe.jpg')
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.pass).toBe(true)
  })
  it('still fails when the cited image was not written by the task', async () => {
    expect((await run('assets/img/other.jpg')).verdict).toBe('fail')
  })
  it('keeps the judge fail', async () => {
    expect((await run('assets/img/cafe.jpg', false)).verdict).toBe('fail')
  })
})

describe('VER.8 — an API judge cannot see images', () => {
  it('does not accept a named image as evidence from an API judge', async () => {
    let prompt = ''
    const result = await runQA({
      description: 'Generate a logo',
      output: ['logo.png'],
      written: [{ path: 'logo.png', content: '', binary: true }],
      model: 'm',
      acceptance_criteria: ['The logo is yellow'],
      judgeAgent: 'api',
      imagePreviews: { 'logo.png': '/tmp/x/1-logo.png' },
      checksResults: [],
      provider: {
        name: 'test',
        chat: async ({ messages }) => {
          prompt = String(messages[0]?.content)
          return {
            text: JSON.stringify({
              verdict: 'pass',
              reason: 'ok',
              criteria: [
                {
                  text: 'The logo is yellow',
                  pass: true,
                  evidence: { file: 'logo.png', excerpt: 'yellow' },
                },
              ],
            }),
            inputTokens: 1,
            outputTokens: 1,
            model: 'm',
          }
        },
      },
    })
    expect(prompt).toContain('(binary file, not shown)')
    expect(prompt).not.toContain('/tmp/x/1-logo.png')
    expect(result.verdict).toBe('fail')
  })
})
