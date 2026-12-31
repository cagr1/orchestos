import { formatElapsed } from '../components/thread/thinking'
import { msg, t } from '../i18n'
import { serverError } from '../i18n/server-messages'
import type { FileDiffEntry, QaEvaluationItem, RunItem } from '../types/orchestos'

interface RunRow {
  id: string
  projectId?: string | null
  taskId: string | null
  prompt?: string
  allowedOutputs?: string[]
  filesAttempted?: string[]
  filesAuthorized?: string[]
  filesBlocked?: string[]
  checks?: Array<{
    cmd: string
    exitCode: number
    elapsedMs: number
    timedOut?: boolean
    stderr?: string
    stdout?: string
  }>
  status: RunItem['status']
  failureKind: RunItem['failureKind']
  qaVerdict: RunItem['qaVerdict']
  qaReason?: string | null
  result?: string | null
  executorReply?: string | null
  qaModel?: string | null
  screenshots?: string[]
  scenarios?: RunItem['scenarios']
  deadClicks?: RunItem['deadClicks']
  qaCriteria?: Array<{
    text: string
    pass: boolean
    unverified?: boolean
    kind?: string
    source?: 'judge'
    reason?: string
    design?: boolean
    evidence?: { file: string; excerpt: string } | { source: 'check' | 'browser'; detail: string }
  }>
  model: string
  provider: string
  inputTokens: number
  outputTokens: number
  costUsd: number | null
  knownCostUsd?: number
  elapsedMs: number
  engine: RunItem['engine'] | null
  iterations: number | null
  fileDiffs: FileDiffEntry[]
  integrity_json?: string | null
  commitSha?: string | null
  revertedSha?: string | null
  revertedAt?: string | null
  costBreakdown: RunItem['costBreakdown']
  contextWarnings: RunItem['contextWarnings']
  createdAt: string
}

/** Runs más recientes que pide la vista; con esta cuenta puede haber más. */
export const RUNS_PAGE = 50

async function listRunRows(projectId: string): Promise<RunRow[]> {
  const response = await fetch(`/api/runs?limit=${RUNS_PAGE}`, {
    headers: { 'x-orchestos-project-id': projectId },
  })
  if (!response.ok) throw new Error(serverError(null, response.status))
  return response.json() as Promise<RunRow[]>
}

const QA_VERDICT = msg('QA verdict: {verdict}')
const UNVERIFIED = msg('Unverified — {reason}')

const FILLERS = [
  msg('QA: did not run'),
  msg('No reason recorded'),
  msg('no evidence in written files'),
]

/** Traduce solo las frases que pone OrchestOS; el criterio y el motivo del revisor quedan igual. */
export function evidenceText(text: string): string {
  for (const [key, hole] of [
    [QA_VERDICT, 'verdict'],
    [UNVERIFIED, 'reason'],
  ] as const) {
    const prefix = key.replace(`{${hole}}`, '')
    if (text.startsWith(prefix)) return t(key, { [hole]: evidenceText(text.slice(prefix.length)) })
  }
  return FILLERS.includes(text) ? t(text) : text
}

export function mapRunRow(row: RunRow): RunItem {
  const duration = row.elapsedMs > 0 ? formatElapsed(row.elapsedMs) : '—'
  const qaEvaluation: QaEvaluationItem[] = [
    row.qaVerdict && (row.qaVerdict === 'skipped' || row.qaModel)
      ? {
          kind: row.qaVerdict === 'skipped' ? ('skipped' as const) : ('judge' as const),
          criterion:
            row.qaVerdict === 'skipped'
              ? msg('QA: did not run')
              : QA_VERDICT.replace('{verdict}', row.qaVerdict),
          passed: row.qaVerdict === 'pass',
          rationale: row.qaReason || msg('No reason recorded'),
        }
      : null,
    ...(row.qaCriteria || []).map((c): QaEvaluationItem => {
      const source =
        c.source ?? (c.evidence && 'source' in c.evidence ? c.evidence.source : undefined)
      const label =
        source === 'judge'
          ? c.kind === 'visual'
            ? (msg('Screenshot') as 'Screenshot')
            : (msg('Judgment') as 'Judgment')
          : source === 'check'
            ? (msg('Checked') as 'Checked')
            : source === 'browser'
              ? (msg('Browser') as 'Browser')
              : undefined
      const reason =
        c.reason ??
        (c.evidence
          ? 'source' in c.evidence
            ? `${c.evidence.source}: ${c.evidence.detail}`
            : `${c.evidence.file}: ${c.evidence.excerpt}`
          : msg('no evidence in written files'))
      return {
        kind: 'criterion',
        criterion: c.text,
        passed: c.pass,
        criterionKind: c.kind,
        ...(c.design ? { design: true } : {}),
        source,
        label,
        ...(c.reason && (!c.pass || c.unverified) ? { note: c.reason } : {}),
        rationale: c.unverified ? UNVERIFIED.replace('{reason}', () => reason) : reason,
      }
    }),
  ].filter((item): item is NonNullable<typeof item> => item !== null)
  return {
    id: row.id,
    taskId: row.taskId || '',
    taskDescription: row.prompt?.split(/\r?\n/, 1)[0] || row.taskId || '—',
    status: row.status,
    failureKind: row.failureKind ?? null,
    qaVerdict: row.qaVerdict,
    qaModel: row.qaModel ?? null,
    ...(row.status !== 'done' && row.result ? { failureReason: row.result } : {}),
    ...(row.executorReply ? { executorReply: row.executorReply } : {}),
    model: row.model,
    agentModel:
      row.engine?.startsWith('cli:') && row.model === 'default'
        ? `${row.provider} · default`
        : row.model,
    provider: row.provider,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    tokensUsed: row.inputTokens + row.outputTokens,
    costUsd: row.costUsd,
    ...(row.knownCostUsd !== undefined ? { knownCostUsd: row.knownCostUsd } : {}),
    elapsedMs: row.elapsedMs,
    duration,
    engine: row.engine || 'single-shot',
    iterations: row.iterations || 1,
    deterministicChecks: (row.checks || []).map((check) => ({
      name: check.cmd,
      command: check.cmd,
      passed: check.exitCode === 0 && !check.timedOut,
      durationMs: check.elapsedMs,
      exitCode: check.exitCode,
      output: [check.stderr, check.stdout].filter(Boolean).join('\n'),
    })),
    qaEvaluation,
    projectId: row.projectId,
    scenarios: row.scenarios,
    deadClicks: row.deadClicks,
    screenshots: row.screenshots?.map((name) => ({
      name,
      url: `/api/runs/${encodeURIComponent(row.id)}/screenshots/${encodeURIComponent(name)}?project=${encodeURIComponent(row.projectId ?? 'none')}`,
    })),
    filesAttempted: row.filesAttempted || [],
    filesAuthorized: row.filesAuthorized || [],
    filesBlocked: row.filesBlocked || [],
    fileDiffs: row.fileDiffs,
    integrity_json: row.integrity_json,
    commitSha: row.commitSha,
    revertedSha: row.revertedSha,
    revertedAt: row.revertedAt,
    outputSlice: row.allowedOutputs || [],
    costBreakdown: row.costBreakdown,
    contextWarnings: row.contextWarnings,
    createdAt: row.createdAt,
  }
}

export async function listRuns(projectId: string): Promise<RunItem[]> {
  return (await listRunRows(projectId)).map(mapRunRow)
}

export async function getRun(runId: string, projectId: string): Promise<RunItem> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}`, {
    headers: { 'x-orchestos-project-id': projectId },
  })
  const body = (await response.json().catch(() => null)) as (RunRow & { error?: string }) | null
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
  if (!body) throw new Error(t('Run response was empty'))
  return mapRunRow(body)
}

export async function revertRun(
  runId: string,
  projectId: string,
): Promise<{ ok: true; revertedSha: string }> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/revert`, {
    method: 'POST',
    headers: { 'x-orchestos-project-id': projectId },
  })
  const body = (await response.json().catch(() => null)) as {
    ok?: true
    revertedSha?: string
    error?: string
    dirtyFiles?: string[]
    conflictFiles?: string[]
    residualFiles?: string[]
  } | null
  if (!response.ok) {
    const error = new Error(serverError(body?.error, response.status)) as Error & {
      status?: number
      dirtyFiles?: string[]
      conflictFiles?: string[]
      residualFiles?: string[]
    }
    error.status = response.status
    error.dirtyFiles = body?.dirtyFiles
    error.conflictFiles = body?.conflictFiles
    error.residualFiles = body?.residualFiles
    throw error
  }
  if (!body?.revertedSha) throw new Error(t('Revert response did not include revertedSha'))
  return { ok: true, revertedSha: body.revertedSha }
}

export interface PendingApproval {
  runId: string
  approvalId: string
  kind: 'command' | 'edit'
  detail: { command?: string; cwd?: string; diff?: string; files?: string[] }
}
export type ApprovalDecision = 'approve' | 'reject' | 'approve-always'

export async function getRunApprovals(
  runId: string,
  projectId: string,
): Promise<PendingApproval[]> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/approval`, {
    headers: { 'x-orchestos-project-id': projectId },
  })
  const body = (await response.json().catch(() => null)) as {
    pending?: PendingApproval[]
    error?: string
  } | null
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
  if (!body?.pending) throw new Error(t('Approval response was empty'))
  return body.pending
}

export async function resolveRunApproval(
  runId: string,
  projectId: string,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<void> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-orchestos-project-id': projectId },
    body: JSON.stringify({ approvalId, decision }),
  })
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
}
