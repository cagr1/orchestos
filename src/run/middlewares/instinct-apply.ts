/**
 * src/run/middlewares/instinct-apply.ts — S33.7
 *
 * Injects into the run context the lessons in use that share words with the task.
 */

import { realpathSync } from 'node:fs'
import { getProject } from '../../db/projects.ts'
import { relevantLessons } from '../../instincts/relevance.ts'
import { capLessons, listInUse, recordInjected } from '../../instincts/store.ts'
import { instinctBlockText } from '../../prompts/run-text.ts'
import { criterionText } from '../../tasks/schema.ts'
import type { MiddlewareFn, RunContext } from '../middleware.ts'

export const instinctApply: MiddlewareFn<RunContext> = async (ctx, next) => {
  let projectId: string | null = null
  try {
    // La raíz real del proyecto, no effectiveRoot: con sandbox este es un worktree
    // (<proyecto>/.orchestos/worktrees/<id>) que no es un proyecto registrado.
    projectId = getProject(realpathSync(ctx.opts.projectRoot))?.id ?? null
  } catch {}
  const { task } = ctx
  const taskText = [
    task.title,
    task.description,
    task.user_request?.text,
    ...(task.acceptance_criteria ?? []).map(criterionText),
    ...task.input,
    ...task.output,
  ].join('\n')
  const applicable = capLessons(relevantLessons(listInUse(projectId), taskText))
  ctx.instinctIds = applicable.map((i) => i.id)
  if (applicable.length > 0) {
    ctx.instinctBlock = instinctBlockText(
      applicable.map((i) => `- When ${i.trigger}: ${i.action}`).join('\n'),
    )
  }
  recordInjected(ctx.instinctIds)
  await next()
}
