import { describe, expect, test } from 'bun:test'
import { contextDelta, type GitProbe, gitState, splitSections } from './context-delta.ts'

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

describe('contextDelta', () => {
  test('without saved state returns the full system', () => {
    const full = system(['T1 [pending]: a'])
    expect(contextDelta(null, { system: full, head: 'h', at: later, commits: ['c1 x'] })).toBe(full)
  })

  test('no section or commit change → only the time line, even when Now differs', () => {
    const before = system(['T1 [pending]: a'])
    const after = before.replace('10:00:00', '13:05:00')
    expect(
      contextDelta(
        { system: before, head: 'h', at },
        { system: after, head: 'h', at: later, commits: [] },
      ),
    ).toBe('Last turn: 3 h ago')
  })

  test('a changed task resends only the Tasks section, whole', () => {
    const delta = contextDelta(
      { system: system(['T1 [pending]: a']), head: 'h', at },
      { system: system(['T1 [done]: a']), head: 'h', at: later, commits: [] },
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
      { system: after, head: 'h', at: later, commits: [] },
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
      { system: full, head: 'new', at: later, commits },
    )
    expect(delta).toContain('Git since last turn:\n  c0 msg 0')
    expect(delta).toContain('  c9 msg 9\n  +3 more')
    expect(delta).not.toContain('c10 msg')
  })

  test('sections split at blank lines, ## headings and inside the Project state container', () => {
    const keys = [...splitSections(`${system([])}\n\n## Lessons\n- When x: y`).keys()]
    expect(keys).toEqual(['(intro)', 'Important', 'Project state', 'Tasks', 'Memory', 'Lessons'])
  })
})

describe('gitState', () => {
  const probe = (head: string | null, commits: string[] = []): GitProbe => ({
    head: () => head,
    commitsSince: () => commits,
  })

  test('no previous head or git failure → no commits', () => {
    expect(gitState(probe('h2', ['c']), '/p', null)).toEqual({ head: 'h2', commits: [] })
    expect(gitState(probe(null, ['c']), '/p', 'h1')).toEqual({ head: null, commits: [] })
  })

  test('commits since the previous head', () => {
    expect(gitState(probe('h2', ['c2 b', 'c1 a']), '/p', 'h1')).toEqual({
      head: 'h2',
      commits: ['c2 b', 'c1 a'],
    })
  })
})

test('a change inside the NEXT.md batch resends the whole batch with its heading', async () => {
  const { buildChatSystemPrompt } = await import('./chat-context.ts')
  const base = { autoTaskInstruction: 'no tasks', now: new Date('2026-12-13T12:00:00Z') }
  const before = buildChatSystemPrompt({
    ...base,
    nextBatch: '## Status\nshipped\n\n## Next\n1. A',
  })
  const after = buildChatSystemPrompt({ ...base, nextBatch: '## Status\nshipped\n\n## Next\n1. B' })
  const delta = contextDelta(
    { system: before, head: null, at: '2026-12-13T11:00:00Z' },
    { system: after, head: null, at: '2026-12-13T12:00:00Z', commits: [] },
  )
  expect(delta).toContain('## Batch in progress (NEXT.md)')
  expect(delta).toContain('  ## Status\n  shipped')
  expect(delta).toContain('1. B')
})

test('a HEAD that moves back or is rewritten is reported', () => {
  const probe: GitProbe = { head: () => 'aaaaaaaa1111', commitsSince: () => [] }
  expect(gitState(probe, '/p', 'bbbbbbbb2222').commits).toEqual([
    'HEAD moved from bbbbbbbb to aaaaaaaa (reset, rebase or checkout)',
  ])
})

test('lines of the NEXT.md batch never start their own section nor vanish as `Now:`', async () => {
  const { buildChatSystemPrompt } = await import('./chat-context.ts')
  const base = { autoTaskInstruction: 'no tasks', now: new Date('2026-12-13T12:00:00Z') }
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
      },
    )
    expect(delta).toContain('## Batch in progress (NEXT.md)')
    expect(delta).toContain(b)
  }
})
