import { db } from './sqlite.ts'
import type { TaskLaunchOutcome } from './task-launches.ts'

interface TaskFollowupInput {
  session_id: string
  project_id: string | null
  root: string
  task_id: string
  launch_id: string
  outcome: TaskLaunchOutcome
  reason: string | null
  task_status: string
  evidence: string
}

export interface ChatFollowup extends TaskFollowupInput {
  id: number
  attempts: number
}

export function insertChatFollowup(input: TaskFollowupInput): void {
  db.run(
    `INSERT OR IGNORE INTO chat_followups
      (session_id, project_id, root, task_id, launch_id, outcome, reason, task_status, evidence, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.session_id,
      input.project_id,
      input.root,
      input.task_id,
      input.launch_id,
      input.outcome,
      input.reason,
      input.task_status,
      input.evidence,
      new Date().toISOString(),
    ],
  )
}

export function listPendingChatFollowups(): ChatFollowup[] {
  return db
    .query<ChatFollowup, []>(
      "SELECT * FROM chat_followups WHERE status = 'pending' ORDER BY created_at, id",
    )
    .all()
}

export function hasChatFollowupWork(sessionId: string): boolean {
  return Boolean(
    db
      .query(
        `SELECT 1 FROM chat_followups WHERE session_id = ?1 AND status = 'pending'
     UNION ALL SELECT 1 FROM task_run_watch WHERE session_id = ?1 AND launch_id IS NOT NULL LIMIT 1`,
      )
      .get(sessionId),
  )
}

export function chatFollowupRecoveryCount(event: ChatFollowup): number {
  return (
    db
      .query<{ count: number }, [string, string, number]>(
        `SELECT COUNT(*) AS count FROM chat_followups
     WHERE root = ?1 AND task_id = ?2 AND outcome <> 'completed' AND status = 'delivered'
       AND id < ?3 AND id > COALESCE((
         SELECT MAX(id) FROM chat_followups
         WHERE root = ?1 AND task_id = ?2 AND outcome = 'completed' AND id < ?3
       ), 0)`,
      )
      .get(event.root, event.task_id, event.id)?.count ?? 0
  )
}

export function isChatFollowupPending(id: number): boolean {
  return Boolean(
    db.query("SELECT 1 FROM chat_followups WHERE id = ? AND status = 'pending'").get(id),
  )
}

export function markChatFollowup(
  id: number,
  status: 'delivered' | 'skipped',
  skipReason: string | null = null,
  turnId: string | null = null,
): boolean {
  return (
    db.run(
      `UPDATE chat_followups SET status = ?, skip_reason = ?, turn_id = ?, delivered_at = ?
     WHERE id = ? AND status = 'pending'`,
      [status, skipReason, turnId, status === 'delivered' ? new Date().toISOString() : null, id],
    ).changes === 1
  )
}

/** The user pressed Stop: results already waiting must not open another turn. Their report stays in the chat. */
export function skipPendingChatFollowups(sessionId: string, reason: string): void {
  db.run(
    "UPDATE chat_followups SET status = 'skipped', skip_reason = ? WHERE session_id = ? AND status = 'pending'",
    [reason, sessionId],
  )
}

export function recordChatFollowupError(id: number, error: string): void {
  db.run(
    `UPDATE chat_followups SET attempts = attempts + 1,
       status = CASE WHEN attempts >= 2 THEN 'skipped' ELSE status END,
       skip_reason = CASE WHEN attempts >= 2 THEN ? ELSE NULL END
     WHERE id = ? AND status = 'pending'`,
    [error, id],
  )
}
