import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderClient } from '../providers/index.ts'
import {
  computeFileDiffs,
  normalizeCriterionText,
  restoreContents,
  runQA,
  SCOPE_EVIDENCE_FILE,
  snapshotContents,
} from '../run/qa.ts'

function freshRoot() {
  return mkdtempSync(join(tmpdir(), 'orchestos-qa-core-'))
}

function providerReply(text: string, onMessage?: (content: string) => void): ProviderClient {
  return {
    name: 'test',
    chat: async (opts) => {
      onMessage?.(opts.messages[0]?.content ?? '')
      return { text, inputTokens: 1, outputTokens: 1, model: 'test-model' }
    },
  }
}

describe('snapshotContents', () => {
  it('captures existing contents and records absent files distinctly', () => {
    const root = freshRoot()
    try {
      writeFileSync(join(root, 'existing.txt'), 'before', 'utf-8')

      expect(snapshotContents(root, ['existing.txt', 'new.txt'])).toEqual({
        'existing.txt': { existed: true, content: Buffer.from('before') },
        'new.txt': { existed: false, content: '' },
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('restoreContents', () => {
  it('restores existing files and removes files recorded as absent', () => {
    const root = freshRoot()
    try {
      const existing = join(root, 'existing.txt')
      const created = join(root, 'created.txt')
      writeFileSync(existing, 'mutated', 'utf-8')
      writeFileSync(created, 'should be removed', 'utf-8')

      restoreContents(root, {
        'existing.txt': { existed: true, content: 'before' },
        'created.txt': { existed: false, content: '' },
      })

      expect(readFileSync(existing, 'utf-8')).toBe('before')
      expect(existsSync(created)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('does not try to remove an absent file recorded as absent', () => {
    const root = freshRoot()
    try {
      restoreContents(root, {
        'never-created.txt': { existed: false, content: '' },
      })

      expect(existsSync(join(root, 'never-created.txt'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('USO.61-A3 binary and deletion evidence', () => {
  it('snapshots and restores raw bytes, and leaves extras without git originals untouched', () => {
    const root = freshRoot()
    const bytes = Buffer.from([0x89, 0x50, 0, 0xff])
    try {
      writeFileSync(join(root, 'image.png'), bytes)
      const snap = snapshotContents(root, ['image.png'])
      writeFileSync(join(root, 'image.png'), 'corrupted')
      writeFileSync(join(root, 'extra.txt'), 'unknown original')
      restoreContents(root, {
        ...snap,
        'extra.txt': { existed: false, content: '', restore: false },
      })
      expect(readFileSync(join(root, 'image.png'))).toEqual(bytes)
      expect(readFileSync(join(root, 'extra.txt'), 'utf8')).toBe('unknown original')
      const [diff] = computeFileDiffs(snap, [{ path: 'image.png', content: '', binary: true }], {
        'image.png': 'after-hash',
      })
      expect(diff!.diff).toContain(new Bun.CryptoHasher('sha1').update(bytes).digest('hex'))
      expect(diff!.diff).toContain('after-hash')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('shows binary marker and deleted paths in the actual QA prompt', async () => {
    let prompt = ''
    await runQA({
      description: 'Update image and remove obsolete text',
      output: ['image.png', 'obsolete.txt'],
      written: [{ path: 'image.png', content: '', binary: true }],
      deletedPaths: ['obsolete.txt'],
      model: 'test-model',
      checksResults: [],
      provider: providerReply('{"verdict":"pass","reason":"ok"}', (message) => {
        prompt = message
      }),
    })
    expect(prompt).toContain('### image.png\n(image, not shown here: open image.png to judge it.')
    expect(prompt).toContain('Deleted: obsolete.txt')
  })
})

describe('computeFileDiffs', () => {
  it('marks a file without a prior snapshot as added', () => {
    const result = computeFileDiffs({}, [{ path: 'new.txt', content: 'new content' }])

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ path: 'new.txt', status: 'added' })
    expect(result[0]!.diff).not.toContain('-Stryker was here!')
    expect(result[0]!.diff).toContain('+new content')
  })

  it('marks a file with a prior snapshot as modified', () => {
    const result = computeFileDiffs({ 'changed.txt': { existed: true, content: 'before' } }, [
      { path: 'changed.txt', content: 'after' },
    ])

    expect(result[0]).toMatchObject({ path: 'changed.txt', status: 'modified' })
    expect(result[0]!.diff).toContain('-before')
    expect(result[0]!.diff).toContain('+after')
  })

  it('produces a stable diff for unchanged content', () => {
    const result = computeFileDiffs({ 'same.txt': { existed: true, content: 'unchanged' } }, [
      { path: 'same.txt', content: 'unchanged' },
    ])

    expect(result[0]).toMatchObject({ path: 'same.txt', status: 'modified' })
    expect(result[0]!.diff).toContain('same.txt')
    expect(result[0]!.diff).not.toContain('-unchanged')
    expect(result[0]!.diff).not.toContain('+unchanged')
  })
})

describe('runQA and parseVerdict', () => {
  const screenshot = '/verify/project/task/1/390-01.png'
  it.each([
    { name: 'captura válida', screenshots: [screenshot], file: screenshot, pass: true },
    { name: 'ruta inventada', screenshots: [screenshot], file: '/invented.png', pass: false },
    { name: 'sin capturas', screenshots: [], file: screenshot, pass: true },
    {
      name: 'juez API',
      screenshots: [screenshot],
      file: screenshot,
      pass: true,
      judgeAgent: 'api' as const,
    },
  ])('VER.3.2 — $name', async ({ screenshots, file, pass, judgeAgent }) => {
    const text = 'La portada muestra la foto del café'
    let prompt = ''
    const evidence = { file, excerpt: 'Se ve la foto del café en la portada' }
    const result = await runQA({
      description: text,
      output: [],
      written: [],
      model: 'test-model',
      acceptance_criteria: [{ text, kind: 'visual' }],
      screenshots,
      judgeAgent,
      checksResults: [],
      provider: providerReply(
        JSON.stringify({ verdict: 'pass', criteria: [{ text, pass: true, evidence }] }),
        (content) => {
          prompt = content
        },
      ),
    })
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]).toMatchObject({
      text,
      pass: true,
      kind: 'visual',
      source: 'judge',
    })
    if (!pass) expect(result.criteria?.[0]).toMatchObject({ unverified: true })
    if (!screenshots.length || judgeAgent === 'api') {
      expect(result.criteria?.[0]?.unverified).toBe(true)
      expect(result.criteria?.[0]?.reason).toBe('no screenshots: visual criterion not checked')
      expect(result.reason).toContain('(1 unverified)')
      expect(prompt).not.toContain(screenshot)
    } else {
      expect(prompt).toContain('## Screenshots (open each before judging a visual criterion)')
      expect(prompt).toContain(screenshot)
      if (pass) expect(result.criteria?.[0]?.evidence).toEqual(evidence)
    }
  })

  it.each([
    { name: 'código literal', excerpt: 'panel.hidden = isOpen', pass: true },
    { name: 'código inventado', excerpt: 'panel.toggle()', pass: false },
  ])('VER.5.2 — visual con evidencia de $name', async ({ excerpt, pass }) => {
    // Prueba4 12-17: el juez miró las capturas y citó el script del acordeón para un visual mixto.
    const text = 'faq.html se ve como index.html y el acordeón abre al hacer clic'
    const result = await runQA({
      description: text,
      output: ['faq.html'],
      written: [{ path: 'faq.html', content: 'if (panel) panel.hidden = isOpen' }],
      model: 'test-model',
      acceptance_criteria: [{ text, kind: 'visual' }],
      screenshots: ['/tmp/verify/faq-1280-01.png'],
      checksResults: [],
      provider: providerReply(
        JSON.stringify({
          verdict: 'pass',
          criteria: [{ text, pass: true, evidence: { file: 'faq.html', excerpt } }],
        }),
      ),
    })
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.unverified).toBe(pass ? undefined : true)
  })

  describe('VER.5.1 — visual sin capturas', () => {
    const visual = 'FAQ layout'
    const judgment = 'FAQ explains returns'
    const file = 'faq.html'
    const excerpt = 'Returns within 30 days'
    const judge = (reply: unknown, onMessage?: (content: string) => void) =>
      runQA({
        description: 'FAQ',
        output: [file],
        written: [{ path: file, content: excerpt }],
        model: 'test-model',
        acceptance_criteria: [{ text: visual, kind: 'visual' }, judgment],
        checksResults: [],
        provider: providerReply(
          typeof reply === 'string' ? reply : JSON.stringify(reply),
          onMessage,
        ),
      })

    it.each([true, false])('el juez solo recibe lo que puede ver (pass=%s)', async (pass) => {
      let prompt = ''
      const result = await judge(
        {
          verdict: pass ? 'pass' : 'fail',
          criteria: [{ text: judgment, pass, evidence: { file, excerpt } }],
        },
        (content) => {
          prompt = content
        },
      )
      expect(prompt).not.toContain(visual)
      expect(result.verdict).toBe(pass ? 'pass' : 'fail')
      expect(result.criteria?.[0]).toMatchObject({ text: visual, pass: true, unverified: true })
      expect(result.criteria?.[1]).toMatchObject({ text: judgment, pass })
    })

    it('un rechazo del juez por otra causa sigue siendo fail', async () => {
      const result = await judge({
        verdict: 'fail',
        reason: 'Se borró nav.html',
        criteria: [{ text: judgment, pass: true, evidence: { file, excerpt } }],
      })
      expect(result.verdict).toBe('fail')
      expect(result.reason).toBe('Se borró nav.html')
    })

    it('una respuesta malformada no aprueba', async () => {
      const result = await judge('{"verdict":"fail","criteria":42}')
      expect(result.verdict).toBe('fail')
    })
  })

  for (const scenario of [
    { pass: true, real: true, verdict: 'pass', unverified: true },
    { pass: false, real: true, verdict: 'pass', unverified: true },
    { pass: true, real: false, verdict: 'pass', unverified: true },
  ] as const) {
    it(`handles unverified external facts with pass=${scenario.pass} and real evidence=${scenario.real}`, async () => {
      const text = 'Report the current price'
      const passage = 'Price: no verificado; the third-party website could not be accessed.'
      const result = await runQA({
        description: 'Research an external price',
        output: ['report.md'],
        written: [{ path: 'report.md', content: passage }],
        model: 'test-model',
        acceptance_criteria: [text],
        checksResults: [],
        provider: providerReply(
          JSON.stringify({
            verdict: 'pass',
            reason: 'External fact addressed',
            criteria: [
              {
                text,
                pass: scenario.pass,
                unverified: true,
                evidence: { file: 'report.md', excerpt: scenario.real ? passage : 'fabricated' },
              },
            ],
          }),
        ),
      })
      expect(result.verdict).toBe(scenario.verdict)
      expect(result.criteria?.[0]?.pass).toBe(scenario.verdict === 'pass')
      expect(result.criteria?.[0]?.unverified).toBe(scenario.unverified)
      expect(result.reason).toBe(
        `External fact addressed${scenario.verdict === 'pass' ? ' (1 unverified)' : ''}`,
      )
    })
  }

  const criterion = (text: string) => ({
    text,
    pass: true,
    evidence: { file: 'fixture.ts', excerpt: 'export const answer = 42' },
  })
  const checkCriteria = (criteria: unknown, originals = ['A', 'B']) =>
    runQA({
      description: 'Verify identities',
      output: ['fixture.ts'],
      written: [{ path: 'fixture.ts', content: 'export const answer = 42' }],
      model: 'test-model',
      checksResults: [],
      acceptance_criteria: originals,
      provider: providerReply(
        JSON.stringify({ verdict: 'pass', reason: 'model claims success', criteria }),
      ),
    })

  it('R.3 accepts exactly A+B with literal evidence and preserves their identities', async () => {
    const result = await checkCriteria([criterion('A'), criterion('B')])
    expect(result.verdict).toBe('pass')
    expect(result.criteria).toEqual(
      ['A', 'B'].map((text) => ({ ...criterion(text), kind: 'judgment', source: 'judge' })),
    )
    expect(result.reason).toBe('model claims success')
  })

  it('R.3 explains identity mismatch instead of repeating the provider success claim', async () => {
    const result = await checkCriteria([criterion('A'), criterion('A')])
    expect(result.reason).toBe(
      'QA criterion results must match the original text and order exactly (criterion 2: got "A")',
    )
    expect(result.criteria?.[1]?.pass).toBe(false)
  })

  it('R.3 normalizes permitted typography and whitespace while returning the original text', async () => {
    expect(normalizeCriterionText(' “hi”  \\"there” ok ')).toBe('"hi" "there" ok')
    const original = 'Use “quoted”  text'
    const result = await checkCriteria(
      [criterion(original), criterion("it's  fine")],
      [original, "it's fine"],
    )
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.map((row) => row.text)).toEqual([original, "it's fine"])
  })

  it('R.3 rejects a real rewrite and reports the raw judge text', async () => {
    const result = await checkCriteria([criterion('A'), criterion('rewritten')])
    expect(result.verdict).toBe('fail')
    expect(result.reason).toContain('(criterion 2: got "rewritten")')
    expect(result.criteria?.[1]?.text).toBe('B')
  })

  it('R.3 detects reordered results and returns expected text in each position', async () => {
    const result = await checkCriteria([criterion('B'), criterion('A')])
    expect(result.verdict).toBe('fail')
    expect(result.reason).toContain('(criterion 1: got "B")')
    expect(result.criteria?.map((row) => row.text)).toEqual(['A', 'B'])
  })

  for (const [label, rows] of [
    ['duplicate A+A', [criterion('A'), criterion('A')]],
    ['missing B', [criterion('A')]],
    ['extra C', [criterion('A'), criterion('B'), criterion('C')]],
    ['unknown C', [criterion('A'), criterion('C')]],
    ['reordered B+A', [criterion('B'), criterion('A')]],
    ['paraphrased text', [criterion('A'), criterion('rewritten B')]],
    ['missing text', [criterion('A'), { pass: true, evidence: criterion('B').evidence }]],
    ['null entry', [criterion('A'), null]],
    ['array entry', [criterion('A'), []]],
    ['primitive entry', [criterion('A'), true]],
    ['non-boolean pass', [criterion('A'), { ...criterion('B'), pass: 'true' }]],
    ['non-array criteria', { A: criterion('A'), B: criterion('B') }],
  ] as const) {
    it(`R.3 fails closed for ${label}`, async () => {
      expect((await checkCriteria(rows)).verdict).toBe('fail')
    })
  }

  it('R.3 marks a pass with malformed evidence as unverified', async () => {
    const result = await checkCriteria([criterion('A'), { ...criterion('B'), evidence: [] }])
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[1]).toMatchObject({
      unverified: true,
      reason: 'cita no encontrada',
    })
  })

  it('keeps a global rejection when a criterion is only unverified', async () => {
    const judge = (unproven: object) =>
      runQA({
        description: 'Implement A and B',
        output: ['fixture.ts'],
        written: [{ path: 'fixture.ts', content: 'export const A = 1\n' }],
        model: 'test-model',
        acceptance_criteria: ['A', 'B'],
        checksResults: [],
        provider: providerReply(
          JSON.stringify({
            verdict: 'fail',
            reason: 'security gate failed',
            criteria: [
              {
                text: 'A',
                pass: true,
                evidence: { file: 'fixture.ts', excerpt: 'export const A' },
              },
              { text: 'B', unverified: true, ...unproven },
            ],
          }),
        ),
      })
    expect((await judge({ pass: true })).verdict).toBe('fail')
    expect((await judge({ pass: false })).verdict).toBe('pass')
  })

  it('redacts a secret before cutting the check output and the agent report', async () => {
    const body = 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'
    const secret = `ghp_${body}`
    let prompt = ''
    await runQA({
      description: 'A',
      output: ['a.ts'],
      written: [{ path: 'a.ts', content: 'a' }],
      model: 'test-model',
      checksResults: [
        {
          cmd: 'check',
          exitCode: 0,
          stdout: `${secret}${' x'.repeat(732)}`,
          stderr: '',
          elapsedMs: 1,
          timedOut: false,
        },
      ],
      executorReport: `${secret}${' x'.repeat(1982)}`,
      provider: providerReply('{"verdict":"pass","reason":"ok"}', (content) => {
        prompt = content
      }),
    })
    expect(prompt).toContain('x x x')
    expect(prompt).not.toContain(body.slice(-20))
  })

  it('R.3 rejects ambiguous duplicate or blank original identities', async () => {
    expect((await checkCriteria([criterion('A'), criterion('A')], ['A', 'A'])).verdict).toBe('fail')
    expect((await checkCriteria([criterion('')], [''])).verdict).toBe('fail')
    expect((await checkCriteria([criterion('A'), criterion(' ')], ['A', ' '])).verdict).toBe('fail')
  })

  it('R.3 whitespace-only evidence cannot satisfy a criterion even if literally present', async () => {
    const result = await checkCriteria([
      criterion('A'),
      { ...criterion('B'), evidence: { file: 'fixture.ts', excerpt: ' ' } },
    ])
    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[1]?.unverified).toBe(true)
    expect(result.criteria?.[1]?.evidence).toBeUndefined()
  })

  it('R.3 never unwraps a valid JSON array or JSON string into a passing object', async () => {
    const object = { verdict: 'pass', criteria: [criterion('A')] }
    for (const raw of [
      JSON.stringify([object]),
      JSON.stringify(JSON.stringify(object)),
      `\`\`\`json\n${JSON.stringify([object])}\n\`\`\``,
    ]) {
      const result = await runQA({
        description: 'Validate response shape',
        output: [],
        written: [],
        model: 'test-model',
        checksResults: [],
        provider: providerReply(raw),
      })
      expect(result.verdict).toBe('fail')
      expect(result.reason).toContain('JSON object')
    }
  })

  it('R.3 rejects truncated wrappers and extra payloads instead of extracting inner JSON', async () => {
    const valid = JSON.stringify({ verdict: 'pass', reason: 'looks good' })
    for (const raw of [
      `[${valid}`,
      `${valid},`,
      `explanation ${valid}`,
      `\`\`\`json\n${valid}\n\`\`\` trailing`,
      `${valid}\n${valid}`,
    ]) {
      const result = await runQA({
        description: 'Validate whole response',
        output: [],
        written: [],
        model: 'test-model',
        checksResults: [],
        provider: providerReply(raw),
      })
      expect(result.verdict).toBe('fail')
      expect(result.reason).toContain('not parseable')
    }
  })

  it('handles a pass without criteria and includes every written file', async () => {
    let userContent = ''
    const result = await runQA({
      description: 'Review two files',
      output: ['src/one.ts', 'src/two.ts'],
      written: [
        { path: 'src/one.ts', content: 'export const one = 1' },
        { path: 'src/two.ts', content: 'export const two = 2' },
      ],
      model: 'test-model',
      checksResults: [],
      provider: providerReply('{"verdict":"pass","reason":"looks good"}', (content) => {
        userContent = content
      }),
    })

    expect(result).toMatchObject({ verdict: 'pass', reason: 'looks good' })
    expect(result.criteria).toBeUndefined()
    expect(userContent).toContain('### src/one.ts')
    expect(userContent).toContain('export const two = 2')
    expect(userContent).not.toContain('## Acceptance criteria')
  })

  it('CUPO.1.7 reads the verdict after the judge narrates in the same message', async () => {
    const reply = (verdict: string) => JSON.stringify({ verdict, reason: 'seen' }, null, 2)
    for (const [raw, verdict] of [
      [`Let me view the images.\n\n${reply('fail')}`, 'fail'],
      [
        `I’ll open the ingredient images and compare the fried bolón with the reference poster.\n\n${reply('pass')}`,
        'pass',
      ],
      [
        `Revisaré los ingredientes y compararé el bolón frito con el del póster.\n\n${reply('pass')}`,
        'pass',
      ],
      [`Looking.\n\`\`\`json\n${reply('pass')}\n\`\`\``, 'pass'],
      [`Revisé las imágenes.\n  ${reply('pass')}`, 'pass'],
    ] as const) {
      const result = await runQA({
        description: 'Review images',
        output: [],
        written: [],
        model: 'test-model',
        checksResults: [],
        provider: providerReply(raw),
      })
      expect(result.invalidResponse).toBeUndefined()
      expect(result).toMatchObject({ verdict, reason: 'seen' })
    }
  })

  it('CUPO.1.7 still rejects narration that quotes another payload', async () => {
    const valid = JSON.stringify({ verdict: 'pass', reason: 'ok' })
    for (const raw of [
      `"Texto sin cierre\n${valid}`,
      `El archivo contiene este JSON: "aprobado"\n${valid}`,
      `The file says ${valid}\n${valid}`,
      `[\n${valid}`,
      `Done.\n${valid}\nBut no.`,
    ]) {
      const result = await runQA({
        description: 'Review',
        output: [],
        written: [],
        model: 'test-model',
        checksResults: [],
        provider: providerReply(raw),
      })
      expect(result.verdict).toBe('fail')
      expect(result.invalidResponse).toContain('not parseable')
    }
  })

  it('fails closed when the provider returns invalid JSON', async () => {
    const result = await runQA({
      description: 'Review output',
      output: ['notes.md'],
      written: [{ path: 'notes.md', content: 'A useful note.' }],
      model: 'test-model',
      checksResults: [],
      provider: providerReply('not-json'),
    })

    expect(result.verdict).toBe('fail')
    expect(result.reason).toContain('QA response not parseable: not-json')
  })

  it('fails when the provider returns an unknown verdict', async () => {
    const result = await runQA({
      description: 'Review output',
      output: ['notes.md'],
      written: [{ path: 'notes.md', content: 'A useful note.' }],
      model: 'test-model',
      checksResults: [],
      provider: providerReply('{"verdict":"maybe","reason":"unclear"}'),
    })

    expect(result.verdict).toBe('fail')
    expect(result.reason).toBe('unclear')
  })

  it('fails closed when the provider returns valid JSON that is not an object', async () => {
    const options = {
      description: 'Review output',
      output: ['notes.md'],
      written: [{ path: 'notes.md', content: 'A useful note.' }],
      model: 'test-model',
      checksResults: [],
    }

    const nullResult = await runQA({ ...options, provider: providerReply('null') })
    const arrayResult = await runQA({ ...options, provider: providerReply('[]') })

    expect(nullResult.verdict).toBe('fail')
    expect(arrayResult.verdict).toBe('fail')
    expect(nullResult.reason).toContain('JSON object')
  })

  it('parses fenced JSON and preserves a passing criterion with literal evidence', async () => {
    const result = await runQA({
      description: 'Add a greeting',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      acceptance_criteria: ['The module exports greeting'],
      checksResults: [],
      provider: providerReply(
        '```json\n{"verdict":"pass","reason":"verified","criteria":[{"text":"The module exports greeting","pass":true,"evidence":{"file":"src/greeting.ts","excerpt":"export const greeting = \\"hello\\""}}]}\n```',
      ),
    })

    expect(result.verdict).toBe('pass')
    expect(result.criteria?.[0]?.pass).toBe(true)
  })

  it('fails the verdict when one of multiple criteria cites the wrong file', async () => {
    let userContent = ''
    const result = await runQA({
      description: 'Add two exports',
      output: ['src/one.ts', 'src/two.ts'],
      written: [
        { path: 'src/one.ts', content: 'export const one = 1' },
        { path: 'src/two.ts', content: 'export const two = 2' },
      ],
      model: 'test-model',
      acceptance_criteria: ['one exists', 'two exists'],
      checksResults: [],
      provider: providerReply(
        JSON.stringify({
          verdict: 'pass',
          reason: 'both appear present',
          criteria: [
            {
              text: 'one exists',
              pass: true,
              evidence: { file: 'src/one.ts', excerpt: 'export const one = 1' },
            },
            {
              text: 'two exists',
              pass: true,
              evidence: { file: 'src/missing.ts', excerpt: 'export const two = 2' },
            },
          ],
        }),
        (content) => {
          userContent = content
        },
      ),
    })

    expect(result.verdict).toBe('pass')
    expect(result.criteria?.map((c) => c.unverified ?? false)).toEqual([false, true])
    expect(userContent).toContain('1. one exists')
    expect(userContent).toContain('2. two exists')
  })

  it('fails closed when the provider omits or truncates criterion results', async () => {
    const options = {
      description: 'Add two exports',
      output: ['src/one.ts', 'src/two.ts'],
      written: [
        { path: 'src/one.ts', content: 'export const one = 1' },
        { path: 'src/two.ts', content: 'export const two = 2' },
      ],
      model: 'test-model',
      acceptance_criteria: ['one exists', 'two exists'],
      checksResults: [],
    }

    const omitted = await runQA({
      ...options,
      provider: providerReply('{"verdict":"pass","reason":"criteria omitted"}'),
    })
    const truncated = await runQA({
      ...options,
      provider: providerReply(
        JSON.stringify({
          verdict: 'pass',
          reason: 'only one result',
          criteria: [
            {
              text: 'one exists',
              pass: true,
              evidence: { file: 'src/one.ts', excerpt: 'export const one = 1' },
            },
          ],
        }),
      ),
    })

    expect(omitted.verdict).toBe('fail')
    expect(truncated.verdict).toBe('fail')
  })

  it('treats an empty criteria array like no criteria', async () => {
    let userContent = ''
    const result = await runQA({
      ...{
        description: 'Review output',
        output: ['notes.md'],
        written: [{ path: 'notes.md', content: 'A useful note.' }],
        model: 'test-model',
        acceptance_criteria: [],
        checksResults: [],
      },
      provider: providerReply('{"verdict":"pass","reason":"no criteria"}', (content) => {
        userContent = content
      }),
    })

    expect(result.verdict).toBe('pass')
    expect(result.criteria).toBeUndefined()
    expect(userContent).not.toContain('## Acceptance criteria')
  })

  it('does not allow pass:false even when the evidence is literal', async () => {
    const result = await runQA({
      description: 'Add a greeting',
      output: ['src/greeting.ts'],
      written: [{ path: 'src/greeting.ts', content: 'export const greeting = "hello"' }],
      model: 'test-model',
      acceptance_criteria: ['The module exports greeting'],
      checksResults: [],
      provider: providerReply(
        JSON.stringify({
          verdict: 'pass',
          reason: 'the model rejected it',
          criteria: [
            {
              text: 'The module exports greeting',
              pass: false,
              evidence: { file: 'src/greeting.ts', excerpt: 'export const greeting = "hello"' },
            },
          ],
        }),
      ),
    })

    expect(result.verdict).toBe('fail')
    expect(result.criteria?.[0]?.pass).toBe(false)
  })

  it('USO.55: gives QA the git scope as citable evidence and no phantom blank line', async () => {
    let userContent = ''
    const options = {
      description: 'Verify the changed paths',
      output: ['nota.ts'],
      written: [{ path: 'nota.ts', content: 'export const gate = 1\n' }],
      model: 'test-model',
      acceptance_criteria: ['nota.ts is the only modified path'],
      checksResults: [],
    }
    const response = JSON.stringify({
      verdict: 'pass',
      reason: 'The scope evidence confirms the modified path.',
      criteria: [
        {
          text: 'nota.ts is the only modified path',
          pass: true,
          evidence: { file: SCOPE_EVIDENCE_FILE, excerpt: 'Modified paths: nota.ts' },
        },
      ],
    })
    const withScope = await runQA({
      ...options,
      changedPaths: ['nota.ts'],
      provider: providerReply(response, (content) => {
        userContent = content
      }),
    })

    expect(withScope.verdict).toBe('pass')
    expect(userContent).toContain('export const gate = 1\n```')
    expect(userContent).not.toContain('export const gate = 1\n\n```')

    const withoutScope = await runQA({
      ...options,
      provider: providerReply(response),
    })
    expect(withoutScope.criteria?.[0]?.unverified).toBe(true)
  })
})

describe('NAT.5.1 respuestas del juez', () => {
  const base = {
    description: 'Write out.txt',
    output: ['out.txt'],
    written: [{ path: 'out.txt', content: 'actual' }],
    model: 'test-model',
    checksResults: [],
  }

  it('un pass sin motivo ni criterios es respuesta inválida, no aprobación', async () => {
    const result = await runQA({ ...base, provider: providerReply('{"verdict":"pass"}') })
    expect(result.verdict).toBe('fail')
    expect(result.invalidResponse).toBe('QA pass must include a reason')
  })

  it('un criterio rechazado vale aunque otro traiga evidencia inventada', async () => {
    const result = await runQA({
      ...base,
      acceptance_criteria: ['A', 'B'],
      provider: providerReply(
        JSON.stringify({
          verdict: 'fail',
          reason: 'A missing',
          criteria: [
            { text: 'A', pass: false },
            { text: 'B', pass: true, evidence: { file: 'out.txt', quote: 'invented' } },
          ],
        }),
      ),
    })
    expect(result.verdict).toBe('fail')
    expect(result.invalidResponse).toBeUndefined()
  })
})
