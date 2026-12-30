import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_PLAN_BYTES = 1_048_576

interface PlanDoc {
  exists: boolean
  markdown: string
}

const emptyPlanDoc = (): PlanDoc => ({ exists: false, markdown: '' })

/** Read a project's PLAN.md for display, without its frontmatter. */
export function readPlanDoc(root: string): PlanDoc {
  const path = join(root, 'PLAN.md')
  let stat
  try {
    stat = statSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyPlanDoc()
    throw error
  }
  if (!stat.isFile()) return emptyPlanDoc()
  if (stat.size > MAX_PLAN_BYTES)
    throw new Error(`PLAN.md exceeds the 1 MB read limit (${stat.size} bytes)`)

  const source = readFileSync(path, 'utf8')
  if (Buffer.byteLength(source, 'utf8') > MAX_PLAN_BYTES)
    throw new Error('PLAN.md exceeds the 1 MB read limit')

  return { exists: true, markdown: source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '') }
}
