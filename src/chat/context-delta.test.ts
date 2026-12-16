import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveTurnPolicy } from '../agent-policy/turn-policy.ts'
import {
  type ContextSnapshot,
  contextDelta,
  type GitProbe,
  gitState,
  splitSections,
  systemGitProbe,
  type WorktreeEntries,
} from './context-delta.ts'

function system(tasks: string[], extra = '') {
  return [
    'You are the assistant of OrchestOS.',
    '',
    'Now: 2026-12-13 10:00:00 (UTC, UTC+00:00)',
    '',
    'Important: read files.',
    '',
    'Project state:',
    `Tasks (${tasks.length} total):`,
    ...tasks.map((t) => `  - ${t}`),
    'Read tasks.yaml for full task descriptions.',
    '',
    'Memory (1 entries):',
    '  - [project] stack: bun',
    extra,
  ].join('\n')
}

const at = '2026-12-13T10:00:00.000Z'
const later = '2026-12-13T13:05:00.000Z'
const snapshot = (head: string, worktree?: WorktreeEntries | null): ContextSnapshot => ({
  system: 'Assistant.',
  head,
  at,
  worktree,
})

describe('contextDelta', () => {
  test('without saved state returns the full system', () => {
    const full = system(['T1 [pending]: a'])
    expect(
      contextDelta(null, {
        system: full,
        head: 'h',
        at: later,
        commits: ['c1 x'],
        worktreeChanges: ['added: a'],
      }),
    ).toBe(full)
  })

  test('no section or commit change → only the time line, even when Now differs', () => {
    const before = system(['T1 [pending]: a'])
    const after = before.replace('10:00:00', '13:05:00')
    expect(
      contextDelta(
        { system: before, head: 'h', at },
        { system: after, head: 'h', at: later, commits: [], worktreeChanges: [] },
      ),
    ).toBe('Last turn: 3 h ago')
  })

  test('a changed task resends only the Tasks section, whole', () => {
    const delta = contextDelta(
      { system: system(['T1 [pending]: a']), head: 'h', at },
      { system: system(['T1 [done]: a']), head: 'h', at: later, commits: [], worktreeChanges: [] },
    )
    expect(delta).toContain(
      'Tasks (1 total):\n  - T1 [done]: a\nRead tasks.yaml for full task descriptions.',
    )
    expect(delta).not.toContain('Memory (')
    expect(delta).not.toContain('Important:')
    expect(delta).not.toContain('T1 [pending]')
  })

  test('new section is sent and a removed one is named', () => {
    const before = system(['T1 [pending]: a'])
    const after = system(['T1 [pending]: a'], '\nSpecs (1):\n  - S1 [draft]').replace(
      '\nMemory (1 entries):\n  - [project] stack: bun',
      '',
    )
    const delta = contextDelta(
      { system: before, head: 'h', at },
      { system: after, head: 'h', at: later, commits: [], worktreeChanges: [] },
    )
    expect(delta).toContain('Specs (1):\n  - S1 [draft]')
    expect(delta).toContain('removed: Memory')
    expect(delta).not.toContain('Tasks (')
  })

  test('commits are listed with a cap of 10', () => {
    const commits = Array.from({ length: 13 }, (_, n) => `c${n} msg ${n}`)
    const full = system([])
    const delta = contextDelta(
      { system: full, head: 'old', at },
      { system: full, head: 'new', at: later, commits, worktreeChanges: ['added: a'] },
    )
    expect(delta).toContain('Git since last turn:\n  c0 msg 0')
    expect(delta).toContain(
      '  c9 msg 9\n  +3 more\nUncommitted changes since last turn:\n  added: a',
    )
    expect(delta).not.toContain('c10 msg')
  })

  test('sections split at blank lines, ## headings and inside the Project state container', () => {
    const keys = [...splitSections(`${system([])}\n\n## Lessons\n- When x: y`).keys()]
    expect(keys).toEqual(['(intro)', 'Important', 'Project state', 'Tasks', 'Memory', 'Lessons'])
  })
})

describe('gitState', () => {
  const probe = (
    head: string | null,
    commits: string[] = [],
    worktree: WorktreeEntries | null = {},
  ): GitProbe => ({
    head: () => head,
    commitsSince: () => commits,
    worktree: () => worktree,
    recentCommits: () => [],
  })

  test('no previous head or git failure → no commits', () => {
    expect(gitState(probe('h2', ['c']), '/p', null)).toEqual({
      head: 'h2',
      commits: [],
      worktree: {},
      worktreeChanges: [],
    })
    expect(gitState(probe(null, ['c']), '/p', snapshot('h1', {}))).toEqual({
      head: null,
      commits: [],
      worktree: undefined,
      worktreeChanges: [],
    })
  })

  test('commits since the previous head', () => {
    expect(gitState(probe('h2', ['c2 b', 'c1 a']), '/p', snapshot('h1'))).toEqual({
      head: 'h2',
      commits: ['c2 b', 'c1 a'],
      worktree: {},
      worktreeChanges: [],
    })
  })

  test('distinguishes clean, unknown and pre-USO.96.1 snapshots', () => {
    const dirty = { file: '.M\0\x001:100' }
    expect(gitState(probe('h1'), '/p', snapshot('h1', {})).worktreeChanges).toEqual([])
    expect(gitState(probe('h1'), '/p', snapshot('h1', dirty)).worktreeChanges).toEqual([
      'now clean: file',
    ])
    expect(gitState(probe('h1', [], null), '/p', snapshot('h1', {})).worktreeChanges).toEqual([
      'uncommitted changes: unknown (git status failed)',
    ])
    for (const previous of [null, snapshot('h1'), snapshot('h1', null)]) {
      expect(gitState(probe('h1', [], dirty), '/p', previous)).toMatchObject({
        worktree: dirty,
        worktreeChanges: [],
      })
    }
  })

  test('sorts changes, limits lines and shortens display paths only', () => {
    const names = Array.from({ length: 22 }, (_, n) => `file-${String(n).padStart(2, '0')}`)
    const long = `a${'b'.repeat(310)}`
    const worktree = Object.fromEntries([...names.reverse(), long].map((path) => [path, '??\0\0']))
    const state = gitState(probe('h1', [], worktree), '/p', snapshot('h1', {}))
    expect(state.worktree).toHaveProperty(long)
    expect(state.worktreeChanges).toEqual([
      `added: ${long.slice(0, 299)}…`,
      ...names
        .reverse()
        .slice(0, 19)
        .map((path) => `added: ${path}`),
      '+3 more',
    ])
  })

  test('paths crossing the truncation boundary do not look added or clean', () => {
    const before = { b: '??\0\0', c: '??\0\0', ['\0truncated']: '3' }
    const after = { a: '??\0\0', b: '??\0\0', ['\0truncated']: '4' }
    expect(gitState(probe('h1', [], after), '/p', snapshot('h1', before)).worktreeChanges).toEqual([
      'added: a',
    ])
    expect(gitState(probe('h1', [], before), '/p', snapshot('h1', after)).worktreeChanges).toEqual([
      'now clean: a',
    ])
  })
})

test('systemGitProbe observes a real Git worktree without reading file contents into the snapshot', () => {
  const root = mkdtempSync(join(tmpdir(), 'context-delta-git-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  const put = (path: string, contents: string) => writeFileSync(join(root, path), contents)
  try {
    git('init')
    for (const name of ['deleted', 'modified', 'old name', 'staged']) put(name, name)
    git('add', '.')
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      'commit',
      '-m',
      'initial',
    )
    const head = systemGitProbe.head(root)
    if (!head) throw new Error('Git fixture has no HEAD')
    expect(systemGitProbe.worktree(root)).toEqual({})
    mkdirSync(join(root, 'sub'))
    put('added', 'untracked secret content')
    put('modified', 'new working content')
    put('staged', 'index only')
    git('add', 'staged')
    git('mv', 'old name', 'new name')
    unlinkSync(join(root, 'deleted'))
    symlinkSync('missing-target', join(root, 'link'))
    const cwd = join(root, 'sub')
    const first = gitState(systemGitProbe, cwd, snapshot(head, {}))
    expect(first.head).toBe(head)
    expect(first.commits).toEqual([])
    expect(first.worktreeChanges).toEqual([
      'added: added',
      'deleted: deleted',
      'added: link',
      'modified: modified',
      'renamed: old name -> new name',
      'staged: staged',
    ])
    expect(first.worktree?.link).toMatch(/^\?\?[\s\S]*14:/)
    expect(JSON.stringify(first.worktree)).not.toContain('secret content')
    put('modified', 'newer working content')
    expect(gitState(systemGitProbe, cwd, snapshot(head, first.worktree)).worktreeChanges).toEqual([
      'changed again: modified',
    ])

    for (let n = 0; n < 2_000; n++) put(`bulk-${String(n).padStart(4, '0')}`, '')
    const capped = systemGitProbe.worktree(root)
    if (!capped) throw new Error('Git fixture status is unknown')
    expect(Object.keys(capped)).toHaveLength(2_001)
    expect(capped['\0truncated']).toBe('2006')
    expect(capped['bulk-1998']).toBeDefined()
    expect(capped['bulk-1999']).toBeUndefined()
    expect(systemGitProbe.worktree(join(root, 'missing'))).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a change inside the NEXT.md batch resends the whole batch with its heading', async () => {
  const { buildChatSystemPrompt } = await import('./chat-context.ts')
  const base = {
    policy: resolveTurnPolicy({ agent: 'api', surface: 'chat' }),
    autoTaskInstruction: 'no tasks',
    now: new Date('2026-12-13T12:00:00Z'),
  }
  const before = buildChatSystemPrompt({
    ...base,
    nextBatch: '## Status\nshipped\n\n## Next\n1. A',
  })
  const after = buildChatSystemPrompt({ ...base, nextBatch: '## Status\nshipped\n\n## Next\n1. B' })
  const delta = contextDelta(
    { system: before, head: null, at: '2026-12-13T11:00:00Z' },
    { system: after, head: null, at: '2026-12-13T12:00:00Z', commits: [], worktreeChanges: [] },
  )
  expect(delta).toContain('## Batch in progress (NEXT.md)')
  expect(delta).toContain('  ## Status\n  shipped')
  expect(delta).toContain('1. B')
})

test('a HEAD that moves back or is rewritten is reported', () => {
  const probe: GitProbe = {
    head: () => 'aaaaaaaa1111',
    commitsSince: () => [],
    worktree: () => ({}),
    recentCommits: () => [],
  }
  expect(gitState(probe, '/p', snapshot('bbbbbbbb2222')).commits).toEqual([
    'HEAD moved from bbbbbbbb to aaaaaaaa (reset, rebase or checkout)',
  ])
})

test('lines of the NEXT.md batch never start their own section nor vanish as `Now:`', async () => {
  const { buildChatSystemPrompt } = await import('./chat-context.ts')
  const base = {
    policy: resolveTurnPolicy({ agent: 'api', surface: 'chat' }),
    autoTaskInstruction: 'no tasks',
    now: new Date('2026-12-13T12:00:00Z'),
  }
  for (const [a, b] of [
    ['Owner: Ana', 'Owner: Luz'],
    ['Now: Ana', 'Now: Luz'],
  ] as const) {
    const delta = contextDelta(
      {
        system: buildChatSystemPrompt({ ...base, nextBatch: `## Next\n\n${a}` }),
        head: null,
        at: '2026-12-13T11:00:00Z',
      },
      {
        system: buildChatSystemPrompt({ ...base, nextBatch: `## Next\n\n${b}` }),
        head: null,
        at: '2026-12-13T12:00:00Z',
        commits: [],
        worktreeChanges: [],
      },
    )
    expect(delta).toContain('## Batch in progress (NEXT.md)')
    expect(delta).toContain(b)
  }
})
