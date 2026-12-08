import { describe, expect, test } from 'bun:test'
import { gitDecorations } from './git-decorations'

describe('gitDecorations', () => {
  test('marks files with their badge and every containing folder', () => {
    const map = gitDecorations([{ path: 'src/a/b.ts', status: 'M', additions: 1, deletions: 0 }])
    expect(map.get('src/a/b.ts')).toEqual({ tone: 'modified', badge: 'M' })
    expect(map.get('src/a')).toEqual({ tone: 'modified' })
    expect(map.get('src')).toEqual({ tone: 'modified' })
  })

  test('a folder keeps the strongest tone among its changes', () => {
    const map = gitDecorations([
      { path: 'src/new.ts', status: 'U', additions: 3, deletions: 0 },
      { path: 'src/old.ts', status: 'D', additions: 0, deletions: 2 },
      { path: 'src/x/edit.ts', status: 'M', additions: 1, deletions: 1 },
      { path: 'docs/gone.md', status: 'D', additions: 0, deletions: 1 },
    ])
    expect(map.get('src')?.tone).toBe('modified')
    expect(map.get('docs')?.tone).toBe('deleted')
    expect(map.get('src/new.ts')).toEqual({ tone: 'added', badge: 'U' })
  })

  test('root files touch no folder', () => {
    expect([
      ...gitDecorations([{ path: 'README.md', status: 'A', additions: 1, deletions: 0 }]).keys(),
    ]).toEqual(['README.md'])
  })
})
