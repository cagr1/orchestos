import type { CheckResult } from './checks.ts'
import { PathPolicyError } from './path-policy.ts'
import { VerificationDenied, type VerificationResult } from './verification.ts'

type CheckFailure = 'executor' | { verifier: string }

const missingCommand =
  /^(?:Executable not found in \$PATH: .+|command not found(?:: \S+)?|(?:\S*sh|\S+\.sh): (?:\d+: )?\S+: (?:command )?not found|(?:(?:[\w -]+ binary )?"?[\w./-]+"? )?not found in \$?PATH\b.*)$/i

export function classifyCheckFailure(
  result: CheckResult | VerificationResult | Error,
): CheckFailure {
  if (result instanceof Error) {
    if (
      result instanceof VerificationDenied ||
      (result instanceof PathPolicyError && !/is not a directory/.test(result.message)) ||
      (result as NodeJS.ErrnoException).code === 'ENOENT' ||
      missingCommand.test(result.message)
    )
      return { verifier: result.message }
    return 'executor'
  }
  if (result.verifierFailure) return { verifier: result.verifierFailure }
  // Una ejecución colgada se cobra salvo evidencia de que el timeout ocurrió antes del spawn.
  if (result.timedOut) return 'executor'
  // Solo el 127 del shell dice "comando ausente"; un texto parecido con otro código es salida del proyecto.
  if (result.exitCode !== 127) return 'executor'
  const output = 'stderr' in result ? result.stderr : result.output
  const diagnostic = output
    .split('\n')
    .map((line) => line.trim())
    .find((line) => missingCommand.test(line))
  return { verifier: diagnostic ?? 'command not found (exit 127)' }
}
