import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitPaths } from './commit-tasks-yaml.ts'

const dirs: string[] = []

afterEach(() => {
  // Restore diagnostics even if an assertion fails.
  errorSpy?.mockRestore()
  errorSpy = undefined
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

let errorSpy: ReturnType<typeof spyOn<typeof console, 'error'>> | undefined

function git(args: string[], cwd: string): void {
  const result = Bun.spawnSync(['git', ...args], { cwd })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-commit-tasks-'))
  dirs.push(dir)
  git(['init', '-q'], dir)
  appendFileSync(
    join(dir, '.git/config'),
    '\n[user]\n\tname = fixture\n\temail = fixture@example.invalid\n',
  )
  writeFileSync(join(dir, 'note.txt'), 'tasks: []\n')
  git(['add', 'note.txt'], dir)
  git(
    [
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'initial',
    ],
    dir,
  )
  return dir
}

describe('commitPaths diagnostics', () => {
  for (const operation of ['add', 'commit'] as const) {
    for (const method of ['commitPaths'] as const) {
      it(`${method} survives a transient index.lock during ${operation}`, async () => {
        const dir = fixture()
        const lock = join(dir, '.git/index.lock')
        const message = 'explicit change'
        writeFileSync(join(dir, 'note.txt'), 'tasks:\n  - id: changed\n')
        errorSpy = spyOn(console, 'error').mockImplementation(() => {})
        const spawnSync = Bun.spawnSync.bind(Bun)
        let remover: ReturnType<typeof Bun.spawn> | undefined
        let injected = false
        const holdLock = () => {
          injected = true
          writeFileSync(lock, 'external owner\n')
          remover = Bun.spawn(['sh', '-c', 'sleep 0.3; rm -- "$1"', 'lock-owner', lock])
        }
        if (operation === 'add') holdLock()
        // Inject exactly at the actual add/commit boundary; the independent
        // process can release its lock while the synchronous helper waits.
        const spawnSpy = spyOn(Bun, 'spawnSync').mockImplementation(((
          ...args: Parameters<typeof Bun.spawnSync>
        ) => {
          if (!injected && args[0]?.[0] === 'git' && args[0]?.[1] === operation) holdLock()
          return spawnSync(...args)
        }) as typeof Bun.spawnSync)
        try {
          expect(commitPaths(dir, ['note.txt'], message).ok).toBe(true)
        } finally {
          spawnSpy.mockRestore()
          if (remover) await remover.exited
        }
        expect(injected).toBe(true)
        const subject = spawnSync(['git', 'log', '-1', '--format=%s'], { cwd: dir })
        expect(subject.stdout.toString().trim()).toBe(message)
        expect(errorSpy).not.toHaveBeenCalled()
      })
    }
  }

  it('reports a persistent lock and leaves it intact', () => {
    const dir = fixture()
    const lock = join(dir, '.git/index.lock')
    writeFileSync(join(dir, 'note.txt'), 'tasks: changed\n')
    writeFileSync(lock, 'external owner\n')
    const start = performance.now()
    const result = commitPaths(dir, ['note.txt'], 'explicit commit')
    expect(result.ok).toBe(false)
    expect(result.stderr).toContain('index.lock')
    expect(performance.now() - start).toBeLessThan(5_000)
    expect(existsSync(lock)).toBe(true)
  })
})
