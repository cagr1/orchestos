import { afterEach, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Commit, EscapeRecord } from './method-escapes.ts'
import {
  attributeEscapes,
  buildReport,
  type ClosureDate,
  formatReport,
  parseClosures,
  type Run,
  redelegationsByMonth,
  unclassifiedFixes,
} from './method-report.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const closures: ClosureDate[] = [
  { id: 'A.1', date: '2026-11-01T00:00:00Z', sha: 'c1' },
  { id: 'A.2', date: '2026-11-01T00:00:00Z', sha: 'c2' },
]
const commit = (sha: string, date: string, subject = 'fix: x', body = ''): Commit => ({
  sha,
  date: `${date}T00:00:00Z`,
  subject,
  body,
})
const record = (sha: string, kind: EscapeRecord['escape'], item: string | null) => ({
  sha,
  escape: kind,
  item,
  found: 'agente',
  why: 'w',
})

it('counts a moved item once, at its first closure', () => {
  const log =
    '\0aaa 2026-11-02T00:00:00Z\n+- [x] **A.1 — t**\n\0bbb 2026-12-02T00:00:00Z\n+  - [x] **A.1 — t**\n'
  expect(parseClosures(log)).toEqual([{ id: 'A.1', date: '2026-11-02T00:00:00Z', sha: 'aaa' }])
})

it('counts an item once, applies the 14 day limit and never sums doubts', () => {
  const result = attributeEscapes(
    closures,
    [
      record('f1', 'si', 'A.1'),
      record('f2', 'si', 'A.1'),
      record('f3', 'si', 'A.2'),
      record('f4', 'duda', 'A.2'),
      record('f5', 'si', 'Z.9'),
    ],
    [
      commit('f1', '2026-11-15'),
      commit('f2', '2026-11-20'),
      commit('f3', '2026-11-16'),
      commit('f4', '2026-11-03'),
      commit('f5', '2026-11-03'),
    ],
    '2026-11',
  )
  expect(result.cases.map(({ item, sha }) => [item, sha])).toEqual([
    ['A.1', 'f1'],
    ['A.2', 'f3'],
  ])
  expect([...result.within14]).toEqual(['A.1'])
  expect(result.unattributed.map(({ sha }) => sha)).toEqual(['f4', 'f5'])
})

it('does not count a fix made before the item closed', () => {
  const result = attributeEscapes(
    closures,
    [record('f1', 'si', 'A.1')],
    [commit('f1', '2026-10-31')],
    '2026-10',
  )
  expect(result.cases).toEqual([])
  expect(result.unattributed.map(({ sha }) => sha)).toEqual(['f1'])
})

it('lets the commit trailer win over the jsonl', () => {
  const body = 'Reabre: A.2\nEncontrado por: CI\n'
  const result = attributeEscapes(
    closures,
    [record('f1', 'no', null)],
    [commit('f1aaaaaaaa', '2026-11-03', 'fix: y', body)],
    '2026-11',
  )
  expect(result.cases).toMatchObject([{ item: 'A.2', found: 'CI' }])
})

it('lists unclassified fixes', () => {
  const commits = [
    commit('a1', '2026-11-03'),
    commit('a2', '2026-11-03', 'fix(x): y', 'Reabre: no\n'),
    commit('a3', '2026-11-03', 'feat: y'),
    commit('a4', '2026-11-03', 'Revert "y"'),
    commit('a5', '2026-10-03'),
  ]
  expect(unclassifiedFixes([], commits, '2026-11')).toEqual(['a1', 'a4'])
})

it('counts repeated specs for executor roles of this repo', () => {
  const line = (role: string, spec: string, repo = '/x/orchestos') =>
    JSON.stringify({ at: '2026-11-03T00:00:00Z', role, spec, repo })
  const log = [
    line('criterio', 'A.md'),
    line('criterio-alt', '/tmp/A-r2.md'),
    line('mecanico', 'B.md'),
    line('qa', 'B.md'),
    line('mecanico', 'B.md', '/x/otro'),
  ].join('\n')
  expect(redelegationsByMonth(log).get('2026-11')).toEqual({ specs: 2, repeated: 1 })
})

it('reports missing gh and log as no data, and classifies product closures', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-method-report-'))
  roots.push(root)
  const env = {
    ...process.env,
    GIT_COMMITTER_DATE: '2026-12-24T12:00:00Z',
    GIT_AUTHOR_DATE: '2026-12-24T12:00:00Z',
  }
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      { cwd: root, env, stdio: 'pipe', encoding: 'utf8' },
    )
  const save = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  git('init')
  save('PLAN.md', '- [ ] **F.1 — Item.**\n')
  git('add', '-A')
  git('commit', '-m', 'base')
  save('PLAN.md', '# Plan\n')
  save('docs/done/bloque-F.md', '- [x] **F.1 — Item.**\n  `docs/done/evidence/F.json`\n')
  save('docs/done/evidence/F.json', '{"producedBy":"gate:evidence","exitCode":0}\n')
  save('src/a.ts', 'export const a = 1\n')
  git('add', '-A')
  git('commit', '-m', 'close')
  // Reabierto y cerrado otra vez, ahora sin evidencia.
  save('PLAN.md', '- [ ] **F.1 — Item.**\n')
  save('docs/done/bloque-F.md', '')
  git('add', '-A')
  git('commit', '-m', 'reopen')
  save('PLAN.md', '# Plan\n')
  save('docs/done/bloque-F.md', '- [x] **F.1 — Item.**\n')
  save('src/a.ts', 'export const a = 2\n')
  git('add', '-A')
  git('commit', '-m', 'close again')
  const run: Run = async (args) => {
    if (args[0] === 'gh') throw new Error('gh not found')
    const result = Bun.spawnSync(args, { cwd: root, stdout: 'pipe', stderr: 'pipe' })
    return {
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }
  const report = await buildReport({
    run,
    since: '2026-12',
    now: new Date('2026-12-25T00:00:00Z'),
    escapes: '',
    delegateLog: null,
  })
  expect(report.months).toMatchObject([
    { month: '2026-12', partial: true, closures: 1, ciRed: null, redelegations: null },
  ])
  expect(report.productClosures.map(({ item, status }) => `${item} ${status}`).sort()).toEqual([
    'F.1 sin evidencia',
    'F.1 visto',
  ])
  expect(formatReport(report)).toContain(
    '| 2026-12 parcial | 1 | 0 (0) | 0 (0) | 0 | sin dato | sin dato |',
  )
})
