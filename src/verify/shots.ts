import { realpathSync, statSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import { validPreviewShotName } from '../preview/paths.ts'

export function verifyTaskDir(taskId: string): string {
  const name = taskId.replace(/[^\w.-]/g, '_')
  return !name || name === '.' || name === '..' ? '_' : name
}

export function resolveVerifyPath(path: string): string | undefined {
  try {
    const root = join(realpathSync(orchestosDir()), 'verify')
    const target = join(root, path)
    // Reject links at every level, including a linked verify directory.
    return target.startsWith(root + sep) && realpathSync(target) === target ? target : undefined
  } catch {
    return undefined
  }
}

const shotChecksSchema = z.array(z.object({ verifyShots: z.array(z.string()).optional() }))

export function recordedVerifyShots(run: {
  id: string
  project_id: string | null
  task_id: string | null
  checks_json?: string | null
}): string[] {
  if (!run.task_id || !run.checks_json) return []
  const checks = parseJson(shotChecksSchema, run.checks_json)
  if (!checks.ok) return []
  const project = run.project_id ?? 'local'
  const task = verifyTaskDir(run.task_id)
  return checks.data
    .flatMap(({ verifyShots }) => verifyShots ?? [])
    .filter((path) => {
      const [projectDir, taskDir, attempt, runDir, name, ...extra] = path.split(sep)
      return (
        projectDir === project &&
        taskDir === task &&
        /^\d+$/.test(attempt ?? '') &&
        runDir === run.id &&
        /^[\w-]+$/.test(runDir) &&
        !!name &&
        validPreviewShotName(name) &&
        extra.length === 0
      )
    })
}

export function verifyShotFile(path: string): string | undefined {
  if (!validPreviewShotName(basename(path))) return undefined
  const file = resolveVerifyPath(path)
  return file && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined
}
