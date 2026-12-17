import {
  citedEvidenceFiles,
  onlyCommentChanges,
  requiresLiveGate,
  runCommand,
} from './agent-governance.ts'
import { evidenceSectionFromIndex, stagedClosures } from './plan-gate.ts'

const LIVE_GATE_PHRASE = /Gate en vivo:.*(?:navegador|browser|Playwright)/i

function hasArchivedLiveGateEvidence(
  root: string,
  stagedPaths: string[],
  stagedBlobPaths: string[],
): boolean {
  const staged = new Set(stagedPaths)
  const blobs = new Set(stagedBlobPaths)
  const closed = stagedClosures(root)
  return (
    closed.length > 0 &&
    closed.every(({ text, evidenceHref }) => {
      const hasEvidence = (section: string) =>
        LIVE_GATE_PHRASE.test(section) &&
        citedEvidenceFiles(
          section
            .split('\n')
            .map((line) => `+${line}`)
            .join('\n'),
        ).some((path) => staged.has(path) && blobs.has(path))
      return (
        hasEvidence(text) ||
        Boolean(evidenceHref && hasEvidence(evidenceSectionFromIndex(evidenceHref, root).section))
      )
    })
  )
}

export function main(root = process.cwd()): number {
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

  const stagedBlobPaths = paths.filter(
    (path) =>
      runCommand(['git', 'cat-file', '-e', `:${path}`], root).exitCode === 0 &&
      runCommand(['git', 'cat-file', '-t', `:${path}`], root).stdout.trim() === 'blob',
  )
  let archived = false
  try {
    archived = hasArchivedLiveGateEvidence(root, paths, stagedBlobPaths)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
  }
  if (!archived) {
    console.error('✗ Cambio de dashboard/config sin cierre archivado con evidencia.')
    console.error(
      '  Poda el ítem de PLAN.md y añade su entrada [x] en docs/done/ en el mismo commit.',
    )
    console.error(
      '  Incluye Gate en vivo: con navegador, browser o Playwright y cita entre backticks un archivo de evidencia staged.',
    )
    return 1
  }
  console.log('✓ Gate en vivo documentado para dashboard/config')
  return 0
}

if (import.meta.main) process.exit(main())
