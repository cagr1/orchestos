import { describe, expect, test } from 'bun:test'
import { syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { highlightTree } from '@lezer/highlight'
import { bracketDepths, languageFor, vscodeHighlight } from './code-theme'
import { diffIgnoringWhitespace } from './diff-whitespace'

describe('code theme', () => {
  test.each([
    ['scripts/example.py', 'def f():\n  pass', 'Script'],
    ['views/example.html', '<p>Example</p>', 'Document'],
    ['src/example.rs', 'fn main() {}', 'SourceFile'],
  ])('loads the grammar for %s', async (path, doc, rootNode) => {
    const state = EditorState.create({ doc, extensions: await languageFor(path) })
    expect(syntaxTree(state).topNode.name).toBe(rootNode)
  })

  test('unknown extensions have no language', async () => {
    expect(await languageFor('example.xyz')).toEqual([])
  })

  test('counts nesting from before the visible range and skips strings and comments', async () => {
    const doc = 'fn({\n  text: "]}", /* [{ */\n  x: [1], // )\n})'
    const state = EditorState.create({ doc, extensions: await languageFor('example.ts') })
    expect(bracketDepths(state, doc.indexOf('  text'), doc.length)).toEqual([
      { pos: doc.indexOf('[1'), depth: 2 },
      { pos: doc.indexOf('1]') + 1, depth: 2 },
      { pos: doc.lastIndexOf('}'), depth: 1 },
      { pos: doc.lastIndexOf(')'), depth: 0 },
    ])
  })

  test('counts brackets inside template interpolations and skips template text', async () => {
    const doc = `\`[x\${fn({a:1})}]\``
    const state = EditorState.create({ doc, extensions: await languageFor('example.ts') })
    const brackets = bracketDepths(state, 0, doc.length)
    expect(brackets.map(({ pos, depth }) => [doc[pos], depth])).toEqual([
      ['{', 0],
      ['(', 1],
      ['{', 2],
      ['}', 2],
      [')', 1],
      ['}', 0],
    ])
  })

  test.each([
    ['dark', '#9CDCFE'],
    ['light', '#0451A5'],
  ] as const)('uses the VS Code %s color for JSON property names', async (mode, color) => {
    const doc = '{"name": "value"}'
    const state = EditorState.create({ doc, extensions: await languageFor('example.json') })
    const style = vscodeHighlight(mode)
    const keyColors: string[] = []
    highlightTree(syntaxTree(state), style, (from, to, classes) => {
      if (doc.slice(from, to) !== '"name"') return
      const rules = style.module?.getRules().split('\n') ?? []
      for (const name of classes.split(' ')) {
        const rule = rules.find((entry) => entry.startsWith(`.${name} {`))
        if (rule) keyColors.push(rule)
      }
    })
    expect(keyColors).toHaveLength(1)
    expect(keyColors[0]).toContain(`color: ${color}`)
  })

  test('skips brackets in quoted JSON property names', async () => {
    const doc = '{"[": {}}'
    const state = EditorState.create({ doc, extensions: await languageFor('example.json') })
    expect(bracketDepths(state, 0, doc.length).map(({ depth }) => depth)).toEqual([0, 1, 1, 0])
  })
})

describe('diff ignoring whitespace', () => {
  test('keeps aligned whitespace-only lines and matching edges above the edit limit', () => {
    const before = `  start\n${'old\n'.repeat(251)}  anchor\n${'old\n'.repeat(250)}end\n`
    const after = `start\n${'new\n'.repeat(251)}anchor\n${'new\n'.repeat(250)}  end\n`
    const changes = diffIgnoringWhitespace(before, after)
    expect(changes.map(({ fromA, toA }) => before.slice(fromA, toA))).toEqual([
      'old\n'.repeat(251),
      'old\n'.repeat(250),
    ])
    expect(changes.map(({ fromB, toB }) => after.slice(fromB, toB))).toEqual([
      'new\n'.repeat(251),
      'new\n'.repeat(250),
    ])
  })

  test('ignores indentation and inline whitespace', () => {
    expect(diffIgnoringWhitespace('  a b  \n  next\n', 'ab\n\tnext\n')).toEqual([])
  })

  test('returns complete changed lines at their original offsets', () => {
    const before = ' a  \n old \nkeep\n'
    const after = 'a\n new\n keep\n extra'
    expect(diffIgnoringWhitespace(before, after)).toEqual([
      { fromA: 5, toA: 11, fromB: 2, toB: 7 },
      { fromA: 16, toA: 16, fromB: 13, toB: 19 },
    ])
  })
})
