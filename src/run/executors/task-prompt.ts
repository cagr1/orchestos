import type { ExecutorEngine } from './types.ts'

export function taskScopeLines(output: readonly string[]): string[] {
  return [
    `## SCOPE`,
    `Files expected to change: ${output.join(', ')}. This is a guide, not a limit: edit any other file the task really needs, and leave expected files alone if they are already correct.`,
    `Never modify .git/, .orchestos/ or orchestos.config.yaml.`,
    `Before finishing, run the project's build and tests if they exist and fix what fails. Then say what you changed, which checks you ran and their result. Do not run git commands yourself.`,
  ]
}

export function buildCliTaskPrompt(ctx: Parameters<ExecutorEngine['run']>[0]): string {
  return [
    ctx.effectiveContext,
    ctx.skillInstructions,
    ctx.instinctBlock,
    ...taskScopeLines(ctx.task.output),
    ctx.prompt.userContent,
  ]
    .filter(Boolean)
    .join('\n\n')
}
