import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleApiGitChanges, handleApiGitDiff } from './git-changes.ts'

let root: string
function git(...args: string[]) {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}
function diff(path: string) {
  return handleApiGitDiff(
    new URL(`http://localhost/api/git/diff?path=${encodeURIComponent(path)}`),
    root,
  )
}
function write(path: string, text: string) {
  writeFileSync(join(root, path), text)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'git-changes-'))
  git('init')
  git('config', 'core.autocrlf', 'false')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
function commit() {
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'fixture')
}

describe('git changes', () => {
  test('working tree, staged, untracked, deleted and combined counts', async () => {
    write('modified.txt', 'before\n')
    write('deleted.txt', 'gone\n')
    commit()
    write('modified.txt', 'staged\n')
    git('add', 'modified.txt')
    write('modified.txt', 'after\nextra\n')
    write('added.txt', 'added\n')
    git('add', 'added.txt')
    write('new file.txt', 'one\ntwo')
    unlinkSync(join(root, 'deleted.txt'))
    const response = handleApiGitChanges(root)
    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data.branch).toBeTruthy()
    expect(data.files).toEqual([
      { path: 'added.txt', status: 'A', additions: 1, deletions: 0 },
      { path: 'deleted.txt', status: 'D', additions: 0, deletions: 1 },
      { path: 'modified.txt', status: 'M', additions: 2, deletions: 1 },
      { path: 'new file.txt', status: 'U', additions: 2, deletions: 0 },
    ])
    expect(await diff('modified.txt').json()).toMatchObject({
      patch: expect.stringContaining('+after'),
      original: 'before\n',
      modified: 'after\nextra\n',
    })
    expect(await diff('new file.txt').json()).toMatchObject({
      patch: expect.stringContaining('+two'),
      original: '',
      modified: 'one\ntwo',
    })
    expect(await diff('deleted.txt').json()).toMatchObject({
      patch: expect.stringContaining('-gone'),
      original: 'gone\n',
      modified: '',
    })
    expect(await diff('added.txt').json()).toMatchObject({
      patch: expect.stringContaining('+added'),
      original: '',
      modified: 'added\n',
    })
  })

  test('no HEAD lists staged and untracked files', async () => {
    write('staged.txt', 'staged\n')
    git('add', 'staged.txt')
    write('untracked.txt', 'new\n')
    expect((await handleApiGitChanges(root).json()).files).toEqual([
      { path: 'staged.txt', status: 'A', additions: 1, deletions: 0 },
      { path: 'untracked.txt', status: 'U', additions: 1, deletions: 0 },
    ])
    write('staged.txt', 'working\n')
    expect(await diff('staged.txt').json()).toMatchObject({
      patch: expect.stringContaining('+staged'),
      original: 'staged\n',
      modified: 'working\n',
    })
    expect(await diff('untracked.txt').json()).toMatchObject({
      original: '',
      modified: 'new\n',
    })
  })

  test.skipIf(process.platform === 'win32')(
    'no HEAD reads stage zero for the literal colon-prefixed path',
    async () => {
      write('demo.txt', 'other file\n')
      write('0:demo.txt', 'staged literal path\n')
      git('add', '--', 'demo.txt', './0:demo.txt')
      write('0:demo.txt', 'working literal path\n')
      expect(await diff('0:demo.txt').json()).toMatchObject({
        original: 'staged literal path\n',
        modified: 'working literal path\n',
      })
    },
  )

  test('rename uses destination and parses NUL numstat', async () => {
    write('old.txt', 'same\n'.repeat(20))
    commit()
    renameSync(join(root, 'old.txt'), join(root, 'new.txt'))
    write('new.txt', `${'same\n'.repeat(20)}extra\n`)
    git('add', '.')
    expect((await handleApiGitChanges(root).json()).files).toEqual([
      { path: 'new.txt', status: 'R', additions: 1, deletions: 0 },
    ])
  })

  test('binary, empty and large untracked files have zero counts', async () => {
    write('binary', 'before\0')
    commit()
    write('binary', 'after\0')
    write('new-binary', '\0abc')
    write('large', 'x'.repeat(1_000_001))
    write('empty', '')
    const data = await handleApiGitChanges(root).json()
    expect(data.files).toHaveLength(4)
    for (const file of data.files) {
      expect(file.additions).toBe(0)
      expect(file.deletions).toBe(0)
    }
    for (const path of ['binary', 'new-binary', 'large']) {
      expect(await diff(path).json()).toMatchObject({ original: null, modified: null })
    }
    expect((await diff('binary').json()).patch).toContain('Binary files')
  })

  test('falls back when only the original side exceeds the full diff limit', async () => {
    write('large.txt', 'a'.repeat(1_000_001))
    commit()
    write('large.txt', 'small\n')
    expect(await diff('large.txt').json()).toMatchObject({
      patch: expect.stringContaining('… diff truncated'),
      original: null,
      modified: null,
    })
  })

  test('does not read working tree paths outside the git diff domain', async () => {
    write('.gitignore', 'ignored.txt\n')
    write('ignored.txt', 'ignored fixture\n')
    expect(await diff('ignored.txt').json()).toMatchObject({
      patch: '',
      original: '',
      modified: '',
    })
  })

  test('rejects missing and outside paths', () => {
    expect(diff('../outside').status).toBe(403)
    expect(diff(`${root}-outside/file`).status).toBe(403)
    expect(diff('/etc/passwd').status).toBe(403)
    expect(diff('').status).toBe(400)
  })

  test('non git directory returns an empty list', async () => {
    rmSync(join(root, '.git'), { recursive: true, force: true })
    expect(await handleApiGitChanges(root).json()).toEqual({ branch: null, files: [] })
  })

  test('truncates patches over 200 KB', async () => {
    write('large.txt', 'line\n'.repeat(50_000))
    const data = await diff('large.txt').json()
    expect(data.patch).toEndWith('\n… diff truncated')
    expect(Buffer.byteLength(data.patch)).toBeLessThan(200_100)
  })
})

test('whitespace query filters tracked patch and numstat, preserving defaults and content changes', async () => {
  write('spaces.txt', 'hello world\n')
  write('content.txt', 'before\n')
  commit()
  write('spaces.txt', 'hello   world   \n')
  write('content.txt', 'after\n')
  const url = new URL('http://localhost/api/git/changes?ignoreWhitespace=1')
  expect((await diff('spaces.txt').json()).patch).toContain('-hello world')
  expect(
    (
      await handleApiGitDiff(
        new URL('http://localhost/api/git/diff?path=spaces.txt&ignoreWhitespace=1'),
        root,
      ).json()
    ).patch,
  ).toBe('')
  const normal = (await handleApiGitChanges(root).json()).files
  const ignored = (await handleApiGitChanges(root, url).json()).files
  expect(normal.find((file: { path: string }) => file.path === 'spaces.txt')).toMatchObject({
    additions: 1,
    deletions: 1,
  })
  expect(ignored.find((file: { path: string }) => file.path === 'spaces.txt')).toMatchObject({
    additions: 0,
    deletions: 0,
  })
  expect(ignored.find((file: { path: string }) => file.path === 'content.txt')).toMatchObject({
    additions: 1,
    deletions: 1,
  })
  write('untracked.txt', 'new content\n')
  expect(
    (
      await handleApiGitDiff(
        new URL('http://localhost/api/git/diff?path=untracked.txt&ignoreWhitespace=1'),
        root,
      ).json()
    ).patch,
  ).toContain('+new content')
})
