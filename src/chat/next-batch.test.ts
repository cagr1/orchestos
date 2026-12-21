import { expect, test } from 'bun:test'
import { cutPrompt } from './cut-prompt.ts'
import { BATCH_SECTIONS, batchFromNext, chatBatch, MAX_BATCH_CHARS } from './next-batch.ts'

test('NAT.4.1 keeps only action, preparation and pending decisions when NEXT.md is readable', () => {
  const next =
    '## Status\nGoal text\n## Next — notes\n0. Install\n1. Ship\n2. Verify\n## Pending decisions\n- Ask'
  const full = chatBatch(next)
  expect(full).toContain('Then, in order:')
  expect(full).toContain('Goal text')
  expect(chatBatch(next, false)).toBe(full)
  const compact = chatBatch(next, true)
  for (const text of ['1. Ship', '0. Install', '- Ask', 'Read NEXT.md'])
    expect(compact).toContain(text)
  for (const text of ['2. Verify', 'Order notes', 'Goal text']) expect(compact).not.toContain(text)
  const noAction = '## Next\n0. Install only'
  expect(chatBatch(noAction, true)).toBe(chatBatch(noAction))
})

test('reads the headings that /cut writes', () => {
  const headings = [
    ...cutPrompt({ hasNextMd: true }).matchAll(/## ([A-Z][a-z]+(?: [a-z]+)?)/g),
  ].map((m) => m[1] ?? '')
  expect(headings.length).toBeGreaterThan(0)
  for (const heading of headings)
    expect(BATCH_SECTIONS.some((name) => heading.startsWith(name))).toBe(true)
})

test('keeps only batch sections, in English or Spanish', () => {
  const batch = batchFromNext(
    '# T\n\nintro\n\n## Status\nshipped a1b2\n\n## Env\nport\n\n## Orden — medio\n1. X',
  )
  expect(batch).toBe('## Status\nshipped a1b2\n\n## Orden — medio\n1. X')
})

test('a NEXT.md without known headings goes in whole, and every batch is capped', () => {
  expect(chatBatch('# Plan\n1. ship it')).toBe('# Plan\n1. ship it')
  expect(chatBatch('   ')).toBeNull()
  const long = chatBatch(`## Next\n${'x'.repeat(MAX_BATCH_CHARS * 2)}`) ?? ''
  expect(long.length).toBeLessThan(MAX_BATCH_CHARS + 40)
  expect(long).toEndWith('… (NEXT.md continues)')
})

test('CRLF files and longer code fences keep only the batch', () => {
  expect(chatBatch('## Next\r\n- Run tests\r\n\r\n## Environment\r\n- Local setup\r\n')).toBe(
    'Next action:\n  - Run tests',
  )
  const fenced = '## Next\n````md\n```\n## Environment\n````\n\n## Pending decisions\n- Decide X'
  expect(chatBatch(fenced)).toContain('- Decide X')
})

test('the brief puts the first executable step as the next action, step 0 as preparation', () => {
  const brief =
    chatBatch(
      '# N\r\n\r\n## Rumbo\r\nShip it.\r\n\r\n## Orden — todo en medium\r\n0. Open a worktree\r\n   and install.\r\n1. **A.1** — do A\r\n2. **B** — do B\r\n\r\n## Decisiones pendientes de User\r\n- Pick a color\r\n\r\n## Entorno\r\n- port 4242\r\n',
    ) ?? ''
  expect(brief).toStartWith('Next action:\n  1. **A.1** — do A\n')
  expect(brief).toContain(
    'Preparation (setup before the action, not the action itself):\n  0. Open a worktree\n     and install.',
  )
  expect(brief).toContain('Then, in order:\n  2. **B** — do B')
  expect(brief).toContain('Order notes:\n  todo en medium')
  expect(brief).toContain('Goal:\n  Ship it.')
  expect(brief).toContain(
    "Pending decisions (the user's call; do not decide or act on them):\n  - Pick a color",
  )
  expect(brief).not.toContain('port 4242')
  expect(brief).not.toContain('\r')
  // El objetivo aparece una sola vez.
  expect(brief.split('Ship it.').length).toBe(2)
})

test('the brief never invents an action and keeps fences and inner headings out of the steps', () => {
  expect(chatBatch('## Status\nshipped\n\n## Next\nNothing planned yet.')).toBe(
    'Order:\n  Nothing planned yet.\n\nGoal:\n  shipped',
  )
  expect(chatBatch('## Next\n0. Install only')).toBe(
    'Preparation (setup before the action, not the action itself):\n  0. Install only',
  )
  const brief =
    chatBatch(
      '## Next\n```sh\n1. not a step\n## Env\n```\n### Front\n1. Real step\n### Back\n2. Later',
    ) ?? ''
  expect(brief).toStartWith('Next action:\n  1. Real step\n\n')
  expect(brief).toContain('Then, in order:\n  ### Back\n  2. Later')
  expect(brief).toContain('Order notes:\n  ```sh\n  1. not a step\n  ## Env\n  ```\n  ### Front')
})

test('Now:/Owner: lines and a long batch stay inside the capped brief', () => {
  const brief = chatBatch('## Next\n1. Ship\nNow: Ana\nOwner: Luz') ?? ''
  expect(brief).toBe('Next action:\n  1. Ship\n  Now: Ana\n  Owner: Luz')
  const long = chatBatch(`## Next\n1. ${'x'.repeat(MAX_BATCH_CHARS * 2)}`) ?? ''
  expect(long).toStartWith('Next action:')
  expect(long).toEndWith('… (NEXT.md continues)')
})

// QA Codex USO.98.1
test('batchFromNext keeps the CLI Markdown as is', () => {
  expect(batchFromNext('## Orden  \n\n   - A\n')).toBe('## Orden  \n\n   - A')
})

test('a sublist stays inside its step and step 0 is preparation wherever it appears', () => {
  expect(chatBatch('## Next\n0. Prepare\n   - Install dependencies\n1. Ship')).toStartWith(
    'Next action:\n  1. Ship\n',
  )
  expect(chatBatch('## Next\n2) Ship\n0) Prepare\n1) Verify')).toMatch(
    /Preparation[^\n]*:\n {2}0\) Prepare/,
  )
})

test('indented fences and closers with trailing text do not end the fence', () => {
  expect(chatBatch('## Next\n  ~~~~md\n  ~~~\n  1. Example\n  ~~~~\n2. Ship')).toStartWith(
    'Next action:\n  2. Ship\n',
  )
  expect(chatBatch('## Next\n````md\n````example\n1. Example\n````\n2. Ship')).toStartWith(
    'Next action:\n  2. Ship\n',
  )
})

// QA Codex USO.98.1, ronda 2
test('a top-level paragraph, an indented ### or an empty step 0 close the preparation', () => {
  for (const md of [
    '## Next\n0. Prepare\n\nApply to all steps.\n\n   - Ship',
    '## Next\n0. Prepare\n\n  ### Release\n   1. Ship',
    '## Next\n0.\n   - Install dependencies\n1. Ship',
  ])
    expect(chatBatch(md)).toMatch(/^Next action:\n {2}(?:1\.|-) Ship/)
})
