import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'

const COMMENT = '# OrchestOS runtime artifacts'
const ENTRIES = [
  '/.orchestos/tasks.yaml',
  '/runs/*.log',
  '/.orchestos/agent-home/',
  '/.orchestos/skills.json',
  '/.orchestos/worktrees/',
]

/**
 * USO.83: info/exclude only exists once the project is a repo, and a later `git init && git add -A` (by the user or
 * an agent) would version these folders. A `.gitignore` of `*` inside them keeps them out whenever git starts.
 */
export function ignoreSelf(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true })
    const path = resolve(dir, '.gitignore')
    if (!existsSync(path)) writeFileSync(path, '*\n', 'utf8')
  } catch {
    // Best effort: info/exclude still covers projects that are already repos.
  }
}

/** Keep OrchestOS runtime files out of the user's project status without changing .gitignore. */
export function excludeRuntimeArtifacts(projectRoot: string): void {
  try {
    const proc = Bun.spawnSync(['git', 'rev-parse', '--git-path', 'info/exclude'], {
      cwd: projectRoot,
      env: { ...process.env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (proc.exitCode !== 0) return

    const output = proc.stdout.toString().trim()
    if (!output) return
    const excludePath = isAbsolute(output) ? output : resolve(projectRoot, output)
    mkdirSync(dirname(excludePath), { recursive: true })

    const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : ''
    const lines = current.split(/\r?\n/)
    const additions = ENTRIES.filter((entry) => !lines.includes(entry))
    if (additions.length === 0) return

    const needsComment = !lines.includes(COMMENT)
    const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : ''
    const block = [...(needsComment ? [COMMENT] : []), ...additions].join('\n')
    writeFileSync(excludePath, `${current}${prefix}${block}\n`, 'utf8')
  } catch {
    // Projects without a usable Git metadata directory should still run normally.
  }
}
