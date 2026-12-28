import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { excludeRuntimeArtifacts } from './git-exclude.ts'

const ALLOWED_ENTRIES = new Set([
  '.git',
  '.orchestos',
  'orchestos.config.yaml',
  '.DS_Store',
  'Thumbs.db',
])

// USO.59: initialize an empty OrchestOS project when its first task is requested.
export function ensureGitForEmptyProject(
  root: string,
  env: Record<string, string | undefined> = { ...process.env },
): boolean {
  try {
    const git = (args: string[]) =>
      Bun.spawnSync(['git', ...args], {
        cwd: root,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
        stdin: 'ignore',
      })
    const run = (args: string[]) => git(args).exitCode === 0
    // Without a commit there is nothing to isolate a task from: `.git` alone (a first commit that failed for lack of
    // identity) would run it straight on the user's folder.
    const initialized = existsSync(join(root, '.git'))
    if (initialized && run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])) return true
    // The index can hold a user file already deleted from disk: `add -A` would lose it.
    const staged = initialized ? git(['ls-files', '-z']).stdout.toString().split('\0') : []
    const entries = [
      ...readdirSync(root),
      ...staged.filter(Boolean).map((path) => path.replace(/\/.*/, '')),
    ]
    if (entries.some((entry) => !ALLOWED_ENTRIES.has(entry))) return false

    if (!initialized && !run(['init'])) return false

    excludeRuntimeArtifacts(root)

    return run(['add', '-A']) && run(['commit', '--allow-empty', '-m', 'Initial commit'])
  } catch {
    return false
  }
}
