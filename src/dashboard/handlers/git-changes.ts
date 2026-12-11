import { lstatSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { realPathWithin } from '../../run/path-policy.ts'
import { errorResponse, jsonResponse } from '../http.ts'

const MAX_DIFF_FILE_BYTES = 1_000_000

function git(root: string, args: string[]) {
  return Bun.spawnSync(['git', ...args], {
    cwd: root,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdout: 'pipe',
    stderr: 'ignore',
  })
}

function untrackedLines(root: string, path: string): number {
  try {
    const target = resolve(root, path)
    if (!realPathWithin(root, target) || statSync(target).size > MAX_DIFF_FILE_BYTES) return 0
    const data = readFileSync(target)
    if (data.includes(0) || !data.length) return 0
    const text = data.toString('utf8')
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  } catch {
    return 0
  }
}

export function handleApiGitChanges(root: string, url?: URL): Response {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (status.exitCode !== 0) return jsonResponse({ branch: null, files: [] })
  const branch =
    git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.toString().trim() || null
  const hasHead = git(root, ['rev-parse', '--verify', 'HEAD']).exitCode === 0
  const records = git(root, [
    'diff',
    ...(url?.searchParams.get('ignoreWhitespace') === '1' ? ['-w'] : []),
    ...(hasHead ? ['HEAD'] : ['--cached']),
    '--numstat',
    '-z',
  ])
    .stdout.toString()
    .split('\0')
  const counts = new Map<string, { additions: number; deletions: number }>()
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (!record) continue
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(record)
    if (!match) continue
    let path = match[3]!
    if (!path) {
      i++ // rename source
      path = records[++i] || ''
    }
    counts.set(path, { additions: Number(match[1]) || 0, deletions: Number(match[2]) || 0 })
  }
  const entries = status.stdout.toString().split('\0')
  const files = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (!entry) continue
    const code = entry.slice(0, 2)
    const path = entry.slice(3)
    if (code.includes('R') || code.includes('C')) i++ // porcelain -z lists destination first
    const state =
      code === '??'
        ? 'U'
        : code.includes('U') || code === 'AA' || code === 'DD'
          ? 'M'
          : code.includes('R')
            ? 'R'
            : code.includes('D')
              ? 'D'
              : code.includes('A')
                ? 'A'
                : 'M'
    files.push({
      path,
      status: state,
      ...(state === 'U'
        ? { additions: untrackedLines(root, path), deletions: 0 }
        : counts.get(path) || { additions: 0, deletions: 0 }),
    })
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  return jsonResponse({ branch, files })
}

function diffText(data: Buffer): string | null {
  return data.length > MAX_DIFF_FILE_BYTES || data.includes(0) ? null : data.toString('utf8')
}

function gitDiffText(root: string, object: string): string | null | undefined {
  const size = git(root, ['cat-file', '-s', object])
  if (size.exitCode !== 0) return undefined
  if (Number(size.stdout.toString()) > MAX_DIFF_FILE_BYTES) return null
  const result = git(root, ['show', object])
  return result.exitCode === 0 ? diffText(result.stdout) : null
}

function workingDiffText(target: string): string | null {
  try {
    const stat = lstatSync(target)
    if (!stat.isFile() || stat.size > MAX_DIFF_FILE_BYTES) return null
    return diffText(readFileSync(target))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? '' : null
  }
}

export function handleApiGitDiff(url: URL, root: string): Response {
  const path = url.searchParams.get('path')
  if (!path) return errorResponse('Missing path', 400)
  const target = resolve(root, path)
  if (!realPathWithin(root, target)) return errorResponse('Invalid path', 403)
  const gitPath = relative(root, target).split(sep).join('/')
  const untracked = git(root, [
    '--literal-pathspecs',
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    gitPath,
  ])
    .stdout.toString()
    .split('\0')
    .includes(gitPath)
  const hasHead = git(root, ['rev-parse', '--verify', 'HEAD']).exitCode === 0
  const whitespace = url.searchParams.get('ignoreWhitespace') === '1' ? ['-w'] : []
  const result = git(
    root,
    untracked
      ? ['diff', ...whitespace, '--no-index', '--', '/dev/null', path]
      : ['diff', ...whitespace, ...(hasHead ? ['HEAD'] : ['--cached']), '--', path],
  )
  const patch =
    result.stdout.length > 200_000
      ? `${result.stdout.subarray(0, 200_000).toString('utf8')}\n… diff truncated`
      : result.stdout.toString()
  const original = untracked
    ? undefined
    : gitDiffText(root, `${hasHead ? 'HEAD:' : ':0:'}${gitPath}`)
  const inDiff =
    original !== undefined ||
    untracked ||
    git(root, ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', gitPath]).exitCode === 0
  const modified = inDiff ? workingDiffText(target) : ''
  return original === null || modified === null
    ? jsonResponse({ path, patch, original: null, modified: null })
    : jsonResponse({ path, patch, original: original ?? '', modified })
}
