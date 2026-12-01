import type { ExecutorEngine } from './types.ts'

export function taskScopeLines(output: readonly string[]): string[] {
  return [
    `## SCOPE — Work until the task is finished and verified.`,
    `Files expected to change: ${output.join(', ')}. These are a guide, not a limit: edit any file the task needs and leave already correct files alone.`,
    `Run the project's build and tests and fix what fails.`,
    `Your work is preserved and a human reviews the diff, so you do not need to be conservative.`,
    `Read-only git commands (status, diff, log, show) are allowed. Never run commit, reset, checkout, rebase, push or other git writes: OrchestOS handles them.`,
    `Never modify .git/, .orchestos/ or orchestos.config.yaml. At the end, report what you changed, which checks you ran and their results, and what you could not verify.`,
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
