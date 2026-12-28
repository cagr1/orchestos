import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureGitForEmptyProject } from './auto-git-init.ts'

const roots: string[] = []

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-auto-git-'))
  roots.push(root)
  return root
}

function runGit(
  root: string,
  args: string[],
  env: Record<string, string | undefined> = process.env,
): string {
  const result = Bun.spawnSync(['git', ...args], {
    cwd: root,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
    stdin: 'ignore',
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

const identity = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('ensureGitForEmptyProject', () => {
  test('initializes a project containing only OrchestOS files and commits them', () => {
    const root = makeRoot()
    mkdirSync(join(root, '.orchestos'))
    writeFileSync(join(root, '.orchestos', 'x'), 'runtime')
    writeFileSync(join(root, 'orchestos.config.yaml'), 'project: test\n')

    expect(ensureGitForEmptyProject(root, identity)).toBe(true)
    expect(existsSync(join(root, '.git'))).toBe(true)
    expect(runGit(root, ['rev-parse', 'HEAD'], identity)).not.toBe('')
    expect(runGit(root, ['ls-files'], identity).split('\n')).toContain('orchestos.config.yaml')
  })

  test('initializes an empty folder', () => {
    const root = makeRoot()
    expect(ensureGitForEmptyProject(root, identity)).toBe(true)
    expect(runGit(root, ['rev-parse', 'HEAD'], identity)).not.toBe('')
  })

  test('leaves a project with user files untouched', () => {
    const root = makeRoot()
    writeFileSync(join(root, 'index.html'), '<html></html>')
    expect(ensureGitForEmptyProject(root, identity)).toBe(false)
    expect(existsSync(join(root, '.git'))).toBe(false)
  })

  test('does not create a commit in an existing repository', () => {
    const root = makeRoot()
    runGit(root, ['init'], identity)
    runGit(
      root,
      [
        '-c',
        'user.name=Test User',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-m',
        'Existing',
      ],
      identity,
    )
    const before = runGit(root, ['rev-list', '--count', 'HEAD'], identity)
    expect(ensureGitForEmptyProject(root, identity)).toBe(true)
    expect(runGit(root, ['rev-list', '--count', 'HEAD'], identity)).toBe(before)
  })

  test('returns false when commit identity is unavailable', () => {
    const root = makeRoot()
    const home = mkdtempSync(join(tmpdir(), 'orchestos-empty-home-'))
    roots.push(home)
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          ![
            'GIT_AUTHOR_NAME',
            'GIT_AUTHOR_EMAIL',
            'GIT_COMMITTER_NAME',
            'GIT_COMMITTER_EMAIL',
          ].includes(key),
      ),
    ) as Record<string, string | undefined>
    Object.assign(env, {
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      HOME: home,
      GIT_AUTHOR_NAME: '',
      GIT_AUTHOR_EMAIL: '',
      GIT_COMMITTER_NAME: '',
      GIT_COMMITTER_EMAIL: '',
      EMAIL: '',
    })
    expect(ensureGitForEmptyProject(root, env)).toBe(false)
    // CUPO.1.8: the failed attempt left `.git` behind; asking again is still not a usable repo.
    expect(existsSync(join(root, '.git'))).toBe(true)
    expect(ensureGitForEmptyProject(root, env)).toBe(false)
    expect(ensureGitForEmptyProject(root, identity)).toBe(true)
    expect(runGit(root, ['rev-parse', 'HEAD'], identity)).not.toBe('')
  })

  test('CUPO.1.8 — a repo without commits that already has user files is left to the user', () => {
    const root = makeRoot()
    runGit(root, ['init'], identity)
    writeFileSync(join(root, 'mine.txt'), 'mine')
    expect(ensureGitForEmptyProject(root, identity)).toBe(false)
    expect(runGit(root, ['status', '--porcelain'], identity)).toBe('?? mine.txt')
    runGit(root, ['add', 'mine.txt'], identity)
    rmSync(join(root, 'mine.txt'))
    expect(ensureGitForEmptyProject(root, identity)).toBe(false)
    expect(runGit(root, ['show', ':mine.txt'], identity)).toBe('mine')
  })
})
