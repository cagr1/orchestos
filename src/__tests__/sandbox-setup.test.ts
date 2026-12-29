import { describe, expect, it, spyOn } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { worktreeForkPoint } from '../run/executors/worktree-diff.ts'
import {
  createWorktree,
  git,
  MergeConflictError,
  mergeWorktreeBack,
  openWorktree,
  resolveSetupShell,
  type SetupShellProbe,
  type Worktree,
} from '../run/sandbox.ts'

function fixture(withSpaces = false) {
  const prefix = withSpaces ? 'orchestos setup-' : 'orchestos-setup-'
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  git(['init', '-b', 'main'], root)
  writeFileSync(join(root, 'README.md'), 'main\n')
  git(['add', '.'], root)
  const commit = git(
    [
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-m',
      'fixture',
    ],
    root,
  )
  expect(commit.exitCode, commit.stderr).toBe(0)
  return root
}

describe('NORTE.2.8 working tree snapshot', () => {
  function snapshotFixture() {
    const root = fixture()
    git(['config', 'user.name', 'fixture'], root)
    git(['config', 'user.email', 'fixture@example.invalid'], root)
    return root
  }

  it('copies staged, unstaged and untracked content without changing the user index or HEAD', () => {
    const root = snapshotFixture()
    let worktree: Worktree | undefined
    try {
      writeFileSync(join(root, 'README.md'), 'staged\n')
      git(['add', 'README.md'], root)
      writeFileSync(join(root, 'README.md'), 'Dev\n')
      writeFileSync(join(root, 'new.txt'), 'untracked\n')
      mkdirSync(join(root, '.orchestos'), { recursive: true })
      writeFileSync(join(root, '.orchestos', 'runtime.txt'), 'private\n')
      const head = git(['rev-parse', 'HEAD'], root).stdout
      const index = readFileSync(join(root, '.git', 'index'))
      const status = git(['status', '--porcelain', '-z'], root).stdout
      worktree = createWorktree('snapshot', 'main', root)
      expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toBe('Dev\n')
      expect(readFileSync(join(worktree.path, 'new.txt'), 'utf8')).toBe('untracked\n')
      expect(existsSync(join(worktree.path, '.orchestos', 'runtime.txt'))).toBe(false)
      expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(head)
      expect(readFileSync(join(root, '.git', 'index'))).toEqual(index)
      expect(git(['status', '--porcelain', '-z'], root).stdout).toBe(status)
      expect(worktree.snapshot).toBe(true)
      expect(openWorktree(root, worktree.path, worktree.branch)?.snapshot).toBe(true)
      expect(git(['diff', worktreeForkPoint(worktree.path)!, 'HEAD'], worktree.path).stdout).toBe(
        '',
      )
    } finally {
      worktree?.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('snapshots a project that already ignores .orchestos/ (Prueba6, git 2.50)', () => {
    const root = snapshotFixture()
    let worktree: Worktree | undefined
    try {
      writeFileSync(join(root, '.gitignore'), '.orchestos/\n')
      writeFileSync(join(root, 'new.txt'), 'untracked\n')
      mkdirSync(join(root, '.orchestos'), { recursive: true })
      writeFileSync(join(root, '.orchestos', 'runtime.txt'), 'private\n')
      worktree = createWorktree('snapshot-ignored', 'main', root)
      expect(readFileSync(join(worktree.path, 'new.txt'), 'utf8')).toBe('untracked\n')
      expect(existsSync(join(worktree.path, '.orchestos', 'runtime.txt'))).toBe(false)
    } finally {
      worktree?.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })

  for (const strategy of ['commit', 'squash'] as const) {
    it(`applies ${strategy} task changes without committing or disturbing Dev changes`, () => {
      const root = snapshotFixture()
      let worktree: Worktree | undefined
      try {
        writeFileSync(join(root, 'README.md'), 'Dev\n')
        writeFileSync(join(root, 'new.txt'), 'untracked\n')
        const head = git(['rev-parse', 'HEAD'], root).stdout
        const index = readFileSync(join(root, '.git', 'index'))
        worktree = createWorktree('snapshot-apply', 'main', root)
        writeFileSync(join(worktree.path, 'task.txt'), 'task\n')
        writeFileSync(join(worktree.path, 'README.md'), 'undeclared\n')
        expect(mergeWorktreeBack(worktree, strategy, 'task', ['task.txt'])).toBeNull()
        expect(worktree.mergedBaseSha).toBeUndefined()
        expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('Dev\n')
        expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('untracked\n')
        expect(readFileSync(join(root, 'task.txt'), 'utf8')).toBe('task\n')
        expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(head)
        expect(readFileSync(join(root, '.git', 'index'))).toEqual(index)
        expect(
          existsSync(join(root, '.orchestos', 'attempts', worktree.branch, 'excluded.patch')),
        ).toBe(true)
      } finally {
        if (worktree && existsSync(worktree.path)) worktree.cleanup()
        rmSync(root, { recursive: true, force: true })
      }
    })
  }

  it('preserves both edits and the task worktree on a conflict after the snapshot', () => {
    const root = snapshotFixture()
    let worktree: Worktree | undefined
    try {
      writeFileSync(join(root, 'README.md'), 'Dev\n')
      worktree = createWorktree('snapshot-conflict', 'main', root)
      writeFileSync(join(worktree.path, 'README.md'), 'task\n')
      writeFileSync(join(root, 'README.md'), 'user later\n')
      const head = git(['rev-parse', 'HEAD'], root).stdout
      expect(() => mergeWorktreeBack(worktree!, 'commit', 'task', ['README.md'])).toThrow(
        MergeConflictError,
      )
      const content = readFileSync(join(root, 'README.md'), 'utf8')
      expect(content).toContain('<<<<<<<')
      expect(content).toContain('user later')
      expect(content).toContain('task')
      expect(existsSync(worktree.path)).toBe(true)
      expect(openWorktree(root, worktree.path, worktree.branch)?.snapshot).toBe(true)
      expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(head)
    } finally {
      worktree?.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('applies onto an advanced user branch without moving it again', () => {
    const root = snapshotFixture()
    let worktree: Worktree | undefined
    try {
      writeFileSync(join(root, 'README.md'), 'Dev\n')
      worktree = createWorktree('snapshot-advanced', 'main', root)
      writeFileSync(join(worktree.path, 'README.md'), 'task\n')
      writeFileSync(join(root, 'later.txt'), 'later\n')
      git(['add', 'later.txt'], root)
      expect(git(['commit', '-m', 'user advanced'], root).exitCode).toBe(0)
      const head = git(['rev-parse', 'HEAD'], root).stdout
      expect(mergeWorktreeBack(worktree, 'commit', 'task', ['README.md'])).toBeNull()
      expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('task\n')
      expect(readFileSync(join(root, 'later.txt'), 'utf8')).toBe('later\n')
      expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(head)
    } finally {
      if (worktree && existsSync(worktree.path)) worktree.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps fast-forward merging for a clean tree', () => {
    const root = snapshotFixture()
    let worktree: Worktree | undefined
    try {
      const head = git(['rev-parse', 'HEAD'], root).stdout
      worktree = createWorktree('snapshot-clean', 'main', root)
      expect(worktree.snapshot ?? false).toBe(false)
      writeFileSync(join(worktree.path, 'README.md'), 'task\n')
      const merged = mergeWorktreeBack(worktree, 'commit', 'task', ['README.md'])
      expect(merged).toBe(git(['rev-parse', 'HEAD'], root).stdout)
      expect(merged).not.toBe(head)
      expect(git(['status', '--porcelain'], root).stdout).toBe('')
    } finally {
      if (worktree && existsSync(worktree.path)) worktree.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('worktree setup script', () => {
  it('runs in the worktree with both root variables and tolerates unavailable symlinks on Windows', () => {
    const root = fixture(true)
    mkdirSync(join(root, 'node_modules'))
    let worktree
    try {
      worktree = createWorktree(
        'setup',
        'main',
        root,
        `${process.platform === 'win32' ? ':' : 'test -L node_modules'} && test "$PWD" = "$(cd "$ORCHESTOS_WORKTREE" && pwd)" && cp README.md .setup-copy && printf "%s" "$ORCHESTOS_PROJECT_ROOT" > .setup-ran`,
      )
      expect(readFileSync(join(worktree.path, '.setup-ran'), 'utf8')).toBe(root)
      expect(readFileSync(join(worktree.path, '.setup-copy'), 'utf8')).toBe(
        readFileSync(join(worktree.path, 'README.md'), 'utf8'),
      )
      expect(existsSync(join(root, '.setup-ran'))).toBe(false)
    } finally {
      worktree?.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reports the last 20 output lines in order and removes the worktree and branch', () => {
    const root = fixture()
    try {
      expect(() =>
        createWorktree(
          'setup-fail',
          'main',
          root,
          'echo FIRST; i=1; while [ "$i" -le 25 ]; do echo "line-$i"; i=$((i+1)); done; echo STDERR >&2; exit 3',
        ),
      ).toThrow(/exit 3/)
      expect(readdirSync(join(root, '.orchestos', 'worktrees'))).toEqual(['.gitignore'])
      expect(git(['branch', '--list', 'orchestos/*'], root).stdout).toBe('')
      try {
        createWorktree(
          'setup-output',
          'main',
          root,
          'echo FIRST; i=1; while [ "$i" -le 25 ]; do echo "line-$i"; i=$((i+1)); done; echo STDERR >&2; exit 3',
        )
        throw new Error('setup should have failed')
      } catch (error) {
        expect(String(error)).toContain('line-25\nSTDERR')
        expect(String(error)).not.toContain('FIRST')
        expect(String(error)).not.toContain('\nline-6\n')
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('enforces the ten-minute timeout and cleans up after termination', () => {
    const root = fixture()
    const spawn = Bun.spawnSync.bind(Bun)
    // Shorten only the script timeout; still exercise a real shell termination.
    const probe = spyOn(Bun, 'spawnSync').mockImplementation(((
      args: string[],
      options: Record<string, unknown>,
    ) => {
      if (args[1] === '-c') {
        expect(options.timeout).toBe(600_000)
        expect(options.killSignal).toBe('SIGKILL')
        return spawn(args, { ...options, timeout: process.platform === 'win32' ? 500 : 30 })
      }
      return spawn(args, options)
    }) as typeof Bun.spawnSync)
    try {
      expect(() =>
        createWorktree('setup-timeout', 'main', root, 'echo TIMEOUT-MARKER; while :; do :; done'),
      ).toThrow(/timeout after 10 minutes[\s\S]*TIMEOUT-MARKER/)
      expect(readdirSync(join(root, '.orchestos', 'worktrees'))).toEqual(['.gitignore'])
      expect(git(['branch', '--list', 'orchestos/*'], root).stdout).toBe('')
    } finally {
      probe.mockRestore()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('setup shell resolution', () => {
  it('keeps the POSIX shell contract', () => {
    const probe: SetupShellProbe = {
      findShell: () => null,
      gitExecPath: () => null,
      exists: () => false,
    }
    expect(resolveSetupShell('.', probe, 'linux')).toBe('sh')
  })

  it('prefers an absolute sh.exe from PATH on Windows', () => {
    const shell = 'C:\\Program Files\\Git\\usr\\bin\\sh.exe'
    const probe: SetupShellProbe = {
      findShell: () => shell,
      gitExecPath: () => {
        throw new Error('Git fallback should not run')
      },
      exists: (path) => path === shell,
    }
    expect(resolveSetupShell('.', probe, 'win32')).toBe(shell)
  })

  it('resolves Git for Windows sh.exe from git --exec-path without host PATH', () => {
    const shell = 'C:\\Program Files\\Git\\usr\\bin\\sh.exe'
    const probe: SetupShellProbe = {
      findShell: () => null,
      gitExecPath: () => 'C:\\Program Files\\Git\\mingw64\\libexec\\git-core',
      exists: (path) => path === shell,
    }
    expect(resolveSetupShell('.', probe, 'win32')).toBe(shell)
  })

  it('rejects a relative git --exec-path result', () => {
    const probe: SetupShellProbe = {
      findShell: () => null,
      gitExecPath: () => 'mingw64/libexec/git-core',
      exists: () => true,
    }
    expect(() => resolveSetupShell('.', probe, 'win32')).toThrow(/Add sh\.exe.*PATH/)
  })

  it('rejects a PATH shell that is not an executable', () => {
    const probe: SetupShellProbe = {
      findShell: () => 'C:\\Program Files\\Git\\usr\\bin\\sh.cmd',
      gitExecPath: () => 'relative/git-core',
      exists: () => true,
    }
    expect(() => resolveSetupShell('.', probe, 'win32')).toThrow(/Add sh\.exe.*PATH/)
  })

  it('fails with an actionable message when Windows has no shell', () => {
    const probe: SetupShellProbe = {
      findShell: () => null,
      gitExecPath: () => null,
      exists: () => false,
    }
    expect(() => resolveSetupShell('.', probe, 'win32')).toThrow(/Add sh\.exe.*PATH/)
  })
})

describe('merge back preserves the user checkout', () => {
  for (const strategy of ['commit', 'squash'] as const) {
    it(`${strategy}: advances after a resolved merge when the base advances again`, () => {
      const root = fixture()
      git(['config', 'user.name', 'fixture'], root)
      git(['config', 'user.email', 'fixture@example.invalid'], root)
      git(['branch', 'develop'], root)
      const worktree = createWorktree('merge-conflict-again', 'develop', root)
      const commit = (cwd: string, message: string) => {
        const result = git(
          [
            '-c',
            'user.name=fixture',
            '-c',
            'user.email=fixture@example.invalid',
            'commit',
            '-m',
            message,
          ],
          cwd,
        )
        expect(result.exitCode, result.stderr).toBe(0)
      }
      try {
        writeFileSync(join(worktree.path, 'README.md'), 'task\n')
        writeFileSync(join(root, 'README.md'), 'base advanced\n')
        expect(git(['add', 'README.md'], root).exitCode).toBe(0)
        commit(root, 'base advanced')
        expect(git(['branch', '-f', 'develop', 'main'], root).exitCode).toBe(0)
        expect(() => mergeWorktreeBack(worktree, strategy, 'task', ['README.md'])).toThrow(
          MergeConflictError,
        )
        writeFileSync(join(worktree.path, 'README.md'), 'base advanced\ntask\n')
        expect(git(['add', 'README.md'], worktree.path).exitCode).toBe(0)
        commit(worktree.path, 'resolved merge')
        expect(
          git(['rev-list', '--parents', '-n', '1', 'HEAD'], worktree.path).stdout.split(' '),
        ).toHaveLength(3)

        writeFileSync(resolve(root, 'tasks.yaml'), 'another task\n')
        expect(git(['add', 'tasks.yaml'], root).exitCode).toBe(0)
        commit(root, 'another task launched')
        expect(git(['branch', '-f', 'develop', 'main'], root).exitCode).toBe(0)
        const base = git(['rev-parse', 'develop'], root).stdout
        const merged = mergeWorktreeBack(worktree, strategy, 'resolved task', ['README.md'])
        expect(merged).toBe(git(['rev-parse', 'develop'], root).stdout)
        expect(git(['merge-base', '--is-ancestor', base, 'develop'], root).exitCode).toBe(0)
        expect(git(['show', 'develop:README.md'], root).stdout).toBe('base advanced\ntask')
        expect(git(['show', 'develop:tasks.yaml'], root).stdout).toBe('another task')
        expect(git(['rev-parse', 'main'], root).stdout).toBe(base)
        expect(existsSync(worktree.path)).toBe(false)
      } finally {
        if (existsSync(worktree.path)) worktree.cleanup()
        rmSync(root, { recursive: true, force: true })
      }
    })
  }

  for (const strategy of ['commit', 'squash'] as const) {
    it(`${strategy}: preserves conflicts for the agent and merges the resolved retry`, () => {
      const root = fixture()
      git(['config', 'user.name', 'fixture'], root)
      git(['config', 'user.email', 'fixture@example.invalid'], root)
      git(['branch', 'develop'], root)
      const worktree = createWorktree('merge-conflict', 'develop', root)
      try {
        writeFileSync(join(worktree.path, 'README.md'), 'task\n')
        writeFileSync(join(root, 'README.md'), 'base advanced\n')
        writeFileSync(join(root, 'base-only.txt'), 'keep base\n')
        expect(git(['add', 'README.md', 'base-only.txt'], root).exitCode).toBe(0)
        expect(
          git(
            [
              '-c',
              'user.name=fixture',
              '-c',
              'user.email=fixture@example.invalid',
              'commit',
              '-m',
              'base advanced',
            ],
            root,
          ).exitCode,
        ).toBe(0)
        git(['branch', '-f', 'develop', 'main'], root)
        const base = git(['rev-parse', 'develop'], root).stdout
        let conflict: unknown
        try {
          mergeWorktreeBack(worktree, strategy, 'conflicting task', ['README.md'])
        } catch (error) {
          conflict = error
        }
        expect(conflict).toBeInstanceOf(MergeConflictError)
        expect((conflict as MergeConflictError).files).toEqual(['README.md'])
        expect((conflict as MergeConflictError).baseBranch).toBe('develop')
        expect((conflict as Error).message).toContain('no uses git')
        const gitDir = git(['rev-parse', '--absolute-git-dir'], worktree.path).stdout
        expect(existsSync(join(gitDir, 'rebase-merge'))).toBe(false)
        expect(existsSync(join(gitDir, 'rebase-apply'))).toBe(false)
        expect(existsSync(join(gitDir, 'MERGE_HEAD'))).toBe(true)
        expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toContain('<<<<<<< ')
        expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toContain('>>>>>>> ')
        const reopened = openWorktree(root, worktree.path, worktree.branch, 'develop')!
        expect(reopened).not.toBeNull()
        writeFileSync(join(reopened.path, 'README.md'), 'base advanced\ntask\n')
        const merged = mergeWorktreeBack(reopened, strategy, 'resolved task', ['README.md'])
        expect(merged).toBe(git(['rev-parse', 'develop'], root).stdout)
        expect(git(['merge-base', '--is-ancestor', base, 'develop'], root).exitCode).toBe(0)
        expect(git(['show', 'develop:README.md'], root).stdout).toBe('base advanced\ntask')
        expect(git(['show', 'develop:base-only.txt'], root).stdout).toBe('keep base')
        expect(git(['rev-parse', 'main'], root).stdout).toBe(base)
        expect(existsSync(worktree.path)).toBe(false)
        if (strategy === 'commit')
          expect(
            git(['rev-list', '--parents', '-n', '1', 'develop'], root).stdout.split(' '),
          ).toHaveLength(3)
      } finally {
        if (existsSync(worktree.path)) worktree.cleanup()
        rmSync(root, { recursive: true, force: true })
      }
    })
  }

  for (const strategy of ['commit', 'squash'] as const) {
    for (const checkedOut of [true, false]) {
      it(`${strategy}, base ${checkedOut ? 'checked out' : 'not checked out'}`, () => {
        const root = fixture()
        // Production makes commits: identity belongs only to this disposable repository.
        git(['config', 'user.name', 'fixture'], root)
        git(['config', 'user.email', 'fixture@example.invalid'], root)
        git(['branch', 'develop'], root)
        if (checkedOut) git(['checkout', 'develop'], root)
        const mainBefore = git(['rev-parse', 'main'], root).stdout
        const headBefore = git(['rev-parse', 'HEAD'], root).stdout
        const baseBefore = git(['rev-parse', 'develop'], root).stdout
        const worktree = createWorktree('merge-settings', 'develop', root)
        try {
          writeFileSync(join(worktree.path, 'first.txt'), 'first')
          git(['add', 'first.txt'], worktree.path)
          expect(git(['commit', '-m', 'first'], worktree.path).exitCode).toBe(0)
          writeFileSync(join(worktree.path, 'second.txt'), 'second')
          const merged = mergeWorktreeBack(worktree, strategy, 'settings fixture', [
            'first.txt',
            'second.txt',
          ])
          expect(merged).toBe(git(['rev-parse', 'develop'], root).stdout)
          expect(worktree.mergedBaseSha).toBe(baseBefore)
          expect(git(['show', 'develop:first.txt'], root).stdout).toBe('first')
          expect(git(['show', 'develop:second.txt'], root).stdout).toBe('second')
          expect(git(['rev-parse', 'main'], root).stdout).toBe(mainBefore)
          expect(git(['branch', '--show-current'], root).stdout).toBe(
            checkedOut ? 'develop' : 'main',
          )
          if (!checkedOut) expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(headBefore)
          expect(git(['rev-list', '--count', `${baseBefore}..develop`], root).stdout).toBe(
            strategy === 'squash' ? '1' : '2',
          )
          expect(existsSync(worktree.path)).toBe(false)
          if (!checkedOut) {
            expect(existsSync(join(root, 'first.txt'))).toBe(false)
            expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('main\n')
          }
        } finally {
          if (existsSync(worktree.path)) worktree.cleanup()
          rmSync(root, { recursive: true, force: true })
        }
      })
    }
  }

  it('rebases onto a diverged base without changing main', () => {
    const root = fixture()
    git(['config', 'user.name', 'fixture'], root)
    git(['config', 'user.email', 'fixture@example.invalid'], root)
    git(['branch', 'develop'], root)
    const worktree = createWorktree('diverged-settings', 'develop', root)
    try {
      writeFileSync(join(root, 'base.txt'), 'base')
      git(['add', 'base.txt'], root)
      git(['commit', '-m', 'base advanced'], root)
      git(['branch', '-f', 'develop', 'main'], root)
      const main = git(['rev-parse', 'HEAD'], root).stdout
      const baseBefore = git(['rev-parse', 'develop'], root).stdout
      writeFileSync(join(worktree.path, 'task.txt'), 'task')
      expect(mergeWorktreeBack(worktree, 'commit', undefined, ['task.txt'])).toBeTruthy()
      expect(worktree.mergedBaseSha).toBe(baseBefore)
      expect(git(['show', 'develop:task.txt'], root).stdout).toBe('task')
      expect(git(['show', 'develop:base.txt'], root).stdout).toBe('base')
      expect(git(['rev-parse', 'HEAD'], root).stdout).toBe(main)
      expect(git(['branch', '--show-current'], root).stdout).toBe('main')
    } finally {
      if (existsSync(worktree.path)) worktree.cleanup()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

it('USO.70.1 saves excluded tracked binary patch and untracked files before a successful merge', () => {
  const root = fixture()
  git(['config', 'user.name', 'fixture'], root)
  git(['config', 'user.email', 'fixture@example.invalid'], root)
  const worktree = createWorktree('excluded-backup', 'main', root)
  try {
    writeFileSync(join(worktree.path, 'README.md'), Buffer.from([0, 1, 255, 2]))
    mkdirSync(join(worktree.path, 'notes'))
    writeFileSync(join(worktree.path, 'notes', 'draft.txt'), 'recover me')
    mkdirSync(join(worktree.path, 'dist'))
    writeFileSync(join(worktree.path, 'dist', 'bundle.js'), 'generated')
    writeFileSync(join(worktree.path, 'out.txt'), 'allowed')
    const saved = join(root, '.orchestos', 'attempts', worktree.branch)
    expect(mergeWorktreeBack(worktree, 'commit', 'merge allowed', ['out.txt'])).toBeTruthy()
    expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('allowed')
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('main\n')
    const patch = readFileSync(join(saved, 'excluded.patch'), 'utf8')
    expect(patch).toContain('GIT binary patch')
    expect(patch).toContain('README.md')
    expect(patch).not.toContain('out.txt')
    expect(patch).not.toContain('dist/')
    expect(JSON.parse(readFileSync(join(saved, 'untracked.json'), 'utf8'))).toEqual([
      'notes/draft.txt',
    ])
    expect(readFileSync(join(saved, 'untracked/notes/draft.txt'), 'utf8')).toBe('recover me')
    expect(existsSync(worktree.path)).toBe(false)
    expect(git(['apply', join(saved, 'excluded.patch')], root).exitCode).toBe(0)
    expect(readFileSync(join(root, 'README.md'))).toEqual(Buffer.from([0, 1, 255, 2]))
  } finally {
    worktree.cleanup()
    rmSync(root, { recursive: true, force: true })
  }
})

it('un enlace no declarado hacia fuera del proyecto se guarda como enlace y no tumba la tarea', () => {
  const root = fixture()
  git(['config', 'user.name', 'fixture'], root)
  git(['config', 'user.email', 'fixture@example.invalid'], root)
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-outside-')))
  const worktree = createWorktree('outside-link', 'main', root)
  try {
    writeFileSync(join(outside, 'private.txt'), 'private')
    mkdirSync(join(worktree.path, 'assets'))
    symlinkSync(join(outside, 'private.txt'), join(worktree.path, 'assets', 'file'))
    const spacedName = process.platform === 'win32' ? 'spaced' : 'spaced '
    mkdirSync(join(worktree.path, spacedName))
    writeFileSync(join(worktree.path, spacedName, 'note.txt'), 'kept')
    symlinkSync(outside, join(worktree.path, 'folder'))
    symlinkSync(join(outside, 'missing'), join(worktree.path, 'broken'))
    writeFileSync(join(worktree.path, 'out.txt'), 'allowed')
    const saved = join(root, '.orchestos', 'attempts', worktree.branch, 'untracked')
    expect(mergeWorktreeBack(worktree, 'commit', undefined, ['out.txt'])).toBeTruthy()
    expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('allowed')
    expect(existsSync(join(root, 'folder'))).toBe(false)
    for (const path of ['assets/file', 'folder', 'broken'])
      expect(lstatSync(join(saved, path)).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(saved, spacedName, 'note.txt'), 'utf8')).toBe('kept')
    expect(readlinkSync(join(saved, 'folder'))).toBe(outside)
    expect(readFileSync(join(outside, 'private.txt'), 'utf8')).toBe('private')
  } finally {
    worktree.cleanup()
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})
