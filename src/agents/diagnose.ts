/**
 * src/agents/diagnose.ts
 *
 * S25.1 — Agente de diagnóstico de fallos.
 * Lee los últimos 3 runs de un task fallido, consulta al rol Auxiliary (barato) para
 * detectar el patrón de fallo, y devuelve una sugerencia estructurada.
 * NO ejecuta nada — solo sugiere. El usuario aplica la sugerencia.
 *
 * S25.2 — Output estructurado: patrón + sugerencia concreta.
 */

import { loadOrcheConfig } from '../config/load.ts'
import { getProject } from '../db/projects.ts'
import {
  type RunFailureKind,
  type RunRecord,
  listRunsByTaskId as realListRunsByTaskId,
} from '../db/runs.ts'
import {
  diagnoseCheckLine,
  diagnosePromptText,
  diagnoseRunBlock,
  diagnoseSystemText,
} from '../prompts/run-text.ts'
import { calcCost } from '../router/pricing.ts'
import { clientFromAssignment, roleClient } from '../router/role-runner.ts'
import { redactSensitive } from '../security/secrets.ts'
import { loadTasks as realLoadTasks } from '../tasks/loader.ts'

type LoadTasksFn = (root: string) => {
  tasks: Array<{ id: string; description: string; retry_reason?: string }>
}
type ListRunsByTaskIdFn = (taskId: string, projectId: string | null) => RunRecord[]

export type FailurePattern =
  | 'deterministic_check'
  | 'qa_specific_criterion'
  | 'parse_error'
  | 'rate_limit'
  | 'scope_creep'
  | 'unknown'

export interface DiagnoseResult {
  taskId: string
  pattern: FailurePattern
  confidence: 'high' | 'medium' | 'low'
  suggestion: string
  details: string
  /** Costo real USD de la llamada de diagnóstico — AR.3: el caller (graph-runner) lo necesita para no subcontar el circuit breaker. */
  usdCost: number
  /** result crudo (sin truncar) del run fallido más reciente — el motivo real del fallo, no el resumen del LLM diagnóstico */
  lastErrorResult?: string
}

const FAILURE_SUGGESTIONS = {
  parse: 'Return each output in a <<<FILE:path>>>...<<<ENDFILE>>> block.',
  contract: 'Restrict edits to the declared output paths.',
  output_missing: 'Create every declared output before completing the task.',
  integrity: 'Address the integrity signals recorded for the affected files.',
  check: 'Fix the failing deterministic check using its recorded output.',
  integration_blocked:
    'Keep the approved work and wait for the user to resolve the overlapping edits.',
  base_moved: 'Keep the approved work and use Apply once the project base is stable.',
  verifier: 'Restore the verifier using the recorded command and reason before retrying.',
  qa: 'Address the failed acceptance criterion before retrying.',
  merge_conflict:
    'Resolve the conflict markers in the listed files, keeping the base branch changes, then retry.',
  browser: 'Install a browser from Settings, then retry; the task itself did not fail.',
  unexpected: 'Inspect the internal error and fix the failing operation before retrying.',
  quota: 'Restore provider usage credits before retrying.',
  'rate-limit': 'Wait for the provider rate limit to reset before retrying.',
  auth: 'Sign in to the provider again before retrying.',
  network: 'Restore the network connection before retrying.',
  overloaded: 'Wait for provider capacity before retrying.',
  'invalid-model': 'Select a model available to the configured provider.',
  'no-response': 'Check provider availability before retrying.',
  'process-exit': 'Inspect the CLI exit details and fix the process failure.',
  timeout: 'Check the provider response time and adjust the timeout before retrying.',
  unknown: 'Read the recorded provider error and resolve it before retrying.',
} satisfies Record<RunFailureKind, string>

export function buildDiagnosePrompt(
  taskId: string,
  description: string,
  runs: RunRecord[],
): string {
  const runsBlock = runs
    .map((r, i) => {
      const checks = parseJson<
        Array<{ cmd: string; exitCode: number; elapsedMs: number; timedOut?: boolean }>
      >(r.checks_json, [])
      const checksStr =
        checks.length > 0
          ? checks
              .map((c) =>
                diagnoseCheckLine({
                  cmd: redactSensitive(c.cmd),
                  exitCode: String(c.exitCode),
                  elapsedMs: String(c.elapsedMs),
                  timedOut: c.timedOut ? ' TIMED_OUT' : '',
                }),
              )
              .join('\n')
          : '  (none)'

      return diagnoseRunBlock({
        index: String(i + 1),
        createdAt: r.created_at,
        status: redactSensitive(r.status),
        model: redactSensitive(r.model),
        provider: redactSensitive(r.provider),
        inputTokens: String(r.input_tokens),
        outputTokens: String(r.output_tokens),
        cost: r.usd_unknown ? 'unknown' : `$${r.usd_cost.toFixed(6)}`,
        elapsedMs: String(r.elapsed_ms),
        qaVerdict: redactSensitive(r.qa_verdict ?? 'N/A'),
        qaReason: redactSensitive(r.qa_reason ?? 'N/A'),
        result: redactSensitive(r.result ?? 'N/A'),
        filesAttempted: redactSensitive(r.files_attempted ?? 'N/A'),
        filesBlocked: redactSensitive(r.files_blocked ?? 'N/A'),
        checks: checksStr,
      })
    })
    .join('\n')

  return diagnosePromptText({
    taskId: redactSensitive(taskId),
    description: redactSensitive(description),
    runs: runsBlock,
  })
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/**
 * Diagnose why a task failed permanently by analyzing its last 3 runs.
 * @param taskId The task ID from tasks.yaml
 * @param root Project root directory
 * @param modelOverride Optional model override — API model via OpenRouter (default: the Auxiliary role)
 */
export async function diagnoseTask(
  taskId: string,
  root: string,
  modelOverride?: string,
  loadTasksFn?: LoadTasksFn,
  listRunsByTaskIdFn?: ListRunsByTaskIdFn,
): Promise<DiagnoseResult> {
  const loadTasks_ = loadTasksFn ?? realLoadTasks
  const listRuns_ = listRunsByTaskIdFn ?? realListRunsByTaskId
  const file = loadTasks_(root)
  const task = file.tasks.find((t: { id: string }) => t.id === taskId)
  if (!task) throw new Error(`Task "${taskId}" not found in tasks.yaml`)

  const runs = listRuns_(taskId, getProject(root)?.id ?? null).slice(0, 3)
  if (runs.length === 0) {
    // Bug real (2026-07-16): un fallo en mergeWorktreeBack() DESPUÉS de que
    // QA ya pasó (harness.ts, camino de éxito) lanza antes de insertRun() —
    // el intento cuesta dinero real pero no deja fila en `runs`. Antes esto
    // hacía throw() → 404 → el front descartaba el error en silencio y el
    // panel de diagnosis nunca se abría (ver PLAN.md Bloque F.4). Con
    // retry_reason presente (tasks.yaml sí lo tiene siempre) se sintetiza un
    // diagnóstico sin gastar una llamada al rol Auxiliary — el motivo real YA está
    // en el mensaje de error del harness.
    if (task.retry_reason) {
      return {
        taskId,
        pattern: 'unknown',
        confidence: 'high',
        suggestion:
          'Failure happened after QA passed (worktree merge-back), not during generation — no LLM run was recorded. See the exact error and manual-fix commands below.',
        details: task.retry_reason,
        usdCost: 0,
        lastErrorResult: task.retry_reason,
      }
    }
    throw new Error(`No runs found for task "${taskId}"`)
  }

  const lastErrorResult = runs.find((r) => r.status === 'failed' || r.status === 'blocked')?.result
    ? redactSensitive(runs.find((r) => r.status === 'failed' || r.status === 'blocked')!.result!)
    : undefined

  const failedRun = runs.find((run) => run.status === 'failed' || run.status === 'blocked')
  if (failedRun?.failure_kind) {
    const kind = failedRun.failure_kind
    const pattern: FailurePattern =
      kind === 'check'
        ? 'deterministic_check'
        : kind === 'qa'
          ? 'qa_specific_criterion'
          : kind === 'parse'
            ? 'parse_error'
            : kind === 'rate-limit' || kind === 'quota'
              ? 'rate_limit'
              : 'unknown'
    return {
      taskId,
      pattern,
      confidence: 'high',
      usdCost: 0,
      details: lastErrorResult ?? '',
      lastErrorResult,
      suggestion: FAILURE_SUGGESTIONS[kind],
    }
  }

  const client = modelOverride
    ? clientFromAssignment('auxiliary', { agent: 'api', model: modelOverride }, { cwd: root })
    : roleClient(loadOrcheConfig(root), 'auxiliary', { cwd: root })
  const resp = await client.provider.chat({
    model: client.model,
    system: diagnoseSystemText(),
    messages: [{ role: 'user', content: buildDiagnosePrompt(taskId, task.description, runs) }],
  })

  const usdCost = calcCost(resp.model, resp.inputTokens, resp.outputTokens)

  const jsonMatch = resp.text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    return {
      taskId,
      pattern: 'unknown',
      confidence: 'low',
      suggestion:
        'Could not parse LLM diagnostic response. Read the run details manually with: orchestos runs --detail <run-id>',
      details: `LLM returned unparseable response: ${resp.text.slice(0, 200)}`,
      usdCost,
      lastErrorResult,
    }
  }

  try {
    const obj = JSON.parse(jsonMatch[0])
    const validPatterns: FailurePattern[] = [
      'deterministic_check',
      'qa_specific_criterion',
      'parse_error',
      'rate_limit',
      'scope_creep',
      'unknown',
    ]
    const pattern = validPatterns.includes(obj.pattern)
      ? (obj.pattern as FailurePattern)
      : 'unknown'
    const confidence = ['high', 'medium', 'low'].includes(obj.confidence)
      ? (obj.confidence as 'high' | 'medium' | 'low')
      : 'low'
    return {
      taskId,
      pattern,
      confidence,
      suggestion: typeof obj.suggestion === 'string' ? obj.suggestion : 'No suggestion provided.',
      details: typeof obj.details === 'string' ? obj.details : 'No details provided.',
      usdCost,
      lastErrorResult,
    }
  } catch {
    return {
      taskId,
      pattern: 'unknown',
      confidence: 'low',
      suggestion:
        'Could not parse LLM diagnostic response. Read the run details manually with: orchestos runs --detail <run-id>',
      details: `JSON parse error on: ${jsonMatch[0].slice(0, 200)}`,
      usdCost,
      lastErrorResult,
    }
  }
}
