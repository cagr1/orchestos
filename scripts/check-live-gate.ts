import { onlyCommentChanges, requiresLiveGate, runCommand } from './agent-governance.ts'
import { stagedClosures } from './plan-gate.ts'

export function main(root = process.cwd()): number {
  try {
    if (stagedClosures(root).length > 0) {
      console.log('✓ Gate en vivo: lo decide closure-gate')
      return 0
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
  const names = runCommand(['git', 'diff', '--cached', '--name-only', '--diff-filter=ACMR'], root)
  if (names.exitCode !== 0) {
    console.error(names.stderr.trim())
    return 1
  }
  const paths = names.stdout
    .split('\n')
    .map((value) => value.trim())
    .filter(Boolean)
  const added = runCommand(['git', 'diff', '--cached', '--name-only', '--diff-filter=A'], root)
  if (added.exitCode !== 0) {
    console.error(added.stderr.trim())
    return 1
  }
  const addedPaths = new Set(added.stdout.split('\n'))
  const gatePaths: string[] = []
  for (const path of paths) {
    if (!addedPaths.has(path) && /\.(?:ts|tsx|js|mjs)$/.test(path)) {
      const diff = runCommand(['git', 'diff', '--cached', '--unified=0', '--', path], root)
      if (diff.exitCode !== 0) {
        console.error(diff.stderr.trim())
        return 1
      }
      if (onlyCommentChanges(diff.stdout)) continue
    }
    gatePaths.push(path)
  }
  if (!requiresLiveGate(gatePaths)) {
    const exemptedCount = paths.filter((path) => requiresLiveGate([path])).length
    console.log(
      exemptedCount > 0
        ? `✓ Gate en vivo: no aplica (solo comentarios en ${exemptedCount} archivos)`
        : '✓ Gate en vivo: no aplica al diff staged',
    )
    return 0
  }

  console.error('✗ Cambio de dashboard/config sin cierre archivado con evidencia.')
  console.error(
    '  Poda el ítem de PLAN.md y añade su entrada [x] en docs/done/ en el mismo commit.',
  )
  return 1
}

if (import.meta.main) process.exit(main())
