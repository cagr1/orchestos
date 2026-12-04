import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import { updateProjectSettings } from '../db/projects.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { ensureProject } from '../projects/ensure.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import {
  listWorktreeChanges,
  readWorktreeDiff,
  worktreeForkPoint,
  worktreeSetupArtifacts,
} from '../run/executors/worktree-diff.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'
import * as qaRunner from '../run/qa.ts'
import { createWorktree, git, mergeWorktreeBack, type Worktree } from '../run/sandbox.ts'

const roots: string[] = []
const runIds: string[] = []
const originalFetch = globalThis.fetch
const originalKey = process.env.OPENROUTER_API_KEY

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = originalKey
  for (const id of runIds.splice(0)) db.run('DELETE FROM runs WHERE id = ?', [id])
  for (const root of roots.splice(0)) {
    db.run('DELETE FROM projects WHERE path = ?', [root])
    rmSync(root, { recursive: true, force: true })
  }
})

function checkedGit(root: string, args: string[]): string {
  const result = git(args, root)
  expect(result.exitCode, result.stderr).toBe(0)
  return result.stdout
}

function write(root: string, path: string, content = 'new\n') {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-aud1-')))
  roots.push(root)
  checkedGit(root, ['init', '-b', 'main'])
  checkedGit(root, ['config', 'core.autocrlf', 'false'])
  // Production commits inherit identity only from this disposable repository.
  checkedGit(root, ['config', 'user.name', 'fixture'])
  checkedGit(root, ['config', 'user.email', 'fixture@example.invalid'])
  write(root, '.gitignore', '.orchestos/\nruns/\nnode_modules/\n')
  write(root, 'out.txt', 'old\n')
  write(root, 'tracked.txt', 'keep\n')
  checkedGit(root, ['add', '.'])
  checkedGit(root, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    'base',
  ])
  return root
}

function committedPaths(root: string): string[] {
  const result = Bun.spawnSync(['git', 'show', '--format=', '--name-only', '-z', 'HEAD'], {
    cwd: root,
  })
  expect(result.exitCode).toBe(0)
  return result.stdout.toString().split('\0').filter(Boolean)
}

async function throughHarness(
  root: string,
  mutate: (root: string) => void,
  output = ['out.txt'],
  lateWrite = false,
  setupScript?: string,
  review = false,
  sandboxMode: 'worktree' | 'cwd' = 'worktree',
  checks: { cmd: string }[] = [],
  retryCount = 0,
) {
  if (setupScript) {
    const project = await ensureProject(root)
    updateProjectSettings(project.id, { setup_script: setupScript })
  }
  process.env.OPENROUTER_API_KEY = ['sk-', 'test-or-key'].join('')
  let lateWrites = 0
  const engine = spyOn(singleShotEngine, 'run').mockImplementation(async (ctx) => {
    mutate(ctx.effectiveRoot)
    return {
      files: readWorktreeDiff(ctx.effectiveRoot, output),
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
      iterations: 1,
      costByIteration: [],
      log: [],
    }
  })
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    if (lateWrite && init?.body && JSON.parse(String(init.body)).model === 'mock/reviewer') {
      const worktrees = checkedGit(root, ['worktree', 'list', '--porcelain'])
      const path = worktrees
        .split('\n')
        .filter((line) => line.startsWith('worktree '))
        .at(-1)
        ?.slice(9)
      expect(path).toBeTruthy()
      write(path!, 'late.txt')
      lateWrites++
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                verdict: 'pass',
                reason: 'ok',
                criteria: [
                  {
                    text: 'out.txt contains new',
                    pass: true,
                    evidence: { file: 'out.txt', excerpt: 'new' },
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        model: 'mock/reviewer',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as unknown as typeof fetch
  const logger = new RunLogger(root, 'aud1-contract')
  const violation = spyOn(logger, 'contractViolation')
  try {
    const result = await runTask({
      readProfile: () => ({ codes: true }),
      projectRoot: root,
      contextText: '',
      logger,
      task: {
        id: 'aud1-contract',
        description: 'worktree contract',
        executor: 'openrouter',
        engine: 'single-shot',
        input: [],
        output,
        depends_on: [],
        status: 'pending',
        retry_count: retryCount,
        checks,
        acceptance_criteria: lateWrite || review ? ['out.txt contains new'] : undefined,
      },
      modelOverride: 'anthropic/claude-haiku-4-5',
      sandboxMode,
      sandboxBranch: 'main',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: {
          executor: { agent: 'api', provider: 'openrouter', model: 'anthropic/claude-haiku-4-5' },
          reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
        },
      },
    })
    if (result.runId) runIds.push(result.runId)
    if (lateWrite) expect(lateWrites).toBe(1)
    return { result, logged: violation.mock.calls.map(([paths]) => paths) }
  } finally {
    engine.mockRestore()
    violation.mockRestore()
  }
}

describe('AUD.1 worktree contract and merge paths', () => {
  it('filters persisted setup artifacts from CLI diffs unless declared as outputs', () => {
    const root = fixture()
    expect(worktreeSetupArtifacts(root)).toEqual([])
    const wt = createWorktree(
      'setup-diff',
      'main',
      root,
      'printf "setup\\n" > .setup-ran; printf "space\\n" > "setup space.txt"',
    )
    try {
      expect(worktreeSetupArtifacts(wt.path).sort()).toEqual(['.setup-ran', 'setup space.txt'])
      write(wt.path, 'out.txt')
      expect(readWorktreeDiff(wt.path, ['out.txt'])).toEqual([
        { path: 'out.txt', content: 'new\n' },
      ])
      expect(readWorktreeDiff(wt.path, ['out.txt', '.setup-ran'])).toEqual(
        expect.arrayContaining([
          { path: 'out.txt', content: 'new\n' },
          { path: '.setup-ran', content: 'setup\n' },
        ]),
      )
      expect(readWorktreeDiff(wt.path, ['out.txt', '.setup-ran'])).toHaveLength(2)
    } finally {
      wt.cleanup()
    }
    expect(
      git(['config', '--get-all', `branch.${wt.branch}.orchestosSetupArtifact`], root).exitCode,
    ).not.toBe(0)
  })

  it('records the fork SHA and removes its config during cleanup', () => {
    const root = fixture()
    const base = checkedGit(root, ['rev-parse', 'main'])
    const wt = createWorktree('fork', 'main', root)
    expect(wt.setupArtifacts).toEqual([])
    expect(worktreeForkPoint(wt.path)).toBe(base)
    wt.cleanup()
    expect(
      git(['config', '--get', `branch.${wt.branch}.orchestosForkPoint`], root).exitCode,
    ).not.toBe(0)
    expect(worktreeForkPoint(root)).toBeNull()
  })

  it('blocks a protected tracked deletion and records its path without changing base', async () => {
    const root = fixture()
    write(root, 'orchestos.config.yaml', 'protected: true\n')
    checkedGit(root, ['add', 'orchestos.config.yaml'])
    checkedGit(root, ['commit', '-m', 'protected config'])
    const base = checkedGit(root, ['rev-parse', 'HEAD'])
    const { result, logged } = await throughHarness(root, (path) => {
      write(path, 'out.txt')
      unlinkSync(join(path, 'orchestos.config.yaml'))
    })
    expect(result.status).toBe('failed')
    expect(result.retryReason).toContain('protected paths: orchestos.config.yaml')
    expect(result.filesBlocked).toContain('orchestos.config.yaml')
    expect(JSON.parse(getRun(result.runId)!.files_blocked!)).toContain('orchestos.config.yaml')
    expect(logged).toEqual([['orchestos.config.yaml']])
    expect(checkedGit(root, ['rev-parse', 'HEAD'])).toBe(base)
    expect(readFileSync(join(root, 'orchestos.config.yaml'), 'utf8')).toBe('protected: true\n')
    expect(result.resume).toBeDefined()
    expect(existsSync(result.resume!.worktree)).toBe(true)
    expect(checkedGit(root, ['branch', '--list', result.resume!.branch])).toContain(
      result.resume!.branch,
    )
    expect(readFileSync(join(result.resume!.worktree, 'out.txt'), 'utf8')).toBe('new\n')
    expect(existsSync(join(result.resume!.worktree, 'orchestos.config.yaml'))).toBe(false)
  })

  it('allows uncommitted tooling noise but merges only the declared output', async () => {
    const root = fixture()
    const { result } = await throughHarness(root, (path) => {
      write(path, 'out.txt')
      write(path, '.claude/hooks/x.sh')
    })
    expect(result.status).toBe('done')
    expect(committedPaths(root)).toEqual(['out.txt'])
    expect(existsSync(join(root, '.claude/hooks/x.sh'))).toBe(false)
  })

  it('merges an undeclared path containing spaces', async () => {
    const root = fixture()
    const { result } = await throughHarness(root, (path) => {
      write(path, 'out.txt')
      write(path, 'con espacio.txt')
    })
    expect(result.status).toBe('done')
    expect(result.filesBlocked).toEqual([])
    expect(readFileSync(join(root, 'con espacio.txt'), 'utf8')).toBe('new\n')
    expect(committedPaths(root).sort()).toEqual(['con espacio.txt', 'out.txt'])
  })

  it('allows setup artifacts without merging them into the base', async () => {
    const root = fixture()
    const { result, logged } = await throughHarness(
      root,
      (path) => {
        expect(readFileSync(join(path, '.setup-ran'), 'utf8')).toBe('setup\n')
        write(path, 'out.txt')
      },
      ['out.txt'],
      false,
      'printf "setup\\n" > .setup-ran',
    )
    expect(result.status).toBe('done')
    expect(logged).toEqual([])
    expect(committedPaths(root)).toEqual(['out.txt'])
    expect(existsSync(join(root, '.setup-ran'))).toBe(false)
  })

  it('excludes a setup artifact committed by the executor while merging effective outputs', async () => {
    const root = fixture()
    const base = checkedGit(root, ['rev-parse', 'HEAD'])
    const { result } = await throughHarness(
      root,
      (path) => {
        write(path, 'out.txt')
        checkedGit(path, ['add', 'out.txt', '.setup-ran'])
        checkedGit(path, ['commit', '-m', 'executor commits setup artifact'])
      },
      ['out.txt'],
      false,
      'printf "setup\\n" > .setup-ran',
    )
    expect(result.status).toBe('done')
    expect(result.filesBlocked).toEqual([])
    expect(checkedGit(root, ['rev-parse', 'HEAD'])).not.toBe(base)
    expect(committedPaths(root)).toEqual(['out.txt'])
  })

  it('reads and merges declared paths containing spaces and non-ASCII characters', async () => {
    const root = fixture()
    const outputs = ['con espacio.txt', 'canción.txt']
    const { result } = await throughHarness(
      root,
      (path) => {
        for (const output of outputs) write(path, output)
        expect(
          readWorktreeDiff(path, outputs)
            .map((file) => file.path)
            .sort(),
        ).toEqual([...outputs].sort())
      },
      outputs,
    )
    expect(result.status).toBe('done')
    expect(committedPaths(root).sort()).toEqual([...outputs].sort())
  })

  it('does not merge an undeclared file written by QA after the early gate', async () => {
    const root = fixture()
    const { result } = await throughHarness(
      root,
      (path) => write(path, 'out.txt'),
      ['out.txt'],
      true,
    )
    expect(result.status).toBe('done')
    expect(committedPaths(root)).toEqual(['out.txt'])
    expect(existsSync(join(root, 'late.txt'))).toBe(false)
  })

  it('stages a literal wildcard output without matching an undeclared late file', () => {
    const root = fixture()
    const wt = createWorktree('literal-output', 'main', root)
    const output = process.platform === 'win32' ? 'out[1].txt' : 'out*.txt'
    const neighbor = process.platform === 'win32' ? 'out1.txt' : 'outside.txt'
    try {
      write(wt.path, output)
      // Simulate a file written by a check after the early contract gate.
      write(wt.path, neighbor)
      expect(mergeWorktreeBack(wt, 'commit', undefined, [output])).toBeTruthy()
      expect(committedPaths(root)).toEqual([output])
      expect(readFileSync(join(root, output), 'utf8')).toBe('new\n')
      expect(existsSync(join(root, neighbor))).toBe(false)
    } finally {
      if (existsSync(wt.path)) wt.cleanup()
    }
  })

  it('cleans excluded tracked changes before rebasing onto an advanced base', () => {
    const root = fixture()
    write(root, '.claude/settings.json', '{}\n')
    checkedGit(root, ['add', '.claude/settings.json'])
    checkedGit(root, ['commit', '-m', 'tracked tooling'])
    mkdirSync(join(root, 'node_modules'))
    const wt = createWorktree('excluded-rebase', 'main', root)
    try {
      write(wt.path, '.claude/settings.json', '{"changed":true}\n')
      write(wt.path, 'out.txt')
      write(wt.path, 'late.txt')
      write(root, 'base-advance.txt')
      checkedGit(root, ['add', 'base-advance.txt'])
      checkedGit(root, ['commit', '-m', 'advance base'])
      const base = checkedGit(root, ['rev-parse', 'HEAD'])
      expect(mergeWorktreeBack(wt, 'commit', undefined, ['out.txt'])).toBeTruthy()
      expect(checkedGit(root, ['rev-parse', 'HEAD^'])).toBe(base)
      expect(committedPaths(root)).toEqual(['out.txt'])
      expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('new\n')
      expect(readFileSync(join(root, '.claude/settings.json'), 'utf8')).toBe('{}\n')
      expect(existsSync(join(root, 'base-advance.txt'))).toBe(true)
      expect(existsSync(join(root, 'late.txt'))).toBe(false)
      expect(existsSync(join(root, 'node_modules'))).toBe(true)
    } finally {
      if (existsSync(wt.path)) wt.cleanup()
    }
  })

  it('unstages an undeclared file before committing declared outputs', () => {
    const root = fixture()
    const wt = createWorktree('staged', 'main', root)
    try {
      write(wt.path, 'out.txt')
      write(wt.path, 'undeclared.txt')
      checkedGit(wt.path, ['add', 'undeclared.txt'])
      expect(mergeWorktreeBack(wt, 'commit', undefined, ['out.txt'])).toBeTruthy()
      expect(committedPaths(root)).toEqual(['out.txt'])
      expect(existsSync(join(root, 'undeclared.txt'))).toBe(false)
    } finally {
      if (existsSync(wt.path)) wt.cleanup()
    }
  })

  for (const undeclared of ['undeclared.txt', '.claude/hooks/x.sh']) {
    it(`accepts committed ${undeclared} and direct merge keeps only selected paths`, async () => {
      const root = fixture()
      const base = checkedGit(root, ['rev-parse', 'HEAD'])
      const commit = (path: string) => {
        write(path, 'out.txt')
        write(path, undeclared)
        checkedGit(path, ['add', 'out.txt', undeclared])
        checkedGit(path, ['commit', '-m', 'executor commit'])
      }
      const { result } = await throughHarness(root, commit)
      expect(result.status).toBe('done')
      expect(result.filesBlocked).toEqual([])
      expect(checkedGit(root, ['rev-parse', 'HEAD'])).not.toBe(base)
      expect(committedPaths(root)).toEqual(
        undeclared.startsWith('.claude/') ? ['out.txt'] : ['out.txt', undeclared],
      )
      const wt = createWorktree('committed', 'main', root)
      try {
        write(wt.path, 'out.txt', 'second\n')
        write(wt.path, undeclared, 'second\n')
        checkedGit(wt.path, ['add', 'out.txt', undeclared])
        checkedGit(wt.path, ['commit', '-m', 'second executor commit'])
        expect(readWorktreeDiff(wt.path, ['out.txt']).map((file) => file.path)).toContain('out.txt')
        expect(mergeWorktreeBack(wt, 'commit', undefined, ['out.txt'])).toBeTruthy()
        expect(committedPaths(root)).toEqual(['out.txt'])
        expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('second\n')
        if (existsSync(join(root, undeclared)))
          expect(readFileSync(join(root, undeclared), 'utf8')).not.toBe('second\n')
      } finally {
        if (existsSync(wt.path)) wt.cleanup()
      }
    })
  }

  it('USO.61-A3: preserves undeclared PNG bytes through contract and merge', async () => {
    const root = fixture()
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
      'hex',
    )
    const qaSpy = spyOn(qaRunner, 'runQA')
    try {
      const { result } = await throughHarness(
        root,
        (path) => {
          write(path, 'out.txt')
          writeFileSync(join(path, 'image.png'), png)
          expect(readWorktreeDiff(path).find((file) => file.path === 'image.png')).toEqual({
            path: 'image.png',
            content: '',
            binary: true,
          })
        },
        ['out.txt'],
        false,
        undefined,
        true,
      )
      expect(result.status).toBe('done')
      expect(readFileSync(join(root, 'image.png'))).toEqual(png)
      expect(qaSpy.mock.calls[0]![0].written).toContainEqual({
        path: 'image.png',
        content: '',
        binary: true,
      })
      const row = getRun(result.runId)!
      expect(JSON.parse(row.snapshot_after!)['image.png']).toBe(
        new Bun.CryptoHasher('sha1').update(png).digest('hex'),
      )
      expect(
        JSON.parse(row.file_diffs!).find((diff: { path: string }) => diff.path === 'image.png')
          .diff,
      ).toContain(JSON.parse(row.snapshot_after!)['image.png'])
    } finally {
      qaSpy.mockRestore()
    }
  })

  for (const existing of [false, true]) {
    it(`USO.61-A3: cwd rollback restores original extra path, existing=${existing}`, async () => {
      const root = fixture()
      if (existing) {
        write(root, 'extra.txt', 'original\n')
        checkedGit(root, ['add', 'extra.txt'])
        checkedGit(root, ['commit', '-m', 'original extra'])
      }
      const { result } = await throughHarness(
        root,
        (path) => {
          write(path, 'out.txt')
          write(path, 'extra.txt', 'mutated\n')
        },
        ['out.txt'],
        false,
        undefined,
        false,
        'cwd',
        [{ cmd: 'false' }],
      )
      expect(result.status).toBe('retry')
      expect(getRun(result.runId)!.failure_kind).toBe('check')
      expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('old\n')
      if (existing) expect(readFileSync(join(root, 'extra.txt'), 'utf8')).toBe('original\n')
      else expect(existsSync(join(root, 'extra.txt'))).toBe(false)
    })
  }

  for (const tracked of [false, true]) {
    it(`cwd rollback preserves undeclared user edits, tracked=${tracked}`, async () => {
      const root = fixture()
      if (tracked) {
        write(root, 'extra.txt', 'HEAD content\n')
        checkedGit(root, ['add', 'extra.txt'])
        checkedGit(root, ['commit', '-m', 'extra base'])
      }
      write(root, 'extra.txt', 'user edits\n')
      const { result } = await throughHarness(
        root,
        (path) => {
          write(path, 'out.txt')
          write(path, 'extra.txt', 'agent edits\n')
        },
        ['out.txt'],
        false,
        undefined,
        false,
        'cwd',
        [{ cmd: 'false' }],
      )
      expect(result.status).toBe('retry')
      expect(getRun(result.runId)!.failure_kind).toBe('check')
      expect(readFileSync(join(root, 'extra.txt'), 'utf8')).toBe('user edits\n')
      expect(readFileSync(join(root, result.saved_attempt!, 'files/extra.txt'), 'utf8')).toBe(
        'agent edits\n',
      )
    })
  }

  it('USO.61-A3: merges undeclared deletion alone and passes it to QA', async () => {
    const root = fixture()
    write(root, 'obsolete.txt', 'obsolete\n')
    checkedGit(root, ['add', 'obsolete.txt'])
    checkedGit(root, ['commit', '-m', 'obsolete'])
    const qaSpy = spyOn(qaRunner, 'runQA').mockResolvedValue({
      verdict: 'pass',
      reason: 'deleted',
      inputTokens: 0,
      outputTokens: 0,
      model: 'mock/reviewer',
    })
    try {
      const { result } = await throughHarness(
        root,
        (path) => {
          unlinkSync(join(path, 'obsolete.txt'))
        },
        ['out.txt'],
        false,
        undefined,
        true,
      )
      expect(result.status).toBe('done')
      expect(existsSync(join(root, 'obsolete.txt'))).toBe(false)
      expect(committedPaths(root)).toEqual(['obsolete.txt'])
      expect(qaSpy.mock.calls[0]![0].deletedPaths).toEqual(['obsolete.txt'])
    } finally {
      qaSpy.mockRestore()
    }
  })

  it('USO.61: merges undeclared outputs and lockfiles, with fork-point diff snapshots', async () => {
    const root = fixture()
    const { result } = await throughHarness(root, (path) => {
      write(path, 'out.txt')
      write(path, 'tracked.txt', 'updated\n')
      write(path, 'extra.txt', 'extra\n')
      write(path, 'package-lock.json', '{}\n')
    })
    expect(result.status).toBe('done')
    expect(committedPaths(root).sort()).toEqual([
      'extra.txt',
      'out.txt',
      'package-lock.json',
      'tracked.txt',
    ])
    expect(readFileSync(join(root, 'extra.txt'), 'utf8')).toBe('extra\n')
    const row = getRun(result.runId)!
    expect(JSON.parse(row.allowed_outputs!)).toEqual(['out.txt'])
    expect(JSON.parse(row.snapshot_before!)['extra.txt']).toBe('absent')
    const diffs = JSON.parse(row.file_diffs!) as { path: string; diff: string }[]
    expect(diffs.find((diff) => diff.path === 'extra.txt')!.diff).toContain('+extra')
    const tracked = diffs.find((diff) => diff.path === 'tracked.txt')!.diff
    expect(tracked).toContain('-keep')
    expect(tracked).toContain('+updated')
  })

  for (const committed of [false, true]) {
    it(`USO.61: ignores build artifacts, committed=${committed}`, async () => {
      const root = fixture()
      const qaSpy = spyOn(qaRunner, 'runQA')
      try {
        const { result } = await throughHarness(
          root,
          (path) => {
            write(path, 'out.txt')
            write(path, 'dist/index.html', 'generated\n')
            if (committed) {
              checkedGit(path, ['add', 'out.txt', 'dist/index.html'])
              checkedGit(path, ['commit', '-m', 'executor with build'])
            }
          },
          ['out.txt'],
          false,
          undefined,
          true,
        )
        expect(result.status).toBe('done')
        expect(committedPaths(root)).toEqual(['out.txt'])
        expect(existsSync(join(root, 'dist/index.html'))).toBe(false)
        expect(qaSpy.mock.calls[0]![0].written.map((file) => file.path)).toEqual(['out.txt'])
        expect(checkedGit(root, ['rev-list', '--count', 'HEAD'])).toBe('2')
      } finally {
        qaSpy.mockRestore()
      }
    })
  }

  it('USO.61: blocks a protected config modification even when declared', async () => {
    const root = fixture()
    write(root, 'orchestos.config.yaml', 'version: 1\n')
    checkedGit(root, ['add', 'orchestos.config.yaml'])
    checkedGit(root, ['commit', '-m', 'config'])
    const { result } = await throughHarness(
      root,
      (path) => {
        write(path, 'out.txt')
        write(path, 'orchestos.config.yaml', 'version: 2\n')
      },
      ['out.txt', 'orchestos.config.yaml'],
    )
    expect(result.status).toBe('failed')
    expect(getRun(result.runId)!.failure_kind).toBe('contract')
    expect(getRun(result.runId)!.result).toContain(
      'CONTRACT VIOLATION — protected paths: orchestos.config.yaml',
    )
    expect(readFileSync(join(root, 'orchestos.config.yaml'), 'utf8')).toBe('version: 1\n')
  })

  it('USO.61: QA receives two untouched declared paths without rejecting a partial declaration', async () => {
    const root = fixture()
    const qaSpy = spyOn(qaRunner, 'runQA')
    try {
      const first = await throughHarness(root, (path) => write(path, 'out.txt'), [
        'out.txt',
        'tracked.txt',
        'absent.txt',
      ])
      expect(first.result.status).toBe('retry')
      expect(first.result.qaReason).toBe('missing declared output(s): absent.txt')
      expect(qaSpy).not.toHaveBeenCalled()
      const { result } = await throughHarness(
        root,
        (path) => write(path, 'out.txt'),
        ['out.txt', 'tracked.txt', 'absent.txt'],
        false,
        undefined,
        true,
        'worktree',
        [],
        1,
      )
      expect(result.status).toBe('done')
      const opts = qaSpy.mock.calls[0]![0]
      expect(opts.untouchedDeclared).toEqual(['tracked.txt', 'absent.txt'])
      expect(opts.written.map((file) => file.path)).toEqual(['out.txt'])
      expect(getRun(result.runId)!.failure_kind).toBeNull()
      expect(getRun(result.runId)!.result).toContain('incomplete: missing absent.txt')
      expect(committedPaths(root)).toEqual(['out.txt'])
    } finally {
      qaSpy.mockRestore()
    }
  })

  it('USO.61: no effective writes remains output_missing with no changes', async () => {
    const root = fixture()
    const base = checkedGit(root, ['rev-parse', 'HEAD'])
    const { result } = await throughHarness(root, () => {})
    expect(result.status).toBe('retry')
    expect(result.retryReason).toBe('no changes')
    expect(getRun(result.runId)!.failure_kind).toBe('output_missing')
    expect(checkedGit(root, ['rev-parse', 'HEAD'])).toBe(base)
  })

  it('fails closed when fork-point metadata is missing', async () => {
    const root = fixture()
    const { result } = await throughHarness(root, (path) => {
      write(path, 'out.txt')
      const branch = checkedGit(path, ['symbolic-ref', '--short', 'HEAD'])
      checkedGit(path, ['config', '--unset', `branch.${branch}.orchestosForkPoint`])
    })
    expect(result.filesBlocked).toEqual(['fork-point: missing'])
    const wt = createWorktree('missing-fork', 'main', root)
    try {
      checkedGit(root, ['config', '--unset', `branch.${wt.branch}.orchestosForkPoint`])
      expect(() => mergeWorktreeBack(wt, 'commit', undefined, [])).toThrow('fork-point: missing')
    } finally {
      wt.cleanup()
    }
  })

  it('lists rename source and destination, and stages declared deletions', () => {
    const root = fixture()
    const wt: Worktree = createWorktree('rename', 'main', root)
    try {
      checkedGit(wt.path, ['mv', 'tracked.txt', 'renamed.txt'])
      expect(listWorktreeChanges(wt.path, worktreeForkPoint(wt.path)!)).toEqual(
        expect.arrayContaining([
          { path: 'tracked.txt', deleted: true },
          { path: 'renamed.txt', deleted: false },
        ]),
      )
      expect(
        mergeWorktreeBack(wt, 'commit', undefined, ['tracked.txt', 'renamed.txt']),
      ).toBeTruthy()
      expect(existsSync(join(root, 'tracked.txt'))).toBe(false)
      expect(readFileSync(join(root, 'renamed.txt'), 'utf8')).toBe('keep\n')
    } finally {
      if (existsSync(wt.path)) wt.cleanup()
    }
  })
})
