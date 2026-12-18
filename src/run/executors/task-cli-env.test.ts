import { afterEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { releaseTaskWriterLock, taskCliEnv } from './task-cli-env.ts'

const writerLock = join(homedir(), '.agent-method', 'hooks', 'writer-lock.js')
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function worktree(): string {
  const base = mkdtempSync(join(tmpdir(), 'task-cli-env-'))
  dirs.push(base)
  const main = join(base, 'main')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  execFileSync('git', ['init', '-q', main])
  writeFileSync(join(main, 'a.txt'), 'a')
  git(main, 'add', 'a.txt')
  git(main, 'commit', '-qm', 'a')
  git(main, 'worktree', 'add', '-q', join(base, 'wt'))
  return join(base, 'wt')
}

test.skipIf(!existsSync(writerLock))(
  'a lock held by another session fails with a clear reason',
  () => {
    const wt = worktree()
    execFileSync('node', [writerLock, 'claim', 'otra-sesion', wt], { cwd: wt, stdio: 'pipe' })
    expect(() => taskCliEnv('codex', wt)).toThrow(/Another session holds the writer lock/)
  },
)

test.skipIf(!existsSync(writerLock))('a free worktree gives the executor role and a token', () => {
  const env = taskCliEnv('codex', worktree())
  expect(env.ORCHESTOS_ROLE).toBe('executor')
  expect(env.AGENT_WRITER_TOKEN).toStartWith('orchestos-task:')
})

test.skipIf(!existsSync(writerLock))(
  'the task releases its own lock and leaves a foreign one',
  () => {
    const wt = worktree()
    taskCliEnv('codex', wt)
    const lock = execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
      cwd: wt,
      encoding: 'utf8',
    })
    const lockFile = join(lock.trim(), 'agent-writer.lock')
    expect(existsSync(lockFile)).toBe(true)
    releaseTaskWriterLock(wt)
    expect(existsSync(lockFile)).toBe(false)
    execFileSync('node', [writerLock, 'claim', 'otra-sesion', wt], { cwd: wt, stdio: 'pipe' })
    releaseTaskWriterLock(wt)
    expect(existsSync(lockFile)).toBe(true)
    // Un candado de tarea que este proceso no tomó (otra corrida) tampoco se toca.
    execFileSync('node', [writerLock, 'release', wt], { cwd: wt, stdio: 'pipe' })
    execFileSync('node', [writerLock, 'claim', 'orchestos-task:otra', wt], {
      cwd: wt,
      stdio: 'pipe',
    })
    releaseTaskWriterLock(wt)
    expect(existsSync(lockFile)).toBe(true)
  },
)
