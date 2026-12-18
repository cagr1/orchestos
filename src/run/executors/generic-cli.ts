import { resolveTaskPolicy } from '../../agent-policy/turn-policy.ts'
import type { CustomCliConfig } from '../../config/schema.ts'
import { spawnCli, terminateTree } from '../process-tree.ts'
import { type AgentIdleOptions, pausedForInactivity, watchAgentIdle } from './agent-idle.ts'
import { taskCliEnv } from './task-cli-env.ts'
import { buildCliTaskPrompt } from './task-prompt.ts'
import type { ExecutorEngine } from './types.ts'
import { readWorktreeDiff } from './worktree-diff.ts'

/** A configured executable is trusted global input; arguments never pass through a shell. */
export function genericCliEngine(
  cli: CustomCliConfig,
  idleOptions: AgentIdleOptions = {},
): ExecutorEngine {
  return {
    async run(ctx, opts) {
      if (!ctx.worktree)
        throw new Error(
          `${cli.id} engine requires worktree sandbox mode — refusing to run an uncontrolled external process against the real project directory`,
        )
      const prompt = buildCliTaskPrompt(ctx, resolveTaskPolicy({ engine: 'generic' }))
      const templates = [
        ...cli.args,
        ...(ctx.model && ctx.model !== 'default'
          ? (cli.modelArgs ?? []).map((arg) => arg.replaceAll('{model}', ctx.model))
          : []),
      ]
      const promptInArgs = templates.some((arg) => arg.includes('{prompt}'))
      const args = templates.map((arg) => arg.replaceAll('{prompt}', prompt))
      const display = templates.map((arg) => arg.replaceAll('{prompt}', '<contract>'))
      let proc: ReturnType<typeof spawnCli<'ignore' | Blob, 'pipe', 'pipe'>>
      try {
        proc = spawnCli([cli.command, ...args], {
          cwd: ctx.effectiveRoot,
          env: taskCliEnv(cli.id, ctx.effectiveRoot),
          stdin: promptInArgs ? 'ignore' : new Blob([prompt]),
          stdout: 'pipe',
          stderr: 'pipe',
        })
      } catch (error) {
        throw new Error(`failed to spawn ${cli.id}: ${(error as Error).message}`, { cause: error })
      }
      let timedOut = false
      const idle = watchAgentIdle(
        () => {
          timedOut = true
          void terminateTree(proc)
        },
        opts.onStep,
        idleOptions,
      )
      const stdout = new Response(
        proc.stdout.pipeThrough(
          new TransformStream({
            transform(chunk, controller) {
              idle.touch()
              controller.enqueue(chunk)
            },
          }),
        ),
      ).text()
      const [out, err, code] = await Promise.all([
        stdout,
        new Response(proc.stderr).text(),
        proc.exited,
      ]).finally(() => idle.clear())
      if (timedOut) return pausedForInactivity(ctx.model)
      if (code !== 0)
        throw new Error(`${cli.id} failed (exit ${code}): ${(out + err).trim().slice(-600)}`)
      const files = readWorktreeDiff(ctx.effectiveRoot, ctx.task.output)
      return {
        files,
        finalText: out.trim(),
        iterations: 1,
        // Numeric storage is legacy; source=unknown is the durable measurement mark.
        inputTokens: 0,
        outputTokens: 0,
        usd: 0,
        costByIteration: [
          {
            label: `cli:${cli.id}`,
            model: ctx.model,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            source: 'unknown',
            binary: cli.command,
            args: display,
          },
        ],
        log: [
          `${cli.command} ${display.join(' ')}${promptInArgs ? '' : ' < <contract>'}`,
          `${files.length} file(s) changed in worktree; tokens and cost unknown`,
        ],
      }
    },
  }
}
