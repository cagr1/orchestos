import { expect, test } from 'bun:test'
import { cutPrompt } from './cut-prompt.ts'
import { BATCH_SECTIONS, batchFromNext, chatBatch, MAX_BATCH_CHARS } from './next-batch.ts'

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
    '## Next\n- Run tests',
  )
  const fenced = '## Next\n````md\n```\n## Environment\n````\n\n## Pending decisions\n- Decide X'
  expect(chatBatch(fenced)).toContain('- Decide X')
})
