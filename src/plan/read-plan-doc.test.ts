import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPlanDoc } from './read-plan-doc.ts'

function fixture(content?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-plan-doc-'))
  if (content !== undefined) writeFileSync(join(root, 'PLAN.md'), content)
  return root
}

test('returns the document as written, without its frontmatter', () => {
  const body = '# Plan\n\n- [ ] **Uno**\n  sigue aquí\n\n---\n\n- [x] Dos\n'
  const root = fixture(`---\ntype: plan\n---\n${body}`)
  try {
    expect(readPlanDoc(root)).toEqual({ exists: true, markdown: body })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('reports an absent document without reading or writing anything', () => {
  const root = fixture()
  try {
    expect(readPlanDoc(root)).toEqual({ exists: false, markdown: '' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rejects documents over the read limit', () => {
  const root = fixture(`# Plan\n${'x'.repeat(1_048_577)}`)
  try {
    expect(() => readPlanDoc(root)).toThrow('1 MB read limit')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
