import { type GitProbe, systemGitProbe } from '../../chat/context-delta.ts'
import { getMemory } from '../../db/memory.ts'
import { getProject } from '../../db/projects.ts'
import { renderTaskProgress } from '../../prompts/task-text.ts'
import type { MiddlewareFn, RunContext } from '../middleware.ts'

const MAX_BLOCK_CHARS = 1500
const MAX_COMMITS = 5

export interface ProgressDeps {
  git?: GitProbe
}

/** The model line is bookkeeping for people; the next task only needs what was left behind. */
function dependencySummary(content: string): string {
  return content
    .split('\n')
    .filter((line) => !line.startsWith('Model:') && !line.startsWith('Attempts '))
    .map((line, index) => (index === 0 ? `- ${line}` : `  ${line}`))
    .join('\n')
}

export function createProgressContext(deps: ProgressDeps = {}): MiddlewareFn<RunContext> {
  return async (ctx, next) => {
    const projectId = ctx.opts.projectId ?? getProject(ctx.opts.projectRoot)?.id
    const dependencies = projectId
      ? ctx.task.depends_on.flatMap((id) => {
          const entry = getMemory(projectId, `task/${id}`)
          return entry ? [dependencySummary(entry.content)] : []
        })
      : []
    const paths = [...new Set([...ctx.task.output, ...ctx.task.input])]
    const commits = (deps.git ?? systemGitProbe).recentCommits(
      ctx.effectiveRoot,
      paths,
      MAX_COMMITS,
    )

    const block = renderTaskProgress(dependencies, commits)
    ctx.progressBlock =
      block.length > MAX_BLOCK_CHARS
        ? `${block.slice(0, MAX_BLOCK_CHARS - 1)}…`
        : block || undefined
    await next()
  }
}

export const progressContext = createProgressContext()
