import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, win32 } from 'node:path'
import { harnessText } from '../prompts/run-text.ts'
import { recordAttempt } from './attempts.ts'
import { isBuildArtifact } from './effective-outputs.ts'
import {
  listCommittedWorktreePaths,
  listWorktreeChanges,
  worktreeForkPoint,
  worktreeSetupArtifacts,
} from './executors/worktree-diff.ts'
import { ignoreSelf } from './git-exclude.ts'
import { withGitLock } from './git-lock.ts'
import { normalizeRelPath, resolveProjectPath } from './path-policy.ts'
import {
  derivedFilesFor,
  discardDerivedFiles,
  listDirtyFiles,
  resolveSandboxBase,
} from './sandbox-policy.ts'

export interface Worktree {
  path: string
  branch: string
  baseBranch: string
  projectRoot: string
  /** Paths produced by the successful setup, before the executor runs. */
  setupArtifacts: string[]
  /** HEAD of the base branch immediately before the successful merge. */
  mergedBaseSha?: string
  snapshot?: boolean
  cleanup: () => void
}

type MergeStrategy = 'commit' | 'squash' | 'discard'

export class IntegrationBlockedError extends Error {
  constructor(reason: string) {
    super(reason.replace(/\s+/g, ' ').trim())
  }
}

export class IntegrationBaseChanged extends Error {
  constructor(readonly retryable = true) {
    super()
  }
}

export class MergeConflictError extends Error {
  constructor(
    public files: string[],
    public baseBranch: string,
    message = `La rama \`${baseBranch}\` avanzó mientras trabajabas y choca con tu trabajo en: ${files.join(', ')}. Esos archivos tienen marcadores de conflicto (\`<<<<<<<\`, \`=======\`, \`>>>>>>>\`). Resuélvelos editando los archivos: conserva lo que ya está en \`${baseBranch}\` y añade tu cambio encima; no uses git. Después corre build y tests. En este intento solo resuelve el choque; no rehagas la tarea.`,
  ) {
    super(message)
    this.name = 'MergeConflictError'
  }
}

function preserveMergeConflict(worktree: Worktree): void {
  const conflicts = git(['diff', '--name-only', '--diff-filter=U', '-z'], worktree.path)
  if (conflicts.exitCode !== 0 || !conflicts.stdout)
    throw new Error(`git rebase failed without readable conflicts: ${conflicts.stderr}`)
  const abort = git(['rebase', '--abort'], worktree.path)
  if (abort.exitCode !== 0) throw new Error(`git rebase --abort failed: ${abort.stderr}`)
  const merge = git(['merge', '--no-ff', '--no-commit', worktree.baseBranch], worktree.path)
  if (git(['rev-parse', '--verify', 'MERGE_HEAD'], worktree.path).exitCode !== 0)
    throw new Error(`git merge did not preserve a pending merge: ${merge.stderr}`)
  const remaining = git(['diff', '--name-only', '--diff-filter=U', '-z'], worktree.path)
  if (remaining.exitCode !== 0)
    throw new Error(`git merge conflicts could not be read: ${remaining.stderr}`)
  const files = remaining.stdout.split('\0').filter(Boolean)
  if (!files.length) {
    const commit = git(['commit', '--no-edit'], worktree.path, commitEnv(process.env))
    if (commit.exitCode !== 0)
      throw new Error(`git commit after clean merge failed: ${commit.stderr}`)
    return
  }
  throw new MergeConflictError(files, worktree.baseBranch)
}

export interface SetupShellProbe {
  findShell: () => string | null
  gitExecPath: (projectRoot: string) => string | null
  exists: (path: string) => boolean
}

export function resolveSetupShell(
  projectRoot: string,
  probe?: SetupShellProbe,
  platform = process.platform,
): string {
  if (platform !== 'win32') return 'sh'
  const findShell = probe?.findShell ?? (() => Bun.which('sh.exe'))
  const gitExecPath =
    probe?.gitExecPath ??
    ((root) => {
      const result = git(['--exec-path'], root)
      return result.exitCode === 0 ? result.stdout : null
    })
  const exists = probe?.exists ?? existsSync
  const fromPath = findShell()
  if (
    fromPath &&
    win32.isAbsolute(fromPath) &&
    fromPath.toLowerCase().endsWith('.exe') &&
    exists(fromPath)
  )
    return fromPath

  const execPath = gitExecPath(projectRoot)
  if (execPath && win32.isAbsolute(execPath)) {
    const fallback = win32.resolve(execPath, '../../../usr/bin/sh.exe')
    if (exists(fallback)) return fallback
  }
  throw new Error(
    'Unable to find sh.exe for worktree setup. Add sh.exe (for example, Git for Windows usr/bin) to PATH or install Git for Windows.',
  )
}

/**
 * WIN.14: in the task's own worktree OrchestOS commits as itself, never as the agent session that launched the
 * dashboard: an inherited `CLAUDE_CODE_SESSION_ID` made the pre-commit writer lock reject the worktree its own
 * executor holds ("otra sesión (codex)"). Only that commit uses it; base-repo commits keep the inherited identity.
 */
export function commitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const rest = { ...env }
  for (const key of ['CLAUDE_CODE_SESSION_ID', 'AGENT_WRITER_TOKEN', 'AGENT_WRITER_NAME'])
    delete rest[key]
  return rest
}

export function git(
  args: string[],
  cwd: string,
  envOverride?: NodeJS.ProcessEnv,
): { exitCode: number; stdout: string; stderr: string } {
  // Each add/commit waits at most 2 s for another process's index lock (4 s per
  // add + commit pair). Never remove a lock or retry unrelated failures/hooks.
  const command = args[0] === '--literal-pathspecs' ? args[1] : args[0]
  const retryIndexLock = command === 'add' || command === 'commit'
  const deadline = performance.now() + 2_000
  const env =
    args[0] === 'status' || args[0] === 'diff'
      ? { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
      : (envOverride ?? process.env)
  for (;;) {
    const proc = Bun.spawnSync(['git', ...args], { cwd, env })
    const result = {
      exitCode: proc.exitCode,
      stdout: proc.stdout.toString().trim(),
      stderr: proc.stderr.toString().trim(),
    }
    const remaining = deadline - performance.now()
    if (
      !retryIndexLock ||
      result.exitCode === 0 ||
      !/fatal: Unable to create [^\n]*index\.lock['"]?: File exists/.test(result.stderr) ||
      remaining <= 0
    )
      return result
    Bun.sleepSync(Math.min(100, remaining))
  }
}

/** Git on Windows prints `C:/…`, with any drive case or 8.3 names, where the system says `C:\…`. */
function isSameFolder(listed: string, target: string): boolean {
  if (process.platform !== 'win32' || !existsSync(listed)) return listed === target
  return realpathSync.native(listed).toLowerCase() === target.toLowerCase()
}

/** Reopen only a worktree registered to this repository, with its original fork metadata. */
export function openWorktree(
  projectRoot: string,
  path: string,
  branch: string,
  baseBranch?: string,
  onMissingForkPoint?: () => never,
): Worktree | null {
  if (!existsSync(path)) return null
  const listed = git(['worktree', 'list', '--porcelain', '-z'], projectRoot)
  const target = realpathSync.native(path)
  const registered = listed.stdout.split('\0\0').some((entry) => {
    const fields = entry.split('\0')
    return (
      fields.some(
        (field) => field.startsWith('worktree ') && isSameFolder(field.slice(9), target),
      ) && fields.includes(`branch refs/heads/${branch}`)
    )
  })
  if (listed.exitCode !== 0 || !registered) return null
  if (!worktreeForkPoint(path)) return onMissingForkPoint?.() ?? null
  const base = baseBranch ?? resolveSandboxBase(projectRoot).branch
  if (!base) return null
  return {
    path,
    branch,
    baseBranch: base,
    projectRoot,
    setupArtifacts: worktreeSetupArtifacts(path),
    snapshot:
      git(['config', '--bool', `branch.${branch}.orchestosSnapshot`], projectRoot).stdout ===
      'true',
    cleanup: () => {
      const removed = git(['worktree', 'remove', '--force', '--', path], projectRoot)
      if (removed.exitCode !== 0) throw new Error(`Failed to remove worktree: ${removed.stderr}`)
      const deleted = git(['branch', '-D', '--', branch], projectRoot)
      if (deleted.exitCode !== 0)
        throw new Error(`Failed to delete worktree branch: ${deleted.stderr}`)
    },
  }
}

function withWorkingTreeIndex<T>(projectRoot: string, action: (env: NodeJS.ProcessEnv) => T): T {
  const temporary = mkdtempSync(join(tmpdir(), 'orchestos-snapshot-'))
  const env = { ...commitEnv(process.env), GIT_INDEX_FILE: join(temporary, 'index') }
  try {
    // git ≥2.50 rejects an exclude pathspec that names an already ignored path.
    const ignored = git(['check-ignore', '-q', '.orchestos'], projectRoot).exitCode === 0
    for (const args of [
      ['read-tree', 'HEAD'],
      ['add', '-A', '--', '.', ...(ignored ? [] : [':(exclude).orchestos'])],
    ]) {
      const result = git(args, projectRoot, env)
      if (result.exitCode !== 0) throw new Error(`Cannot snapshot working tree: ${result.stderr}`)
    }
    return action(env)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

/** What a task starts from: the base branch, plus the user's unsaved changes when it is checked out. */
function projectState(projectRoot: string, baseBranch: string, base: ReturnType<typeof git>) {
  const currentBranch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], projectRoot)
  const snapshot = currentBranch.stdout === baseBranch && listDirtyFiles(projectRoot).length > 0
  const fork = snapshot
    ? withWorkingTreeIndex(projectRoot, (env) => {
        const tree = git(['write-tree'], projectRoot, env)
        if (tree.exitCode !== 0) throw new Error(`Cannot write snapshot tree: ${tree.stderr}`)
        return git(
          ['commit-tree', tree.stdout, '-p', 'HEAD', '-m', 'orchestos: snapshot of working tree'],
          projectRoot,
          env,
        )
      })
    : base
  if (fork.exitCode !== 0) throw new Error(`Cannot create snapshot: ${fork.stderr}`)
  return { fork, snapshot }
}

interface ProjectSync {
  changed: string[]
  conflicts: string[]
}

/**
 * Move a preserved worktree onto the project as it is now, keeping the agent's work uncommitted on top.
 * Returns null when nothing changed, or when it clashes and `keepConflicts` is false.
 * The caller holds the git lock.
 */
export function syncWorktreeWithProject(
  worktree: Worktree,
  outputs: string[],
  keepConflicts: boolean,
): ProjectSync | null {
  const { path, branch, projectRoot, baseBranch } = worktree
  const run = (args: string[], env?: NodeJS.ProcessEnv) => {
    const result = git(args, path, env)
    if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr}`)
    return result.stdout
  }
  // A clash from integration is still being resolved.
  if (git(['rev-parse', '--verify', 'MERGE_HEAD'], path).exitCode === 0) return null
  const previous = worktreeForkPoint(path)
  if (!previous) return null
  const base = git(['rev-parse', '--verify', `refs/heads/${baseBranch}`], projectRoot)
  if (base.exitCode !== 0) return null
  const { fork, snapshot } = projectState(projectRoot, baseBranch, base)
  const next = fork.stdout
  // Snapshot commits differ by date alone: compare content and parent.
  const identity = (sha: string) => run(['show', '-s', '--format=%T %P', sha])
  if (
    snapshot === worktree.snapshot &&
    (snapshot ? identity(next) === identity(previous) : next === previous)
  )
    return null

  const work = withWorkingTreeIndex(path, (env) =>
    run(['commit-tree', run(['write-tree'], env), '-p', previous, '-m', 'orchestos: attempt'], env),
  )
  const merge = git(
    [
      'merge-tree',
      '--write-tree',
      '-z',
      '--name-only',
      '--no-messages',
      `--merge-base=${previous}`,
      work,
      next,
    ],
    path,
  )
  if (merge.exitCode !== 0 && merge.exitCode !== 1)
    throw new Error(`git merge-tree failed: ${merge.stderr}`)
  const [tree = '', ...clashing] = merge.stdout.split('\0').filter(Boolean)
  const declared = new Set(outputs.map(normalizeRelPath))
  // What the setup script left is not the agent's work: the project's version wins.
  const prepared = clashing.filter(
    (file) => worktree.setupArtifacts.includes(file) && !declared.has(file),
  )
  const conflicts = clashing.filter((file) => !prepared.includes(file))
  if (conflicts.length && !keepConflicts) return null
  const merged = prepared.length
    ? withWorkingTreeIndex(path, (env) => {
        run(['read-tree', tree], env)
        for (const file of prepared) {
          const entry = run(['--literal-pathspecs', 'ls-tree', next, '--', file])
          const [mode = '', , sha = ''] = entry.split(/\s/)
          run(
            entry
              ? ['update-index', '--add', '--cacheinfo', mode, sha, file]
              : ['update-index', '--force-remove', '--', file],
            env,
          )
        }
        return run(['write-tree'], env)
      })
    : tree

  const head = run(['rev-parse', 'HEAD'])
  const point = (fork: string, isSnapshot: boolean) => [
    ['config', `branch.${branch}.orchestosForkPoint`, fork],
    ['config', `branch.${branch}.orchestosSnapshot`, String(isSnapshot)],
  ]
  let moved = false
  try {
    for (const args of point(next, snapshot)) run(args)
    run(['read-tree', work])
    git(['update-index', '-q', '--refresh'], path)
    run(['read-tree', '-m', '-u', work, merged])
    moved = true
    run(['update-ref', `refs/heads/${branch}`, next])
  } catch (error) {
    if (moved) git(['read-tree', '-m', '-u', merged, work], path)
    for (const args of point(previous, !!worktree.snapshot)) git(args, path)
    git(['reset', '-q', head], path)
    throw error
  }
  run(['reset', '-q'])
  worktree.snapshot = snapshot
  const changed = run(['diff', '--name-only', '--no-renames', '-z', previous, next])
    .split('\0')
    .filter(Boolean)
  return { changed, conflicts }
}

export function createWorktree(
  taskId: string,
  baseBranch: string,
  projectRoot: string,
  setupScript?: string | null,
): Worktree {
  const timestamp = Date.now()
  const sanitizedTaskId = taskId.replace(/[^a-z0-9-]/gi, '_').toLowerCase()
  const branch = `orchestos/${sanitizedTaskId}/${timestamp}`
  const worktreeDir = join(
    projectRoot,
    '.orchestos',
    'worktrees',
    `${sanitizedTaskId}-${timestamp}`,
  )

  if (!existsSync(join(projectRoot, '.git'))) {
    throw new Error(`Not a git repository: ${projectRoot}`)
  }

  // ensure baseBranch exists locally
  const branchCheck = git(['rev-parse', '--verify', baseBranch], projectRoot)
  if (branchCheck.exitCode !== 0) {
    throw new Error(
      `Base branch "${baseBranch}" does not exist locally. Available branches:\n${git(['branch'], projectRoot).stdout}`,
    )
  }

  const { fork: forkSha, snapshot } = projectState(projectRoot, baseBranch, branchCheck)

  ignoreSelf(join(projectRoot, '.orchestos', 'worktrees'))

  const branchResult = git(['branch', '--', branch, forkSha.stdout], projectRoot)
  if (branchResult.exitCode !== 0) {
    throw new Error(`Failed to create branch "${branch}": ${branchResult.stderr}`)
  }

  const forkConfig =
    forkSha.exitCode === 0
      ? git(['config', `branch.${branch}.orchestosForkPoint`, forkSha.stdout], projectRoot)
      : forkSha
  if (forkConfig.exitCode !== 0) {
    git(['branch', '-D', '--', branch], projectRoot)
    throw new Error(`Failed to persist worktree fork point: ${forkConfig.stderr}`)
  }
  if (snapshot) {
    const config = git(['config', `branch.${branch}.orchestosSnapshot`, 'true'], projectRoot)
    if (config.exitCode !== 0) {
      git(['branch', '-D', '--', branch], projectRoot)
      throw new Error(`Failed to persist snapshot metadata: ${config.stderr}`)
    }
  }

  // create worktree
  const wtResult = git(['worktree', 'add', '--', worktreeDir, branch], projectRoot)
  if (wtResult.exitCode !== 0) {
    // rollback: delete branch if worktree creation fails
    git(['branch', '-D', '--', branch], projectRoot)
    throw new Error(`Failed to create worktree at ${worktreeDir}: ${wtResult.stderr}`)
  }

  // T (Mes 26, IDEAS #19, 2026-08-06) — `git worktree add` solo trae contenido
  // versionado; `node_modules` (siempre gitignored) nunca llega al worktree
  // nuevo. `defaultChecksFor()` (checks.ts) gatea `tsc --noEmit` y `bun test`
  // en `existsSync(node_modules)` — sin él, una tarea SIN `checks:` explícitos
  // pierde su única red determinista y queda solo el juez de QA-LLM (el mismo
  // que el gate D.1, Mes 17, mostró que puede dar falso negativo). Symlink en
  // vez de copia: comparte el mismo árbol de dependencias, no lo aísla ni
  // debería — ningún engine escribe ahí (el contrato solo autoriza
  // `task.output`), y `node_modules` gitignored no aparece en el diff que lee
  // el engine externo (`git status --porcelain` respeta `.gitignore`).
  // Best-effort: un symlink fallido (permisos, Windows sin modo dev) no debe
  // tumbar la creación del worktree — el gap vuelve a ser el de antes, no uno
  // nuevo.
  const nodeModulesSrc = join(projectRoot, 'node_modules')
  const nodeModulesDest = join(worktreeDir, 'node_modules')
  if (existsSync(nodeModulesSrc) && !existsSync(nodeModulesDest)) {
    try {
      symlinkSync(nodeModulesSrc, nodeModulesDest, 'dir')
    } catch (e: any) {
      console.warn(`[sandbox] could not symlink node_modules into worktree: ${e.message}`)
    }
  }

  const cleanup = () => {
    try {
      const r1 = git(['worktree', 'remove', '--force', worktreeDir], projectRoot)
      if (r1.exitCode !== 0) {
        console.warn(`[sandbox] cleanup: git worktree remove failed: ${r1.stderr}`)
      }
    } catch (e: any) {
      console.warn(`[sandbox] cleanup: error removing worktree: ${e.message}`)
    }
    try {
      const r2 = git(['branch', '-D', '--', branch], projectRoot)
      if (r2.exitCode !== 0 && !r2.stderr.includes('not found')) {
        console.warn(`[sandbox] cleanup: git branch -D failed: ${r2.stderr}`)
      }
    } catch (e: any) {
      console.warn(`[sandbox] cleanup: error deleting branch: ${e.message}`)
    }
  }

  let setupArtifacts: string[] = []
  if (setupScript?.trim()) {
    try {
      // Merge stderr into stdout so the diagnostic preserves execution order.
      const shell = resolveSetupShell(projectRoot)
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ORCHESTOS_WORKTREE: worktreeDir,
        ORCHESTOS_PROJECT_ROOT: projectRoot,
      }
      if (process.platform === 'win32') {
        const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
        env[pathKey] = [dirname(shell), env[pathKey]].filter(Boolean).join(delimiter)
      }
      const result = Bun.spawnSync(
        [
          shell,
          '-c',
          `exec 2>&1
${setupScript}`,
        ],
        {
          cwd: worktreeDir,
          env,
          stdout: 'pipe',
          stderr: 'pipe',
          timeout: 10 * 60 * 1000,
          killSignal: 'SIGKILL',
        },
      )
      if (result.exitCode !== 0) {
        const output = result.stdout.toString().trim().split('\n').slice(-20).join('\n')
        throw new Error(
          `Worktree setup script failed (${result.exitedDueToTimeout ? 'timeout after 10 minutes' : `exit ${result.exitCode}`}):\n${output}`,
        )
      }
      setupArtifacts = listWorktreeChanges(worktreeDir, forkSha.stdout).map(({ path }) =>
        normalizeRelPath(path),
      )
      for (const path of setupArtifacts) {
        const config = git(
          ['config', '--add', `branch.${branch}.orchestosSetupArtifact`, path],
          projectRoot,
        )
        if (config.exitCode !== 0) {
          throw new Error(`Failed to persist worktree setup artifact: ${config.stderr}`)
        }
      }
    } catch (error) {
      cleanup()
      throw error
    }
  }

  return { path: worktreeDir, branch, baseBranch, projectRoot, setupArtifacts, snapshot, cleanup }
}

function prepareWorktreeCommit(
  worktree: Worktree,
  paths: string[],
  message?: string,
  keepSetupArtifacts = false,
): string {
  const merging = git(['rev-parse', '--verify', 'MERGE_HEAD'], worktree.path).exitCode === 0
  const forkPoint = worktreeForkPoint(worktree.path)
  if (!forkPoint) throw new Error('fork-point: missing')
  const allowed = new Set(paths.map(normalizeRelPath))
  const committed = listCommittedWorktreePaths(worktree.path, forkPoint)
  const undeclared = committed.filter((path) => !allowed.has(normalizeRelPath(path)))
  if (undeclared.length && !merging) {
    const reset = git(['reset', '--soft', forkPoint], worktree.path)
    if (reset.exitCode !== 0) throw new Error(`git reset to fork-point failed: ${reset.stderr}`)
  }

  // Clear pre-existing staging without rewriting commits or working files.
  if (!merging) {
    const reset = git(['reset', '-q'], worktree.path)
    if (reset.exitCode !== 0) throw new Error(`git reset failed in worktree: ${reset.stderr}`)
  }
  // A clash resolved to the branch's own version is no change against HEAD, yet still needs `add`.
  const unmerged = merging
    ? git(['diff', '--name-only', '--diff-filter=U', '-z'], worktree.path)
        .stdout.split('\0')
        .filter(Boolean)
    : []
  const intersection = [
    ...new Set([
      ...listWorktreeChanges(worktree.path, 'HEAD').map(({ path }) => path),
      ...unmerged,
    ]),
  ].filter((path) => allowed.has(normalizeRelPath(path)))
  if (intersection.length || merging) {
    if (intersection.length) {
      const add = git(['--literal-pathspecs', 'add', '-A', '--', ...intersection], worktree.path)
      if (add.exitCode !== 0) throw new Error(`git add failed in worktree: ${add.stderr}`)
    }

    const commitMsg = message ?? `orchestos: changes from ${worktree.branch}`
    const commit = git(['commit', '-m', commitMsg], worktree.path, commitEnv(process.env))
    if (commit.exitCode !== 0 && !commit.stderr.includes('nothing to commit')) {
      // allow empty commits — if nothing changed, skip
      if (!commit.stderr.includes('nothing to commit')) {
        throw new Error(`git commit failed in worktree: ${commit.stderr}`)
      }
    }
  }

  const excluded = listWorktreeChanges(worktree.path, 'HEAD')
    .map(({ path }) => path)
    .filter((path) => !allowed.has(normalizeRelPath(path)) && !isBuildArtifact(path, []))
  if (excluded.length) {
    const relative = `.orchestos/attempts/${worktree.branch}`
    const destination = resolveProjectPath(worktree.projectRoot, relative, 'write')
    mkdirSync(destination, { recursive: true })
    recordAttempt(worktree.projectRoot, relative, worktree.branch.split('/')[1] ?? '')
    const patch = Bun.spawnSync(
      ['git', '--literal-pathspecs', 'diff', '--binary', 'HEAD', '--', ...excluded],
      { cwd: worktree.path },
    )
    if (patch.exitCode !== 0) throw new Error(`Cannot preserve excluded changes: ${patch.stderr}`)
    writeFileSync(resolveProjectPath(destination, 'excluded.patch', 'write'), patch.stdout)
    const untracked = git(
      [
        '--literal-pathspecs',
        'ls-files',
        '--others',
        '--exclude-standard',
        '-z',
        '--',
        ...excluded,
      ],
      worktree.path,
    )
    if (untracked.exitCode !== 0) throw new Error(`Cannot list excluded files: ${untracked.stderr}`)
    const paths = untracked.stdout.split('\0').filter(Boolean)
    for (const path of paths) {
      // Un enlace se copia como enlace, sin seguirlo: puede apuntar fuera del proyecto.
      const listed = join(worktree.path, path)
      const source = lstatSync(listed).isSymbolicLink()
        ? listed
        : resolveProjectPath(worktree.path, path, 'read')
      const target = resolveProjectPath(destination, `untracked/${path}`, 'write')
      mkdirSync(dirname(target), { recursive: true })
      cpSync(source, target, { dereference: false, verbatimSymlinks: true })
    }
    writeFileSync(resolveProjectPath(destination, 'untracked.json', 'write'), JSON.stringify(paths))
    console.info(`[sandbox] excluded changes saved in ${relative}`)
  }

  // Excluded tracked changes must not block rebase; preserve the dependency symlink.
  const cleanReset = git(['reset', '--hard', '-q', 'HEAD'], worktree.path)
  if (cleanReset.exitCode !== 0)
    throw new Error(`git reset excluded changes failed in worktree: ${cleanReset.stderr}`)
  const setupExclusions = keepSetupArtifacts
    ? worktree.setupArtifacts.map((path) => `:(exclude,literal)${path}`)
    : []
  const clean = git(
    ['clean', '-fdq', '--', '.', ':!node_modules', ...setupExclusions],
    worktree.path,
  )
  if (clean.exitCode !== 0)
    throw new Error(`git clean excluded changes failed in worktree: ${clean.stderr}`)

  return forkPoint
}

export function rebaseWorktreeForChecks(
  worktree: Worktree,
  paths: string[],
  message: string,
): { base: string; needsChecks: boolean } {
  return withGitLock(worktree.projectRoot, () => {
    const base = git(['rev-parse', '--verify', worktree.baseBranch], worktree.path)
    if (base.exitCode !== 0) throw new Error(`Cannot resolve integration base: ${base.stderr}`)
    const ancestor = git(
      ['merge-base', '--is-ancestor', base.stdout, worktree.branch],
      worktree.path,
    )
    const recheckKey = `branch.${worktree.branch}.orchestosIntegrationRecheck`
    if (ancestor.exitCode === 0) {
      return {
        base: base.stdout,
        needsChecks: git(['config', '--get', recheckKey], worktree.path).stdout === 'true',
      }
    }
    if (ancestor.exitCode !== 1)
      throw new Error(`Cannot check integration base: ${ancestor.stderr}`)

    if (worktree.snapshot) throw new IntegrationBaseChanged(false)

    prepareWorktreeCommit(worktree, paths, message, true)
    // A failed re-check leaves the branch rebased. Retrying Apply still has to verify it.
    const recheck = git(['config', recheckKey, 'true'], worktree.path)
    if (recheck.exitCode !== 0)
      throw new Error(`Cannot record pending integration checks: ${recheck.stderr}`)
    const rebase = git(['rebase', base.stdout], worktree.path)
    if (rebase.exitCode !== 0) preserveMergeConflict(worktree)
    const fork = git(
      ['config', `branch.${worktree.branch}.orchestosForkPoint`, base.stdout],
      worktree.path,
    )
    if (fork.exitCode !== 0) throw new Error(`Cannot update integration fork point: ${fork.stderr}`)
    return { base: base.stdout, needsChecks: true }
  })
}

interface MergeOptions {
  protectUserChanges?: boolean
  checkedBase?: string
}

function ignoredIntegrationPaths(root: string, changed: string[]): string[] {
  if (!changed.length) return []
  const pathspecs = new Set(changed)
  for (const path of changed) {
    let parent = ''
    for (const part of path.split('/').slice(0, -1)) {
      parent = parent ? `${parent}/${part}` : part
      const entry = lstatSync(join(root, parent), { throwIfNoEntry: false })
      if (!entry) break
      if (!entry.isDirectory()) {
        pathspecs.add(parent)
        break
      }
    }
  }
  const ignored = Bun.spawnSync(
    [
      'git',
      '--literal-pathspecs',
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '-z',
      '--',
      ...pathspecs,
    ],
    { cwd: root },
  )
  if (ignored.exitCode !== 0)
    throw new Error(`Cannot inspect ignored files: ${ignored.stderr.toString().trim()}`)
  return ignored.stdout.toString().split('\0').filter(Boolean)
}

// Mes 22/E.5 — toda esta función toca `worktree.projectRoot` (checkout, merge,
// worktree remove, branch -D) — el mismo repo/working-dir que los auto-commits
// de tasks.yaml (D.5/D.7) y que OTRO merge-back concurrente. `withGitLock`
// serializa contra ambos (ver git-lock.ts para la causa raíz que esto cierra).
export function mergeWorktreeBack(worktree: Worktree, strategy: 'discard', message?: string): null
export function mergeWorktreeBack(
  worktree: Worktree,
  strategy: Exclude<MergeStrategy, 'discard'>,
  message: string | undefined,
  paths: string[],
  options?: MergeOptions,
): string | null
export function mergeWorktreeBack(
  worktree: Worktree,
  strategy: MergeStrategy,
  message?: string,
  paths?: string[],
  options?: MergeOptions,
): string | null {
  return withGitLock(worktree.projectRoot, () =>
    mergeWorktreeBackLocked(worktree, strategy, message, paths, options),
  )
}

function mergeWorktreeBackLocked(
  worktree: Worktree,
  strategy: MergeStrategy,
  message?: string,
  paths?: string[],
  { protectUserChanges, checkedBase }: MergeOptions = {},
): string | null {
  if (strategy === 'discard') {
    worktree.cleanup()
    return null
  }

  if (!paths) throw new Error('Declared paths are required to merge a worktree')
  const currentBase = () => git(['rev-parse', worktree.baseBranch], worktree.projectRoot).stdout
  if (checkedBase && checkedBase !== currentBase()) throw new IntegrationBaseChanged()
  const forkPoint = prepareWorktreeCommit(worktree, paths, message)
  const currentBranch = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], worktree.projectRoot)
  const baseCheckedOut =
    currentBranch.exitCode === 0 && currentBranch.stdout === worktree.baseBranch
  const checkUserChanges = () => {
    if (!protectUserChanges || !baseCheckedOut) return
    const base = worktree.snapshot
      ? forkPoint
      : git(['merge-base', worktree.baseBranch, worktree.branch], worktree.path).stdout
    if (!base) throw new Error('Cannot find integration merge base')
    const changed = listCommittedWorktreePaths(worktree.path, base)
    const dirty = [
      ...listDirtyFiles(worktree.projectRoot, true, true),
      ...ignoredIntegrationPaths(worktree.projectRoot, changed),
    ]
    const overlap = dirty.filter((path) =>
      changed.some(
        (file) => path === file || file.startsWith(`${path}/`) || path.startsWith(`${file}/`),
      ),
    )
    if (overlap.length)
      throw new IntegrationBlockedError(
        harnessText('integration-blocked', { paths: overlap.join(', ') }),
      )
  }
  checkUserChanges()
  if (checkedBase && checkedBase !== currentBase()) throw new IntegrationBaseChanged()

  if (worktree.snapshot) {
    const patch = Bun.spawnSync(['git', 'diff', '--binary', forkPoint, worktree.branch], {
      cwd: worktree.path,
    })
    if (patch.exitCode !== 0) throw new Error(`Cannot read task patch: ${patch.stderr}`)
    if (patch.stdout.length) {
      withWorkingTreeIndex(worktree.projectRoot, (env) => {
        // --3way implies --index: a temporary index matches today's files while preserving user staging.
        const apply = Bun.spawnSync(['git', 'apply', '--3way'], {
          cwd: worktree.projectRoot,
          env,
          stdin: patch.stdout,
        })
        if (apply.exitCode !== 0) {
          const conflicts = Bun.spawnSync(['git', 'diff', '--name-only', '--diff-filter=U', '-z'], {
            cwd: worktree.projectRoot,
            env,
          })
          const files = conflicts.stdout.toString().split('\0').filter(Boolean)
          if (conflicts.exitCode === 0 && files.length)
            throw new MergeConflictError(
              files,
              worktree.baseBranch,
              `La tarea choca con cambios posteriores a la foto en: ${files.join(', ')}. Los marcadores de conflicto están en el árbol del usuario; la rama y el worktree de la tarea se conservan. Resuelve los archivos conservando ambos cambios.`,
            )
          throw new Error(`Cannot apply task snapshot; worktree preserved: ${apply.stderr}`)
        }
      })
    }
    delete worktree.mergedBaseSha
    worktree.cleanup()
    return null
  }

  // Mes 22/E.9 — descarte defensivo de los archivos derivados declarados, como resolveSandboxMode()
  // ya descarta al empezar la corrida (sandbox-policy.ts). Entre ese momento y
  // este merge pasa la ventana LARGA sin lock (LLM + QA + checks) — si algo
  // dejó un archivo derivado declarado sucio en projectRoot durante esa ventana (ej. un
  // hook de OTRO commit que falló a mitad de camino, típicamente por
  // `bun run typecheck` fallando de forma transitoria), `git merge` lo
  // rechazaría con "your local changes would be overwritten" — el error real
  // reproducido en vivo que E.5/E.6 no cubrían. Best-effort, nunca bloquea.
  if (baseCheckedOut) {
    const derivedFiles = derivedFilesFor(worktree.projectRoot)
    discardDerivedFiles(worktree.projectRoot, derivedFiles)
  }
  const headBefore = currentBase()
  if (checkedBase && checkedBase !== headBefore) throw new IntegrationBaseChanged()
  const advanceBase = () =>
    git(
      baseCheckedOut
        ? [
            'merge',
            '--ff-only',
            ...(protectUserChanges ? ['--no-overwrite-ignore'] : []),
            worktree.branch,
          ]
        : ['fetch', '.', `${worktree.branch}:${worktree.baseBranch}`],
      worktree.projectRoot,
    )

  if (strategy === 'squash' && !baseCheckedOut) {
    // Rebase before squashing so concurrent base changes stay in the result tree.
    if (
      git(['merge-base', '--is-ancestor', worktree.baseBranch, worktree.branch], worktree.path)
        .exitCode !== 0
    ) {
      const rebase = git(['rebase', worktree.baseBranch], worktree.path)
      if (rebase.exitCode !== 0) preserveMergeConflict(worktree)
    }
    const reset = git(['reset', '--soft', worktree.baseBranch], worktree.path)
    if (reset.exitCode !== 0) throw new Error(`git reset (squash) failed: ${reset.stderr}`)
    if (git(['diff', '--cached', '--quiet'], worktree.path).exitCode !== 0) {
      const commit = git(
        ['commit', '-m', message ?? `orchestos: squashed changes from ${worktree.branch}`],
        worktree.path,
        commitEnv(process.env),
      )
      if (commit.exitCode !== 0) throw new Error(`git commit (squash) failed: ${commit.stderr}`)
    }
  }

  if (strategy === 'commit' || !baseCheckedOut) {
    const merge = advanceBase()
    if (merge.exitCode !== 0) {
      checkUserChanges()
      if (checkedBase) {
        if (currentBase() !== checkedBase) throw new IntegrationBaseChanged()
        throw new Error(`git merge ${worktree.branch} failed: ${merge.stderr}`)
      }
      const rebase = git(['rebase', worktree.baseBranch], worktree.path)
      if (rebase.exitCode !== 0) preserveMergeConflict(worktree)
      checkUserChanges()
      const retry = advanceBase()
      if (retry.exitCode !== 0)
        throw new Error(
          `git merge ${worktree.branch} failed after rebase — retry ff-only said: ${retry.stderr}\n` +
            `(primer intento ff-only: ${merge.stderr})`,
        )
    }
  } else {
    const merge = git(['merge', '--squash', worktree.branch], worktree.projectRoot)
    if (merge.exitCode !== 0)
      throw new Error(`git merge --squash ${worktree.branch} failed: ${merge.stderr}`)
    if (git(['diff', '--cached', '--quiet'], worktree.projectRoot).exitCode !== 0) {
      const commit = git(
        ['commit', '-m', message ?? `orchestos: squashed changes from ${worktree.branch}`],
        worktree.projectRoot,
      )
      if (commit.exitCode !== 0) throw new Error(`git commit (squash) failed: ${commit.stderr}`)
    }
  }

  // ERP.7.2a — el SHA se toma después del ff/rebase/squash: el rebase cambia el commit original.
  const headAfter = git(['rev-parse', worktree.baseBranch], worktree.projectRoot).stdout
  worktree.mergedBaseSha = headBefore
  worktree.cleanup()
  return headAfter && headAfter !== headBefore ? headAfter : null
}
