import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { excludeRuntimeArtifacts } from './git-exclude.ts'

const ALLOWED_ENTRIES = new Set(['.orchestos', 'orchestos.config.yaml', '.DS_Store', 'Thumbs.db'])

// USO.59: initialize an empty OrchestOS project when its first task is requested.
export function ensureGitForEmptyProject(
  root: string,
  env: Record<string, string | undefined> = { ...process.env },
): boolean {
  try {
    if (existsSync(join(root, '.git'))) return true
    if (readdirSync(root).some((entry) => !ALLOWED_ENTRIES.has(entry))) return false

    const init = Bun.spawnSync(['git', 'init'], {
      cwd: root,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: 'ignore',
    })
    if (init.exitCode !== 0) return false

    excludeRuntimeArtifacts(root)

    const add = Bun.spawnSync(['git', 'add', '-A'], {
      cwd: root,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: 'ignore',
    })
    if (add.exitCode !== 0) return false

    const commit = Bun.spawnSync(['git', 'commit', '--allow-empty', '-m', 'Initial commit'], {
      cwd: root,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: 'ignore',
    })
    return commit.exitCode === 0
  } catch {
    return false
  }
}
