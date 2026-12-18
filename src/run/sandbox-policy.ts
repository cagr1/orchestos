import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadOrcheConfig } from '../config/load.ts'
import { getProject } from '../db/projects.ts'
import { git } from './sandbox.ts'

export type SandboxMode = 'worktree' | 'cwd'

interface SandboxPolicyResult {
  mode: SandboxMode
  warnings: string[]
  branch: string | null
}

export const DIRTY_TREE_REASON_PREFIX = 'uncommitted changes: '

/**
 * Rutas relativas con cambios sin commitear (incluye no seguidos), salvo archivos derivados declarados.
 * Parseo con `-z`: un rename aporta origen y destino.
 */
export function derivedFilesFor(projectRoot: string): string[] {
  return loadOrcheConfig(projectRoot).sandbox?.derivedFiles ?? []
}

/** Discard only an exact tracked file; git checkout on a directory is recursive. */
export function discardDerivedFiles(projectRoot: string, files: string[]): void {
  for (const path of files) {
    if (!path || path === '.') continue
    const tracked = Bun.spawnSync(
      ['git', '--literal-pathspecs', 'ls-files', '-z', '--full-name', '--', path],
      { cwd: projectRoot, stdout: 'pipe', stderr: 'pipe' },
    )
    if (tracked.exitCode !== 0 || tracked.stdout.toString() !== `${path}\0`) continue
    git(['--literal-pathspecs', 'checkout', '--', path], projectRoot)
  }
}

export function listDirtyFiles(
  projectRoot: string,
  strict = false,
  allUntracked = false,
): string[] {
  return listDirtyFilesWithDerived(projectRoot, strict, derivedFilesFor(projectRoot), allUntracked)
}

function listDirtyFilesWithDerived(
  projectRoot: string,
  strict: boolean,
  derivedFiles: string[],
  allUntracked = false,
): string[] {
  // spawn directo: `git()` recorta el stdout y comería el espacio inicial de ` M ruta`
  const proc = Bun.spawnSync(
    ['git', 'status', '--porcelain', '-z', ...(allUntracked ? ['--untracked-files=all'] : [])],
    { cwd: projectRoot },
  )
  if (proc.exitCode !== 0) {
    if (strict) throw new Error(proc.stderr.toString().trim() || 'git status failed')
    return []
  }
  const entries = parsePorcelainStatus(proc.stdout.toString())
  const derived = new Set(derivedFiles)
  return entries.flatMap(({ path, originalPath }) =>
    [path, ...(originalPath ? [originalPath] : [])].filter(
      (file) => !isOrchestosRuntimePath(file) && !derived.has(file),
    ),
  )
}

/** Archivos propios de OrchestOS: guardar Model routing no cuenta como trabajo sin commitear. */
function isOrchestosRuntimePath(path: string): boolean {
  return path === '.orchestos' || path.startsWith('.orchestos/') || path === ORCHESTOS_CONFIG_FILE
}

const ORCHESTOS_CONFIG_FILE = 'orchestos.config.yaml'

function parsePorcelainStatus(
  output: string,
): Array<{ flag: string; path: string; originalPath?: string }> {
  const fields = output.split('\0')
  const entries: Array<{ flag: string; path: string; originalPath?: string }> = []
  for (let i = 0; i < fields.length; i++) {
    const raw = fields[i]
    if (!raw || raw.length < 4) continue
    const flag = raw.slice(0, 2)
    const path = raw.slice(3)
    const renamed = flag.includes('R') || flag.includes('C')
    const originalPath = renamed ? fields[++i] : undefined
    entries.push({ flag, path, ...(originalPath ? { originalPath } : {}) })
  }
  return entries
}

export function resolveSandboxMode(
  projectRoot: string,
  preferred?: SandboxMode,
): SandboxPolicyResult {
  const warnings: string[] = []
  const gitDir = join(projectRoot, '.git')

  if (!existsSync(gitDir)) {
    warnings.push('Not a git repository — falling back to cwd (no sandbox isolation)')
    return { mode: 'cwd', warnings, branch: null }
  }

  if (preferred === 'cwd') {
    warnings.push(
      'Sandbox disabled by --sandbox=cwd — changes will be written directly to the repo',
    )
    return { mode: 'cwd', warnings, branch: null }
  }

  // check for uncommitted changes (only relevant for worktree mode)
  // Los derivados declarados (`sandbox.derivedFiles`) se descartan, no solo se ignoran: el merge-back
  // rechaza sobrescribir un cambio local sin commitear. Best-effort.
  const derivedFiles = derivedFilesFor(projectRoot)
  discardDerivedFiles(projectRoot, derivedFiles)
  const resolved = resolveSandboxBase(projectRoot, warnings)
  const current = git(['symbolic-ref', '--quiet', '--short', 'HEAD'], projectRoot)
  const snapshot = resolved.mode === 'worktree' && current.stdout === resolved.branch
  const dirtyFiles = listDirtyFilesWithDerived(projectRoot, false, derivedFiles)
  if (dirtyFiles.length > 0)
    warnings.push(
      `${dirtyFiles.length} uncommitted file${dirtyFiles.length === 1 ? '' : 's'} ${snapshot ? 'included in the working tree snapshot' : 'not included in the isolated copy'}: ${dirtyFiles.slice(0, 10).join(', ')}${dirtyFiles.length > 10 ? ', …' : ''}`,
    )

  return resolved
}

/** Resolve the same base for new worktrees and legacy preserved attempts. */
export function resolveSandboxBase(
  projectRoot: string,
  warnings: string[] = [],
): SandboxPolicyResult {
  const configured = getProject(projectRoot)?.base_branch
  if (configured) {
    const check = git(
      ['rev-parse', '--verify', '--end-of-options', `refs/heads/${configured}`],
      projectRoot,
    )
    if (check.exitCode === 0) return { mode: 'worktree', warnings, branch: configured }
    warnings.push(
      `Configured base branch "${configured}" no longer exists — falling back to current branch`,
    )
  }

  // determine current branch
  const branchResult = git(['rev-parse', '--abbrev-ref', 'HEAD'], projectRoot)
  const branch =
    branchResult.exitCode === 0 && branchResult.stdout !== 'HEAD' ? branchResult.stdout : null

  if (!branch) {
    warnings.push('Detached HEAD state — falling back to cwd')
    return { mode: 'cwd', warnings, branch: null }
  }

  return { mode: 'worktree', warnings, branch }
}
