import { resolve } from 'node:path'
import { readBody, z } from '../../boundary/index.ts'
import { recordTurnCheck } from '../../chat/turn-checkpoints.ts'
import { CHECK_RESULT_TIMEOUT_MS } from '../../mcp/check-result.ts'
import { approvalAdapterFor } from '../../run/approvals.ts'
import { classifyCheckFailure } from '../../run/check-failure.ts'
import { runOneCheck, splitCommand } from '../../run/checks.ts'
import { claudeApprovalRequest } from '../../run/executors/claude-approval.ts'
import { redactSensitive } from '../../security/secrets.ts'
import { errorResponse } from '../http.ts'
import { claimGrant } from './verification.ts'

const OUTPUT_LIMIT = 4_000
const SHELL_OPERATORS = new Set(['|', '>', '<', ';', '&&', '||'])

export async function handleApiCheckResult(
  req: Request,
  project: { id: string | null; root: string },
  { timeoutMs = CHECK_RESULT_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<Response> {
  const body = await readBody(
    z
      .object({
        command: z.string().min(1),
        cwd: z.string().min(1).optional(),
        sessionId: z.string().min(1),
      })
      .strict(),
    req,
  )
  if (!body.ok) return errorResponse(body.error, 400)
  const { command, cwd, sessionId } = body.data
  const operator = splitCommand(command).find((part) => SHELL_OPERATORS.has(part))
  if (operator)
    return errorResponse(
      `Not run: there is no shell, so \`${operator}\` does not work. Pass one program with its arguments.`,
      422,
    )
  const claim = claimGrant('check_result', sessionId, project, req.signal)
  if (!claim.ok) return errorResponse(`Check denied: ${claim.reason}`, 403)
  const { grant, signal } = claim
  try {
    if (grant.approval) {
      const decision = await approvalAdapterFor(grant.turnId, grant.approval).requestApproval(
        claudeApprovalRequest(
          { tool_name: 'Bash', input: { command } },
          resolve(grant.root, cwd ?? '.'),
        ),
      )
      if (decision !== 'approve') return errorResponse('Not run: permission rejected', 403)
    }
    const before = claim.revoked()
    if (before || signal.aborted)
      return errorResponse(`Check denied: ${before || 'the turn has ended'}`, 403)
    const result = await runOneCheck({ cmd: command, cwd, timeout_ms: timeoutMs }, grant.root, {
      signal,
      toolchainEnv: true,
      outputLimit: OUTPUT_LIMIT,
    })
    const after = claim.revoked()
    if (after || signal.aborted)
      return errorResponse(`Check denied: ${after || 'the turn has ended'}`, 403)
    const failure = result.timedOut ? { verifier: 'timed out' } : classifyCheckFailure(result)
    const reason = failure === 'executor' ? undefined : redactSensitive(failure.verifier)
    const output = redactSensitive([result.stdout, result.stderr].filter(Boolean).join('\n')).slice(
      -OUTPUT_LIMIT,
    )
    await recordTurnCheck(grant.turnId, grant.root, {
      command: redactSensitive(command),
      code: result.exitCode,
      output,
      ...(reason ? { reason } : {}),
    })
    const status = reason ?? `exited with code ${result.exitCode}`
    return new Response(`\`${command}\` ${status}\n${output}`, {
      headers: { 'x-check-passed': !reason && result.exitCode === 0 ? '1' : '0' },
    })
  } catch (error) {
    return errorResponse(
      `Check failed: ${error instanceof Error ? error.message : String(error)}`,
      500,
    )
  } finally {
    claim.release()
  }
}
