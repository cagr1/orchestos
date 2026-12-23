import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, sep } from 'node:path'
import { db } from '../db/sqlite.ts'
import { isProcessAlive } from './file-lock.ts'
import { realPathWithin } from './path-policy.ts'

export type ApprovalMode = 'supervised' | 'auto-edit' | 'full'
export type ApprovalDecision = 'approve' | 'reject' | 'approve-always'
type ApprovalResult = 'approve' | 'reject' | 'expired' | 'closed'
export interface ApprovalRequest {
  kind: 'command' | 'edit'
  detail: { command?: string; cwd?: string; diff?: string; files?: string[] }
  /** Classification and exact identity supplied by the adapter, never inferred from command names. */
  readOnly?: boolean
  commandKey?: string
  withinProject?: boolean
  /** Every file is in the agent's own temp folder; never grants anything about the project. */
  scratch?: boolean
}
export interface ApprovalAdapter {
  readonly runId: string
  readonly mode: ApprovalMode
  requestApproval(request: ApprovalRequest): Promise<'approve' | 'reject'>
  requestApprovalResult?(request: ApprovalRequest): Promise<ApprovalResult>
}
export interface PendingApproval extends ApprovalRequest {
  runId: string
  approvalId: string
}

/** Resolve existing ancestors too: a new file beneath a symlink must not inherit a grant. */
export function approvalPathWithin(projectRoot: string, path: string, cwd = projectRoot): boolean {
  try {
    const expanded = path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path
    if (path.startsWith('~') && expanded === path) return false
    return realPathWithin(projectRoot, isAbsolute(expanded) ? expanded : `${cwd}${sep}${expanded}`)
  } catch {
    return false
  }
}

/** Matches options between the program and its action too: `git -C dir push`, `npm --tag beta publish`. */
const publishes = (program: string, action: string) =>
  new RegExp(
    `\\b${program}(?:\\s+-[^\\s;&|]+(?:\\s+(?!${action}\\b)[^\\s;&|-][^\\s;&|]*)?)*\\s+${action}\\b`,
  )

export function isIrreversibleCommand(command: string | undefined): boolean {
  if (command === undefined) return false
  return (
    publishes('git', 'push').test(command) ||
    publishes('(?:npm|pnpm|yarn|bun)', '(?:npm\\s+)?publish').test(command) ||
    publishes('gh', '(?:release\\s+create|pr\\s+merge|repo\\s+delete)').test(command) ||
    publishes('(?:vercel|netlify)', 'deploy').test(command) ||
    /\b(vercel|netlify)\b[^\n]*--prod\b/.test(command) ||
    // `vercel` alone deploys.
    /\bvercel\s*(?:$|[;&|]|--yes\b)/.test(command)
  )
}

export function decideApproval(
  mode: ApprovalMode,
  request: ApprovalRequest,
  alwaysGranted: ReadonlySet<string>,
): 'auto-approve' | 'ask' {
  if (mode === 'full') return 'auto-approve'
  if (request.kind === 'command' && request.withinProject !== true) return 'ask'
  if (
    request.kind === 'command' &&
    mode === 'auto-edit' &&
    !isIrreversibleCommand(request.detail.command)
  )
    return 'auto-approve'
  if (request.kind === 'command' && request.readOnly === true) return 'auto-approve'
  if (request.kind === 'edit' && request.scratch === true && mode === 'auto-edit')
    return 'auto-approve'
  if (request.kind === 'edit')
    return request.withinProject === true && (mode === 'auto-edit' || alwaysGranted.has('edit'))
      ? 'auto-approve'
      : 'ask'
  return request.commandKey && alwaysGranted.has(`command:${request.commandKey}`)
    ? 'auto-approve'
    : 'ask'
}

interface SessionRow {
  id: string
  project_id: string | null
  task_id: string
  owner_pid: number
  active: number
  grants: string
}
interface ApprovalRow {
  id: string
  run_id: string
  request_json: string
  decision: ApprovalDecision | 'auto' | null
}
function event(runId: string, type: string, payload: unknown): void {
  db.run('INSERT INTO approval_events (run_id, type, payload_json) VALUES (?, ?, ?)', [
    runId,
    type,
    JSON.stringify(payload),
  ])
}
export function approvalEvents(runId: string): unknown[] {
  return db
    .query<{ type: string; payload_json: string }, [string]>(
      'SELECT type, payload_json FROM approval_events WHERE run_id = ? ORDER BY id',
    )
    .all(runId)
    .map((row) => ({ type: row.type, ...JSON.parse(row.payload_json) }))
}
export function finishApprovalRun(runId: string): void {
  db.transaction(() => {
    const pending = db
      .query<ApprovalRow, [string]>(
        'SELECT * FROM action_approvals WHERE run_id = ? AND decision IS NULL',
      )
      .all(runId)
    for (const row of pending) {
      db.run("UPDATE action_approvals SET decision = 'reject' WHERE id = ?", [row.id])
      event(runId, 'approval_resolved', { runId, approvalId: row.id, decision: 'reject' })
    }
    db.run('UPDATE approval_runs SET active = 0 WHERE id = ?', [runId])
  }).immediate()
}
export function getApprovalRun(runId: string): SessionRow | null {
  const row = db.query<SessionRow, [string]>('SELECT * FROM approval_runs WHERE id = ?').get(runId)
  if (row?.active && !isProcessAlive(row.owner_pid)) {
    finishApprovalRun(runId)
    row.active = 0
  }
  return row
}
export function activeApprovalRun(taskId: string, projectId: string | null): string | null {
  const rows = db
    .query<SessionRow, [string, string | null]>(
      'SELECT * FROM approval_runs WHERE task_id = ? AND project_id IS ? AND active = 1 ORDER BY rowid DESC',
    )
    .all(taskId, projectId)
  return rows.find((row) => getApprovalRun(row.id)?.active)?.id ?? null
}
export function pendingApprovals(runId: string): PendingApproval[] {
  getApprovalRun(runId)
  return db
    .query<ApprovalRow, [string]>(
      'SELECT * FROM action_approvals WHERE run_id = ? AND decision IS NULL ORDER BY rowid',
    )
    .all(runId)
    .map((row) => ({ runId, approvalId: row.id, ...JSON.parse(row.request_json) }))
}
export function resolveApproval(
  runId: string,
  approvalId: string,
  decision: ApprovalDecision,
): { scope: 'once' | 'task' } | null {
  const session = getApprovalRun(runId)
  if (!session?.active) return null
  return db
    .transaction(() => {
      const row = db
        .query<ApprovalRow, [string, string]>(
          'SELECT * FROM action_approvals WHERE id = ? AND run_id = ? AND decision IS NULL',
        )
        .get(approvalId, runId)
      if (!row) return null
      const request: ApprovalRequest = JSON.parse(row.request_json)
      const grant =
        request.kind === 'edit'
          ? request.withinProject === true
            ? 'edit'
            : undefined
          : request.commandKey
            ? `command:${request.commandKey}`
            : undefined
      const scope = decision === 'approve-always' && grant ? 'task' : 'once'
      if (scope === 'task') {
        const current = getApprovalRun(runId)!
        const grants = new Set<string>(JSON.parse(current.grants))
        grants.add(grant!)
        db.run('UPDATE approval_runs SET grants = ? WHERE id = ?', [
          JSON.stringify([...grants]),
          runId,
        ])
      }
      db.run('UPDATE action_approvals SET decision = ? WHERE id = ?', [decision, approvalId])
      event(runId, 'approval_resolved', { runId, approvalId, decision })
      return { scope } as { scope: 'once' | 'task' }
    })
    .immediate()
}

/** Nobody may be watching (a run launched from a terminal or by another agent): an unanswered
 * request is denied, like a headless CLI denies what it cannot ask, so the agent moves on. */
export const APPROVAL_TIMEOUT_MS = 10 * 60_000

export function describeRequest(request: ApprovalRequest): string {
  return request.kind === 'command'
    ? (request.detail.command ?? 'comando')
    : (request.detail.files?.join(', ') ?? 'edición')
}

/** Runs in the harness process: it sees requests from every route, including Claude's MCP child,
 * whose stderr nobody reads. */
export function watchPendingApprovals(
  runId: string,
  notify: (message: string) => void,
  { intervalMs = 1000, timeoutMs = APPROVAL_TIMEOUT_MS } = {},
): () => void {
  const seen = new Set<string>()
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
  const check = () => {
    for (const pending of pendingApprovals(runId)) {
      if (seen.has(pending.approvalId)) continue
      seen.add(pending.approvalId)
      notify(
        `Aprobación pendiente: ${describeRequest(pending)} — apruébala en el dashboard; sin respuesta se rechaza en ${minutes} min`,
      )
    }
  }
  const timer = setInterval(check, intervalMs)
  return () => clearInterval(timer)
}

/** Atomic with resolveApproval: a decision that lands first wins. */
function expireApproval(runId: string, approvalId: string): boolean {
  try {
    return db
      .transaction(() => {
        const changed = db.run(
          "UPDATE action_approvals SET decision = 'reject' WHERE id = ? AND decision IS NULL",
          [approvalId],
        ).changes
        if (changed) event(runId, 'approval_expired', { runId, approvalId, decision: 'reject' })
        return changed > 0
      })
      .immediate()
  } catch {
    // A busy DB must not crash the MCP child with the request still open; the loop retries.
    return false
  }
}

/** Task id of a Dev chat turn's run (run id = turn id); a task's `activeApprovalRun` never matches it. */
export const chatApprovalTaskId = (turnId: string) => `chat-turn:${turnId}`

/** What the turn in progress is waiting on; empty once it is answered or the turn ends. */
export function chatTurnApprovals(turnId: string): PendingApproval[] {
  const run = getApprovalRun(turnId)
  return run?.active && run.task_id === chatApprovalTaskId(turnId) ? pendingApprovals(turnId) : []
}

export function createApprovalRun(
  runId: string,
  taskId: string,
  projectId: string | null,
  mode: ApprovalMode,
  timeoutMs = APPROVAL_TIMEOUT_MS,
): ApprovalAdapter {
  db.run(
    'INSERT INTO approval_runs (id, task_id, project_id, owner_pid, active, grants) VALUES (?, ?, ?, ?, 1, ?)',
    [runId, taskId, projectId, process.pid, '[]'],
  )
  return approvalAdapterFor(runId, mode, timeoutMs)
}

/** Reconnect an MCP process to the run owned by the harness, preserving its grants and lifetime. */
export function approvalAdapterFor(
  runId: string,
  mode: ApprovalMode,
  timeoutMs = APPROVAL_TIMEOUT_MS,
): ApprovalAdapter {
  const requestApprovalResult = async (request: ApprovalRequest): Promise<ApprovalResult> => {
    const session = getApprovalRun(runId)
    if (!session?.active) return 'closed'
    const approvalId = randomUUID()
    const automatic =
      decideApproval(mode, request, new Set(JSON.parse(session.grants))) === 'auto-approve'
    db.transaction(() => {
      db.run(
        'INSERT INTO action_approvals (id, run_id, request_json, decision) VALUES (?, ?, ?, ?)',
        [approvalId, runId, JSON.stringify(request), automatic ? 'auto' : null],
      )
      event(
        runId,
        automatic ? 'approval_resolved' : 'approval_requested',
        automatic
          ? { runId, approvalId, decision: 'auto' }
          : { runId, approvalId, kind: request.kind, detail: request.detail },
      )
    }).immediate()
    if (automatic) return 'approve'
    // Monotonic: a wall-clock jump must not stretch or skip the wait.
    const deadline = performance.now() + timeoutMs
    for (;;) {
      const row = db
        .query<ApprovalRow, [string]>('SELECT * FROM action_approvals WHERE id = ?')
        .get(approvalId)
      if (!row) return 'closed'
      if (row.decision === 'reject') return getApprovalRun(runId)?.active ? 'reject' : 'closed'
      if (row.decision) return 'approve'
      if (performance.now() >= deadline && expireApproval(runId, approvalId)) return 'expired'
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  return {
    runId,
    mode,
    requestApprovalResult,
    async requestApproval(request) {
      return (await requestApprovalResult(request)) === 'approve' ? 'approve' : 'reject'
    },
  }
}
