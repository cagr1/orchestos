import { resolveTaskPolicy, type TaskPolicy } from '../../agent-policy/turn-policy.ts'
import { render } from '../../prompts/render.ts'
import cliGit from '../../prompts/task/cli-git.md' with { type: 'text' }
import cliScope from '../../prompts/task/cli-scope.md' with { type: 'text' }
import cliVerification from '../../prompts/task/cli-verification.md' with { type: 'text' }
import cliVerificationCommands from '../../prompts/task/cli-verification-commands.md' with {
  type: 'text',
}
import expectedOutputs from '../../prompts/task/expected-outputs.md' with { type: 'text' }
import protectedPaths from '../../prompts/task/protected-paths.md' with { type: 'text' }
import type { ExecutorEngine } from './types.ts'

type TaskPromptContext = Pick<
  Parameters<ExecutorEngine['run']>[0],
  | 'effectiveContext'
  | 'skillInstructions'
  | 'instinctBlock'
  | 'progressBlock'
  | 'task'
  | 'prompt'
  | 'verificationCommands'
>

export function taskExpectedOutputs(output: readonly string[]): string {
  return render(expectedOutputs.trimEnd(), { paths: output.join(', ') })
}

export function taskProtectedPaths(capitalize: boolean): string {
  return render(protectedPaths.trimEnd(), { verb: capitalize ? 'Never modify' : 'never modify' })
}

function verificationText(commands: readonly string[]): string {
  const base = cliVerification.trimEnd()
  if (!commands.length) return base
  const list = commands.map((command) => `- ${command}`).join('\n')
  return `${base}\n${render(cliVerificationCommands.trimEnd(), { commands: list })}`
}

export function taskScopeLines(
  output: readonly string[],
  policy: TaskPolicy = resolveTaskPolicy({ engine: 'external' }),
  commands: readonly string[] = [],
): string[] {
  if (policy.write !== 'worktree') return []
  const shell = policy.shell === 'own'
  const vars = {
    expectedOutputs: taskExpectedOutputs(output),
    verification: shell ? verificationText(commands) : '',
    git: shell ? cliGit.trimEnd() : '',
    protectedPaths: taskProtectedPaths(true),
  }
  return cliScope
    .trimEnd()
    .split('\n')
    .map((line) => render(line, vars))
    .filter(Boolean)
}

export function buildTaskSystemPrompt(
  ctx: TaskPromptContext,
  instructions: readonly string[],
): string {
  return [
    ctx.effectiveContext,
    ctx.skillInstructions,
    ctx.instinctBlock,
    ctx.progressBlock,
    ...instructions,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function buildCliTaskPrompt(
  ctx: TaskPromptContext,
  policy: TaskPolicy = resolveTaskPolicy({ engine: 'generic' }),
): string {
  return [
    buildTaskSystemPrompt(ctx, taskScopeLines(ctx.task.output, policy, ctx.verificationCommands)),
    ctx.prompt.userContent,
  ]
    .filter(Boolean)
    .join('\n\n')
}
