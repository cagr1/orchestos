import { randomUUID } from 'node:crypto'
import { parseJson, z } from '../boundary/index.ts'
import type { ContextSnapshot, WorktreeEntries } from '../chat/context-delta.ts'
import type { AgentChoice } from '../config/schema.ts'
import type { CutReport } from '../dashboard/cut-check.ts'
import { isRunFailureKind, type RunFailureKind } from './runs.ts'
import { db } from './sqlite.ts'

const cutReportSchema: z.ZodType<CutReport> = z.object({
  baseHead: z.string().nullable(),
  dirty: z.array(z.string()),
  dirtyTotal: z.number(),
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().nullable(),
  behind: z.number().nullable(),
  lock: z.enum(['released', 'held', 'held-by-other', 'none']),
  handoff: z.string().nullable(),
  checkFailed: z.boolean().optional(),
})

export type ChatSessionMode = 'chat' | 'code'

export interface ChatSessionRecord {
  id: string
  project_id: string | null
  agent: AgentChoice
  mode: ChatSessionMode
  title: string
  created_at: string
  updated_at: string
  archived_at: string | null
}

interface StoredChatMessage {
  id: number
  session_id: string
  agent?: string | null
  origin?: 'task-event' | null
  role: 'user' | 'assistant'
  content: string
  model: string | null
  task_id: string | null
  // R.4-bis — lo que la respuesta en vivo ya sabía sobre autoTask.held, para
  // que un restore (recarga) pueda distinguir "tarea held" de "tarea normal
  // ya en ejecución" en vez de perder esa distinción al persistir solo task_id.
  task_held: number | null
  existing_files: string | null
  turn_id: string | null
  cut_report: string | null
  // ERP.4.13 — JSON del reporte de fin de tarea (`TaskReportData`); null en mensajes normales
  task_report: string | null
  stopped?: number
  created_at: string
}

/** Datos estructurados de un reporte de fin de tarea. */
export interface TaskDiagnosis {
  kind?: RunFailureKind
  cause?: string
  failedCheck?: { command: string; output?: string }
  qaReasons?: string[]
  executorReport?: string
  runId?: string
}

export interface TaskReportData {
  executor?: {
    ran: string
    configured?: string
    reason: 'no-executor-role' | 'no-judgment-level' | 'mismatch'
  }
  diagnosis?: TaskDiagnosis
  interrupted?: boolean
  outcome: string
  approvalMode?: 'supervised' | 'auto-edit' | 'full'
  requestedApprovalMode?: 'supervised' | 'auto-edit' | 'full'
  approvalCli?: string
  dirtyFiles?: string[]
  attempt?: number
  maxAttempts?: number
  provider?: string
  model?: string
  /** ERP.7.2a: run que cerró la tarea; permite deshacerla. */
  runId?: string
  summary?: string
  /** Revisor sin asignar: revisó el mismo modelo; `alternative` = otro CLI instalado que el usuario puede elegir. */
  /** Revisión que corrió: `sameModel` = Ejecutor y Revisor efectivos coinciden; si no, `reviewer` nombra al agente. */
  review?: {
    sameModel: boolean
    sameProvider?: boolean
    reviewer?: string
    alternative?: { id: string; label: string }
  }
  /** Terminó sin revisor y sin ningún criterio comprobado. */
  unreviewed?: boolean
  /** Lo que el juez objetó de un trabajo ya terminado. */
  notes?: string[]
  /** Every note is a design matter: the user decides, nothing is wrong. */
  designOnly?: boolean
  /** Archivos sin commit que el run dejó fuera de su copia y siguen sucios. */
  excludedFiles?: number
}

export interface ChatMessageRecord
  extends Omit<
    StoredChatMessage,
    'task_held' | 'existing_files' | 'task_report' | 'cut_report' | 'stopped'
  > {
  task_held: boolean
  existing_files: string[]
  cutReport?: CutReport
  taskReport?: TaskReportData
  stopped?: boolean
}

interface CreateChatSessionInput {
  projectId?: string | null
  agent: AgentChoice
  mode?: ChatSessionMode
  title?: string
}

interface AppendChatExchangeInput {
  sessionId: string
  userContent: string
  assistantContent: string
  model?: string | null
  taskId?: string | null
  taskHeld?: boolean
  existingFiles?: string[]
  turnId?: string | null
}

function parseStringArray(value: string | null): string[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : []
  } catch {
    return []
  }
}

function parseTaskDiagnosis(value: unknown): TaskDiagnosis | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const diagnosis: TaskDiagnosis = {}
  if (isRunFailureKind(raw.kind)) diagnosis.kind = raw.kind
  for (const key of ['cause', 'executorReport', 'runId'] as const) {
    if (typeof raw[key] === 'string') diagnosis[key] = raw[key]
  }
  if (Array.isArray(raw.qaReasons)) {
    diagnosis.qaReasons = raw.qaReasons.filter(
      (reason): reason is string => typeof reason === 'string',
    )
  }
  if (raw.failedCheck && typeof raw.failedCheck === 'object') {
    const check = raw.failedCheck as Record<string, unknown>
    if (typeof check.command === 'string') {
      diagnosis.failedCheck = {
        command: check.command,
        ...(typeof check.output === 'string' ? { output: check.output } : {}),
      }
    }
  }
  return Object.keys(diagnosis).length ? diagnosis : undefined
}

function parseReview(value: unknown): TaskReportData['review'] {
  if (!value || typeof value !== 'object') return undefined
  const { sameModel, sameProvider, reviewer, alternative } = value as Record<string, unknown>
  if (typeof sameModel !== 'boolean') return undefined
  const alt =
    alternative && typeof alternative === 'object' ? (alternative as Record<string, unknown>) : null
  return {
    sameModel,
    ...(sameProvider === true ? { sameProvider } : {}),
    ...(typeof reviewer === 'string' ? { reviewer } : {}),
    ...(alt && typeof alt.id === 'string' && typeof alt.label === 'string'
      ? { alternative: { id: alt.id, label: alt.label } }
      : {}),
  }
}

function parseExecutor(value: unknown): TaskReportData['executor'] {
  if (!value || typeof value !== 'object') return undefined
  const { ran, configured, reason } = value as Record<string, unknown>
  if (
    typeof ran !== 'string' ||
    (reason !== 'no-executor-role' && reason !== 'no-judgment-level' && reason !== 'mismatch')
  )
    return undefined
  return { ran, reason, ...(typeof configured === 'string' ? { configured } : {}) }
}

function parseTaskReport(value: string | null): TaskReportData | undefined {
  if (!value) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return undefined
    const raw = parsed as Record<string, unknown>
    const { outcome, dirtyFiles } = raw
    if (typeof outcome !== 'string') return undefined
    const files = Array.isArray(dirtyFiles)
      ? dirtyFiles.filter((item): item is string => typeof item === 'string')
      : undefined
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
    const count = (value: unknown) => (typeof value === 'number' ? value : undefined)
    const optional: Partial<TaskReportData> = {
      diagnosis: parseTaskDiagnosis(raw.diagnosis),
      interrupted: raw.interrupted === true ? true : undefined,
      attempt: count(raw.attempt),
      maxAttempts: count(raw.maxAttempts),
      provider: text(raw.provider),
      model: text(raw.model),
      runId: text(raw.runId),
      summary: text(raw.summary),
      approvalMode:
        typeof raw.approvalMode === 'string' &&
        ['supervised', 'auto-edit', 'full'].includes(raw.approvalMode)
          ? (raw.approvalMode as TaskReportData['approvalMode'])
          : undefined,
      requestedApprovalMode:
        typeof raw.requestedApprovalMode === 'string' &&
        ['supervised', 'auto-edit', 'full'].includes(raw.requestedApprovalMode)
          ? (raw.requestedApprovalMode as TaskReportData['requestedApprovalMode'])
          : undefined,
      approvalCli: text(raw.approvalCli),
      review: parseReview(raw.review),
      unreviewed: raw.unreviewed === true ? true : undefined,
      executor: parseExecutor(raw.executor),
      notes: Array.isArray(raw.notes)
        ? raw.notes.filter((note): note is string => typeof note === 'string')
        : undefined,
      designOnly: raw.designOnly === true ? true : undefined,
      excludedFiles: count(raw.excludedFiles),
    }
    const extras = Object.fromEntries(
      Object.entries(optional).filter(([, value]) => value !== undefined),
    )
    return { outcome, ...(files ? { dirtyFiles: files } : {}), ...extras }
  } catch {
    return undefined
  }
}

function mapMessage(row: StoredChatMessage): ChatMessageRecord {
  const { task_report: taskReport, cut_report: cutReport, stopped, ...rest } = row
  const parsedReport = parseTaskReport(taskReport)
  const parsedCutReport = cutReport ? parseJson(cutReportSchema, cutReport) : undefined
  return {
    ...rest,
    ...(stopped ? { stopped: true } : {}),
    task_held: row.task_held === 1,
    existing_files: parseStringArray(row.existing_files),
    ...(parsedReport ? { taskReport: parsedReport } : {}),
    ...(parsedCutReport?.ok ? { cutReport: parsedCutReport.data } : {}),
  }
}

export function createChatSession(input: CreateChatSessionInput): ChatSessionRecord {
  const now = new Date().toISOString()
  const row: ChatSessionRecord = {
    id: randomUUID(),
    project_id: input.projectId ?? null,
    agent: input.agent,
    mode: input.mode ?? 'chat',
    title: input.title?.trim() || 'New conversation',
    created_at: now,
    updated_at: now,
    archived_at: null,
  }
  db.run(
    `INSERT INTO chat_sessions (id, project_id, agent, mode, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [row.id, row.project_id, row.agent, row.mode, row.title, row.created_at, row.updated_at],
  )
  return row
}

/**
 * I.4 (Mes 30, 2026-09-05) — `projectId` filtra la lista al proyecto activo
 * (o a las sesiones generales, `project_id IS NULL`, con `projectId: null`).
 * Sin filtro (`undefined`) devuelve todo — comportamiento previo, para no
 * romper callers que todavía no pasan proyecto. El aside de conversaciones
 * (screens-core.js) SIEMPRE filtra: mezclar chats de proyectos distintos en
 * una sola lista no tiene sentido una vez que hay más de un proyecto.
 */
type ChatSessionArchiveFilter = 'active' | 'archived' | 'all'

export function listChatSessions(
  projectId?: string | null,
  archiveFilter: ChatSessionArchiveFilter = 'active',
): ChatSessionRecord[] {
  const archiveClause =
    archiveFilter === 'all'
      ? ''
      : archiveFilter === 'archived'
        ? 'archived_at IS NOT NULL'
        : 'archived_at IS NULL'
  const archiveSql = archiveClause ? ` AND ${archiveClause}` : ''
  if (projectId === undefined) {
    return db
      .query<ChatSessionRecord, []>(
        `SELECT * FROM chat_sessions WHERE (project_id IS NULL OR project_id IN (SELECT id FROM projects WHERE removed_at IS NULL))${archiveSql} ORDER BY updated_at DESC, created_at DESC`,
      )
      .all()
  }
  if (projectId === null) {
    return db
      .query<ChatSessionRecord, []>(
        `SELECT * FROM chat_sessions WHERE project_id IS NULL${archiveSql} ORDER BY updated_at DESC, created_at DESC`,
      )
      .all()
  }
  return db
    .query<ChatSessionRecord, string>(
      `SELECT * FROM chat_sessions WHERE project_id = ?${archiveSql} ORDER BY updated_at DESC, created_at DESC`,
    )
    .all(projectId)
}

export function archiveChatSession(id: string): ChatSessionRecord | null {
  const updatedAt = new Date().toISOString()
  const result = db.run('UPDATE chat_sessions SET archived_at = ?, updated_at = ? WHERE id = ?', [
    updatedAt,
    updatedAt,
    id,
  ])
  return result.changes > 0 ? getChatSession(id) : null
}

export function restoreChatSession(id: string): ChatSessionRecord | null {
  const updatedAt = new Date().toISOString()
  const result = db.run(
    'UPDATE chat_sessions SET archived_at = NULL, updated_at = ? WHERE id = ?',
    [updatedAt, id],
  )
  return result.changes > 0 ? getChatSession(id) : null
}

export function getChatSession(id: string): ChatSessionRecord | null {
  return (
    db.query<ChatSessionRecord, string>('SELECT * FROM chat_sessions WHERE id = ?').get(id) ?? null
  )
}

export function getCodexChatThread(sessionId: string): {
  threadId: string | null
  contextHash: string | null
} {
  const row = db
    .query<{ codex_thread_id: string | null; codex_context_hash: string | null }, string>(
      'SELECT codex_thread_id, codex_context_hash FROM chat_sessions WHERE id = ?',
    )
    .get(sessionId)
  return { threadId: row?.codex_thread_id ?? null, contextHash: row?.codex_context_hash ?? null }
}

export function setCodexChatThread(sessionId: string, threadId: string, contextHash: string): void {
  db.run('UPDATE chat_sessions SET codex_thread_id = ?, codex_context_hash = ? WHERE id = ?', [
    threadId,
    contextHash,
    sessionId,
  ])
}

export function getClaudeChatSession(sessionId: string): {
  sessionId: string | null
  contextHash: string | null
  messageCount: number | null
} {
  const row = db
    .query<
      {
        claude_session_id: string | null
        claude_context_hash: string | null
        claude_message_count: number | null
      },
      string
    >(
      'SELECT claude_session_id, claude_context_hash, claude_message_count FROM chat_sessions WHERE id = ?',
    )
    .get(sessionId)
  return {
    sessionId: row?.claude_session_id ?? null,
    contextHash: row?.claude_context_hash ?? null,
    messageCount: row?.claude_message_count ?? null,
  }
}

export function setClaudeChatSession(
  sessionId: string,
  claudeSessionId: string,
  contextHash: string,
  messageCount: number,
): void {
  db.run(
    'UPDATE chat_sessions SET claude_session_id = ?, claude_context_hash = ?, claude_message_count = ? WHERE id = ?',
    [claudeSessionId, contextHash, messageCount, sessionId],
  )
}

/** USO.96 — último system enviado a la sesión, con su HEAD y hora; null si nunca se guardó. */
const worktreeSchema = z
  .custom<WorktreeEntries>(
    (value) =>
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.values(value).every((stamp) => typeof stamp === 'string'),
  )
  .nullable()

export function getChatContextState(sessionId: string): ContextSnapshot | null {
  const row = db
    .query<
      {
        last_context_system: string | null
        last_context_head: string | null
        last_context_at: string | null
        last_context_worktree: string | null
      },
      string
    >(
      'SELECT last_context_system, last_context_head, last_context_at, last_context_worktree FROM chat_sessions WHERE id = ?',
    )
    .get(sessionId)
  if (!row?.last_context_system || !row.last_context_at) return null
  const snapshot = {
    system: row.last_context_system,
    head: row.last_context_head,
    at: row.last_context_at,
  }
  if (row.last_context_worktree === null) return snapshot
  const parsed = parseJson(worktreeSchema, row.last_context_worktree)
  return { ...snapshot, worktree: parsed.ok ? parsed.data : null }
}

export function setChatContextState(sessionId: string, state: ContextSnapshot): void {
  db.run(
    'UPDATE chat_sessions SET last_context_system = ?, last_context_head = ?, last_context_at = ?, last_context_worktree = ? WHERE id = ?',
    [state.system, state.head, state.at, JSON.stringify(state.worktree) ?? null, sessionId],
  )
}

/** A stopped Claude transcript must never be resumed, including after a restart. */
export function clearClaudeChatSession(sessionId: string): void {
  db.run(
    'UPDATE chat_sessions SET claude_session_id = NULL, claude_context_hash = NULL, claude_message_count = NULL WHERE id = ?',
    [sessionId],
  )
}

export function updateChatSession(
  id: string,
  patch: { mode?: ChatSessionMode; title?: string },
): ChatSessionRecord | null {
  const current = getChatSession(id)
  if (!current) return null
  const updatedAt = new Date().toISOString()
  db.run('UPDATE chat_sessions SET mode = ?, title = ?, updated_at = ? WHERE id = ?', [
    patch.mode ?? current.mode,
    patch.title?.trim() ?? current.title,
    updatedAt,
    id,
  ])
  return getChatSession(id)
}

export function deleteChatSession(id: string): boolean {
  return db.run('DELETE FROM chat_sessions WHERE id = ?', [id]).changes > 0
}

export class ChatSessionBusyError extends Error {}

/** El mensaje del usuario al que se puede rebobinar; lanza si la sesión tiene un turno sin cerrar. */
export function rewindTargetTurn(
  sessionId: string,
  messageId: number,
): { id: number; content: string; turnId: string | null } | null {
  const pending = db
    .query<{ id: string }, string>(
      "SELECT id FROM chat_turns WHERE session_id = ? AND status NOT IN ('completed', 'failed', 'interrupted', 'cancelled') LIMIT 1",
    )
    .get(sessionId)
  if (pending) throw new ChatSessionBusyError('Chat session is busy')
  return db
    .query<{ id: number; content: string; turnId: string | null }, [string, number]>(
      "SELECT id, content, turn_id AS turnId FROM chat_messages WHERE session_id = ? AND id = ? AND role = 'user' AND NOT EXISTS (SELECT 1 FROM chat_turns WHERE id = chat_messages.turn_id AND origin = 'task-event')",
    )
    .get(sessionId, messageId)
}

export function rewindToUserMessage(
  sessionId: string,
  messageId: number,
): { content: string } | null {
  return db
    .transaction(() => {
      const message = rewindTargetTurn(sessionId, messageId)
      if (!message) return null
      const turns = db
        .query<{ turn_id: string }, [string, number]>(
          'SELECT DISTINCT turn_id FROM chat_messages WHERE session_id = ? AND id >= ? AND turn_id IS NOT NULL',
        )
        .all(sessionId, message.id)
      db.run('DELETE FROM chat_messages WHERE session_id = ? AND id >= ?', [sessionId, message.id])
      for (const { turn_id } of turns) {
        db.run('DELETE FROM chat_turns WHERE session_id = ? AND id = ?', [sessionId, turn_id])
      }
      clearClaudeChatSession(sessionId)
      db.run(
        'UPDATE chat_sessions SET codex_thread_id = NULL, codex_context_hash = NULL, updated_at = ? WHERE id = ?',
        [new Date().toISOString(), sessionId],
      )
      return { content: message.content }
    })
    .immediate()
}

export function listChatMessages(sessionId: string): ChatMessageRecord[] {
  return db
    .query<StoredChatMessage, string>(
      `SELECT m.*, t.agent, CASE WHEN m.role = 'user' THEN t.origin END AS origin, CASE WHEN m.role = 'assistant' AND t.status = 'cancelled' THEN 1 ELSE 0 END AS stopped
       FROM chat_messages m LEFT JOIN chat_turns t ON t.id = m.turn_id WHERE m.session_id = ? ORDER BY m.id ASC`,
    )
    .all(sessionId)
    .map(mapMessage)
}

// I.4 (Mes 30) — mismo largo/criterio de truncado que descToTaskId() usa para
// IDs legibles (tasks/init.ts), acá aplicado a texto libre para el título del
// aside: una línea, sin saltos, corta.
const AUTO_TITLE_MAX_LENGTH = 60

function autoTitleFrom(userContent: string): string {
  const oneLine = userContent.replace(/\s+/g, ' ').trim()
  if (oneLine.length <= AUTO_TITLE_MAX_LENGTH) return oneLine || 'New conversation'
  return `${oneLine.slice(0, AUTO_TITLE_MAX_LENGTH - 1)}…`
}

export function appendChatExchange(input: AppendChatExchangeInput): ChatMessageRecord[] {
  const insert = db.transaction(() => {
    const session = getChatSession(input.sessionId)
    if (!session) throw new Error('Chat session not found')
    const now = new Date().toISOString()
    const turn = input.turnId
      ? db
          .query<{ created_at: string }, [string]>('SELECT created_at FROM chat_turns WHERE id = ?')
          .get(input.turnId)
      : null
    const exchangeCreatedAt = turn?.created_at ?? now
    // I.4 — el título por defecto ('New conversation') es inútil en una lista
    // de N conversaciones; se reemplaza por el primer mensaje del usuario la
    // única vez que corre, para no pisar un título que el usuario ya haya
    // puesto a mano después (PATCH /api/chat/sessions/:id, ya existía).
    const isFirstExchange = listChatMessages(input.sessionId).length === 0
    if (isFirstExchange && session.title === 'New conversation') {
      db.run('UPDATE chat_sessions SET title = ? WHERE id = ?', [
        autoTitleFrom(input.userContent),
        input.sessionId,
      ])
    }
    db.run(
      `INSERT INTO chat_messages (session_id, role, content, model, task_id, task_held, existing_files, turn_id, created_at)
       VALUES (?, 'user', ?, NULL, NULL, NULL, NULL, ?, ?)`,
      [input.sessionId, input.userContent, input.turnId ?? null, exchangeCreatedAt],
    )
    db.run(
      `INSERT INTO chat_messages (session_id, role, content, model, task_id, task_held, existing_files, turn_id, created_at)
       VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.sessionId,
        input.assistantContent,
        input.model ?? null,
        input.taskId ?? null,
        input.taskHeld ? 1 : null,
        input.taskHeld ? JSON.stringify(input.existingFiles ?? []) : null,
        input.turnId ?? null,
        exchangeCreatedAt,
      ],
    )
    db.run('UPDATE chat_sessions SET updated_at = ? WHERE id = ?', [now, input.sessionId])
  })
  insert()
  return listChatMessages(input.sessionId).slice(-2)
}

export function appendTaskReport(
  sessionId: string,
  taskId: string,
  content: string,
  report?: TaskReportData,
): ChatMessageRecord | null {
  if (!getChatSession(sessionId)) return null
  const insert = db.transaction(() => {
    const now = new Date().toISOString()
    db.run(
      `INSERT INTO chat_messages (session_id, role, content, model, task_id, task_held, existing_files, turn_id, task_report, created_at)
       VALUES (?, 'assistant', ?, NULL, ?, NULL, NULL, NULL, ?, ?)`,
      [sessionId, content, taskId, report ? JSON.stringify(report) : null, now],
    )
    db.run('UPDATE chat_sessions SET updated_at = ? WHERE id = ?', [now, sessionId])
  })
  insert()
  return listChatMessages(sessionId).at(-1) ?? null
}

export function appendCutReport(sessionId: string, report: CutReport): ChatMessageRecord | null {
  if (!getChatSession(sessionId)) return null
  db.transaction(() => {
    const now = new Date().toISOString()
    const model =
      db
        .query<{ model: string | null }, [string]>(
          "SELECT model FROM chat_messages WHERE session_id = ? AND role = 'assistant' AND model IS NOT NULL ORDER BY id DESC LIMIT 1",
        )
        .get(sessionId)?.model ?? null
    db.run(
      `INSERT INTO chat_messages (session_id, role, content, model, cut_report, created_at)
       VALUES (?, 'assistant', '', ?, ?, ?)`,
      [sessionId, model, JSON.stringify(report), now],
    )
    db.run('UPDATE chat_sessions SET updated_at = ? WHERE id = ?', [now, sessionId])
  })()
  return listChatMessages(sessionId).at(-1) ?? null
}

/** `chat` is a hard read-only boundary; legacy requests retain their old behavior. */
export function sessionAllowsTaskExecution(mode: ChatSessionMode | null): boolean {
  return mode === null || mode === 'code'
}
