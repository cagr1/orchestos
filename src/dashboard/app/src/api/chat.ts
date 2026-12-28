import type { RunFailureKind } from '../../../../db/runs'
import type { TaskLaunchSettled } from '../../../../db/task-launches.ts'
import type { CliNotice } from '../../../../run/executors/cli-failure'
import type { CutReport } from '../../../cut-check.ts'
import { thoughtMs, workedMs } from '../components/thread/thinking'
import type {
  ApprovalMode,
  ChatAttachment,
  ChatMessage,
  ChatThread,
  ToolExecution,
} from '../types/orchestos'
import type { PendingApproval } from './runs'
import { DIRTY_TREE_REASON_PREFIX, launchOutcome } from './tasks'

export interface CliCommand {
  source: 'builtin' | 'custom' | 'skill' | 'plugin'
  plugin?: string
  name: string
  description: string
  cli: 'claude' | 'codex'
  kind: 'prompt' | 'rpc'
}

export interface ChatSessionRow {
  id: string
  projectId: string | null
  agent: string
  mode: 'chat' | 'code'
  title: string
  createdAt: string
  updatedAt: string
  archivedAt?: string | null
  running?: boolean
  delegating?: boolean
  lastModel?: string | null
  lastEffort?: string | null
}

export interface ChatActivityRow {
  id: string
  projectId: string
  running: boolean
  delegating: boolean
  /** Ids of the permissions the turn is waiting on. */
  approvals?: string[]
}

export interface TurnChanges {
  files: number
  state: 'applied' | 'undone'
  canRedo: boolean
  check?: TurnCheck
}

export interface TurnCheck {
  state: 'passed' | 'failed' | 'unverified'
  command?: string
  reason?: string
  output?: string
}

export interface FileChange {
  path: string
  effect: 'restore' | 'delete' | 'recreate'
  editedLater: boolean
}

export interface FileChangesPreview {
  files: FileChange[]
  fingerprint: string
}

export interface ChatMessageRow {
  changes?: TurnChanges
  origin?: 'task-event'
  sessionMessage?: {
    id: string
    toSessionId: string
    toTitle: string
    toAgent: string
    content: string
    status: 'pending' | 'approved' | 'discarded'
  }

  documents?: { name: string; path: string; size: number }[]
  id: number
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  model: string | null
  taskId: string | null
  taskHeld: boolean
  existingFiles: string[]
  turnId?: string | null
  stopped?: boolean
  cutReport?: CutReport
  taskReport?: {
    diagnosis?: {
      kind?: RunFailureKind
      cause?: string
      failedCheck?: { command: string; output?: string }
      qaReasons?: string[]
      executorReport?: string
      runId?: string
    }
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
    summary?: string
  }
  createdAt: string
}

export interface ChatModelOption {
  id: string
  name: string
  contextK: number
  priceIn: number
  supportsReasoning: boolean
}

export interface ChatSendOptions {
  sessionId: string
  projectId: string | null
  message: string
  agent?: string
  model?: string
  effort?: string
  approvalMode?: ApprovalMode
  attachments?: ChatAttachment[]
}

export interface CliModelOption {
  id: string
  name: string
  short: string
  efforts?: string[]
  group?: string
  vendor?: string
}

export interface CliModelCatalog {
  id: string
  models: CliModelOption[]
  efforts: string[]
  error?: string
  terminal?: boolean
  chat?: boolean
  installed?: boolean
  functional?: boolean
  auth?: 'ok' | 'missing' | 'unknown'
  label?: string
}

export type ChatTurnSettled = null | {
  outcome: 'completed' | 'failed' | 'cancelled' | 'interrupted'
  reason: string | null
}

export interface ChatSendResponse {
  turnId?: string
  settled?: ChatTurnSettled
  documents?: { name: string; path: string; size: number }[]
  text: string
  stopped?: boolean
  model?: string
  toolCalls?: Array<{
    name: string
    args: Record<string, unknown>
    status: ToolExecution['status']
  }>
  autoTask?: { id: string; launchId?: string; held?: boolean; existingFiles?: string[] } | null
}

export interface ConsoleLine {
  at: string
  kind: 'turn' | 'step' | 'command' | 'output' | 'error'
  text: string
}

export interface ConsoleResponse {
  lines: ConsoleLine[]
  pending: boolean
}

export interface ConsoleExecResponse {
  id: number
  cmd: string
  exitCode: number
  stdout: string
  stderr: string
  elapsedMs: number
  timedOut: boolean
}

export interface TimelineStep {
  seq: number
  type: 'tool_use' | 'text' | 'step_finish' | 'reasoning' | 'notice' | 'agent_activity' | 'phase'
  notice?: CliNotice
  tool: string | null
  target: string | null
  added: number | null
  removed: number | null
  exitCode: number | null
  ok: boolean | null
  output: string | null
  detail: string | null
  durationMs: number | null
  createdAt: string
}

export interface TimelineTurn {
  settled: ChatTurnSettled
  id: string
  status: string
  createdAt: string
  updatedAt: string
  error: string | null
  steps: TimelineStep[]
}

export interface InboundSessionMessage {
  kind: 'session-message'
  id: string
  at: string
  fromTitle: string
  fromAgent: string
  content: string
  consumed: boolean
}
export interface TimelineResponse {
  approvals?: PendingApproval[]
  live: { turnId: string; text: string } | null
  turns: TimelineTurn[]
  messages: ChatMessageRow[]
  commands: Array<{
    id: number
    cmd: string
    exitCode: number
    stdout: string
    stderr: string
    elapsedMs: number
    createdAt: string
  }>
  pending: boolean
  followupPending?: boolean
  events: Array<
    | InboundSessionMessage
    | { kind: 'turn'; at: string; turnId: string }
    | { kind: 'step'; at: string; turnId: string; seq: number }
    | { kind: 'command'; at: string; id: number }
  >
}

export interface ProjectTaskRow {
  launch?: { id: string; startedAt: string; settled: TaskLaunchSettled } | null
  id: string
  description: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'failed_permanent' | 'paused' | 'blocked'
  retryReason: string | null
  retryCount?: number
  runId?: string | null
  output?: string[]
}

type ResponseValidator<T> = (value: unknown) => value is T

async function request<T>(
  path: string,
  init?: RequestInit,
  validate?: ResponseValidator<T>,
): Promise<T> {
  const response = await fetch(path, init)
  const body = (await response.json().catch(() => null)) as
    | { error?: string; notice?: CliNotice }
    | T
    | null
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body ? body.error : undefined
    const notice = body && typeof body === 'object' && 'notice' in body ? body.notice : undefined
    throw Object.assign(new Error(message || `Request failed (${response.status})`), { notice })
  }
  if (validate && !validate(body)) throw new Error('Invalid response body')
  return body as T
}

function isCliCommand(value: unknown): value is CliCommand {
  if (!value || typeof value !== 'object') return false
  const command = value as Record<string, unknown>
  return (
    typeof command.name === 'string' &&
    typeof command.description === 'string' &&
    (command.cli === 'claude' || command.cli === 'codex') &&
    (command.kind === 'prompt' || command.kind === 'rpc')
  )
}

function isCliCommandList(value: unknown): value is CliCommand[] {
  return Array.isArray(value) && value.every(isCliCommand)
}

function isOkResponse(value: unknown): value is { ok: boolean } {
  return !!value && typeof value === 'object' && typeof (value as { ok?: unknown }).ok === 'boolean'
}

function sessionScope(projectId: string | null | undefined): {
  query: string
  headers: HeadersInit
} {
  return projectId
    ? { query: '', headers: { 'x-orchestos-project-id': projectId } }
    : { query: '?project=none', headers: {} }
}

function scopedSessionPath(path: string, projectId: string | null | undefined): string {
  const { query } = sessionScope(projectId)
  if (!query) return path
  return `${path}${path.includes('?') ? query.replace('?', '&') : query}`
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function toTimestamp(value: string): string {
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value
  return new Date(normalized).toLocaleString([], { hour: '2-digit', minute: '2-digit' })
}

export function mapMessage(row: ChatMessageRow): ChatMessage {
  return {
    documents: row.documents,
    changes: row.changes,
    sessionMessage: row.sessionMessage,
    id: String(row.id),
    taskId: row.taskId ?? undefined,
    role: row.role,
    origin: row.origin,
    content: row.content,
    stopped: row.stopped,
    turnId: row.turnId ?? undefined,
    timestamp: toTimestamp(row.createdAt),
    model: row.model ?? undefined,
    taskHeld: row.taskHeld || undefined,
    taskReport: row.taskReport,
    cutReport: row.cutReport,
    proposedTask:
      row.taskHeld && row.taskId
        ? { id: row.taskId, description: row.content, output: row.existingFiles }
        : undefined,
    heldTask:
      row.taskHeld && row.taskId
        ? {
            taskId: row.taskId,
            taskDescription: row.content,
            actionRequired: 'Review the proposed task before execution.',
            estimatedImpact: row.existingFiles.length ? row.existingFiles.join(', ') : undefined,
          }
        : undefined,
  }
}

export function attachTurnDetails(
  messages: ChatMessage[],
  rows: ChatMessageRow[],
  timeline: TimelineResponse,
): ChatMessage[] {
  const rowById = new Map(rows.map((row) => [String(row.id), row]))
  const turnById = new Map(timeline.turns.map((turn) => [turn.id, turn]))
  return messages.map((message) => {
    if (message.role !== 'assistant') return message
    const row = rowById.get(message.id)
    const turnId = row?.turnId
    if (!turnId) return message
    const turn = turnById.get(turnId)
    if (!turn) return message
    const steps = [...turn.steps].sort((a, b) => a.seq - b.seq)
    const reasoning = steps
      .filter((step) => step.type === 'reasoning' && step.detail)
      .map((step) => (step.detail as string).replace(/^\*\*(.*?)\*\*$/s, '$1'))
    const toolCalls = steps
      .filter((step) => step.type === 'tool_use')
      .map((step) => ({
        name: step.tool ?? 'tool',
        args: step.target ? { target: step.target } : step.detail ? { command: step.detail } : {},
        result: step.output ?? undefined,
        status:
          turn.status === 'pending' && step.ok === null
            ? ('running' as const)
            : step.ok === false
              ? ('failed' as const)
              : ('success' as const),
        durationMs: step.durationMs ?? undefined,
      }))
    return {
      ...message,
      turnId,
      settled: turn.settled,
      steps,
      notices: steps.flatMap((step) =>
        step.notice && step.notice.kind !== 'no-response' ? [step.notice] : [],
      ),
      ...(reasoning.length ? { reasoning } : {}),
      ...(reasoning.length && thoughtMs(turn) !== undefined ? { thoughtMs: thoughtMs(turn) } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(workedMs(turn) !== undefined ? { workedMs: workedMs(turn) } : {}),
    }
  })
}

export function mapSessionToThread(
  session: ChatSessionRow,
  messages: ChatMessageRow[] = [],
): ChatThread {
  return {
    id: session.id,
    title: session.title,
    agent: session.agent,
    mode: session.mode === 'code' ? 'coder' : 'orchestrator',
    status: 'active',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    tokenCount: 0,
    costUsd: 0,
    messages: messages.map(mapMessage),
    projectId: session.projectId,
    running: session.running,
    delegating: session.delegating,
  }
}

export async function listSessions(project: string | null = 'none'): Promise<ChatThread[]> {
  const queries = sessionListQueries(project)
  const responses = await Promise.all(
    queries.map((query) =>
      request<ChatSessionRow[]>(`/api/chat/sessions${query}`, {
        headers:
          query !== '?project=none' && project ? { 'x-orchestos-project-id': project } : undefined,
      }),
    ),
  )
  const sessions = responses.flat()
  return Array.from(new Map(sessions.map((session) => [session.id, session])).values()).map(
    (session) => mapSessionToThread(session),
  )
}

export function listChatActivity(): Promise<ChatActivityRow[]> {
  return request('/api/chat/activity')
}

/** The Chat sidebar shows the visible project together with general chats. */
export function sessionListQueries(projectId: string | null): string[] {
  if (!projectId || projectId === 'none') return ['?project=none']
  return [`?project=${encodeURIComponent(projectId)}`, '?project=none']
}

/** Chat conversations never inherit the visible Dev project. */
export function newChatProjectId(
  _visibleProjectId?: string | null,
  _selectedProjectId?: string | null,
): null {
  return null
}

export async function listArchivedSessions(project?: string): Promise<ChatSessionRow[]> {
  const query = project ? `&project=${encodeURIComponent(project)}` : ''
  return request<ChatSessionRow[]>(`/api/chat/sessions?archived=1${query}`)
}

export async function archiveSession(sessionId: string, projectId: string | null): Promise<void> {
  await request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/archive`, projectId),
    { method: 'POST', headers: sessionScope(projectId).headers },
  )
}

export async function restoreSession(sessionId: string, projectId: string | null): Promise<void> {
  await request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/restore`, projectId),
    { method: 'POST', headers: sessionScope(projectId).headers },
  )
}

export async function getSessionMessages(
  sessionId: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<ChatMessageRow[]> {
  return request<ChatMessageRow[]>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/messages`, projectId),
    {
      headers: sessionScope(projectId).headers,
      signal,
    },
  )
}

export function rewindSession(
  sessionId: string,
  messageId: number,
  projectId: string | null,
  files?: { restoreFiles: true; fingerprint: string },
): Promise<{ content: string }> {
  return request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/rewind`, projectId),
    {
      method: 'POST',
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, ...files }),
    },
  )
}

export function getFileChanges(
  sessionId: string,
  projectId: string | null,
  turnId: string,
  action: 'undo' | 'redo',
): Promise<FileChangesPreview> {
  const query = new URLSearchParams({ turn: turnId, action })
  return request(
    scopedSessionPath(
      `/api/chat/sessions/${encodeURIComponent(sessionId)}/changes?${query}`,
      projectId,
    ),
    { headers: sessionScope(projectId).headers },
  )
}

export function restoreFileChanges(
  sessionId: string,
  projectId: string | null,
  turnId: string,
  action: 'undo' | 'redo',
  fingerprint: string,
): Promise<{ files: number }> {
  return request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/${action}`, projectId),
    {
      method: 'POST',
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnId, fingerprint }),
    },
  )
}

export async function createSession(params: {
  agent?: string
  projectId?: string | null
  title?: string
}): Promise<ChatThread> {
  const session = await request<ChatSessionRow>(
    '/api/chat/sessions',
    jsonInit('POST', {
      agent: params.agent,
      projectId: params.projectId ?? null,
      title: params.title,
    }),
  )
  return mapSessionToThread(session)
}

export async function renameSession(
  sessionId: string,
  title: string,
  projectId: string | null,
): Promise<ChatSessionRow> {
  return request<ChatSessionRow>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, projectId),
    {
      ...jsonInit('PATCH', { title }),
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
    },
  )
}

export async function deleteSession(sessionId: string, projectId: string | null): Promise<void> {
  await request<{ ok: true }>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, projectId),
    {
      method: 'DELETE',
      headers: sessionScope(projectId).headers,
    },
  )
}

export async function getChatModels(): Promise<ChatModelOption[]> {
  return request<ChatModelOption[]>('/api/chat/models')
}

export async function getConsole(
  sessionId: string,
  projectId: string | null,
): Promise<ConsoleResponse> {
  return request<ConsoleResponse>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/console`, projectId),
    { headers: sessionScope(projectId).headers },
  )
}

export async function getTimeline(
  sessionId: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<TimelineResponse> {
  return request<TimelineResponse>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/timeline`, projectId),
    {
      headers: sessionScope(projectId).headers,
      signal,
    },
  )
}

export async function stopChatTurn(
  sessionId: string,
  turnId: string,
  projectId: string | null = null,
): Promise<void> {
  await request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/stop`, projectId),
    {
      ...jsonInit('POST', { turnId }),
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
    },
  )
}

export async function stopActiveChatTurn(
  sessionId: string,
  projectId: string | null = null,
): Promise<void> {
  await request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/stop`, projectId),
    {
      ...jsonInit('POST', {}),
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
    },
  )
}

export interface SessionContextResponse {
  used: number | null
  window: number | null
  /** Máximo del modelo por API, solo si el CLI da una ventana menor. */
  modelMax?: number
  pct: number | null
  model: string | null
  /** CX.6: 'measured' = último token_count/assistant del CLI; 'estimated' = cálculo del run. */
  source: 'measured' | 'estimated' | null
  /** CLI que corrió el run (claude, codex…). */
  engine: string | null
}

// Both thread views already fetch context. Share those results with the shell without another request.
const sessionContexts = new Map<string, SessionContextResponse>()
const contextListeners = new Set<() => void>()

export function subscribeSessionContext(listener: () => void): () => void {
  contextListeners.add(listener)
  return () => {
    contextListeners.delete(listener)
  }
}

export function getCachedSessionContext(sessionId?: string): SessionContextResponse | null {
  return sessionId ? (sessionContexts.get(sessionId) ?? null) : null
}

export async function getSessionContext(
  sessionId: string,
  model: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<SessionContextResponse> {
  const params = model ? `?model=${encodeURIComponent(model)}` : ''
  try {
    const context = await request<SessionContextResponse>(
      scopedSessionPath(
        `/api/chat/sessions/${encodeURIComponent(sessionId)}/context${params}`,
        projectId,
      ),
      { headers: sessionScope(projectId).headers, signal },
    )
    if (!signal?.aborted) {
      sessionContexts.set(sessionId, context)
      for (const listener of contextListeners) listener()
    }
    return context
  } catch (error) {
    if (!signal?.aborted) {
      sessionContexts.delete(sessionId)
      for (const listener of contextListeners) listener()
    }
    throw error
  }
}

export async function getProjectTasks(
  projectId?: string | null,
  signal?: AbortSignal,
): Promise<ProjectTaskRow[]> {
  const response = await fetch('/api/tasks', {
    headers: projectId ? { 'x-orchestos-project-id': projectId } : {},
    signal,
  })
  const body = (await response.json().catch(() => null)) as {
    tasks?: ProjectTaskRow[]
    error?: string
  } | null
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`)
  return body?.tasks ?? []
}

export async function stopProjectTask(taskId: string, projectId?: string | null): Promise<void> {
  await request(`/api/tasks/${encodeURIComponent(taskId)}/stop`, {
    method: 'POST',
    headers: projectId ? { 'x-orchestos-project-id': projectId } : {},
  })
}

export async function runProjectTask(
  taskId: string,
  projectId?: string | null,
  onStarted?: () => void,
  sessionId?: string,
): Promise<void> {
  const taskBeforeRun = await getTaskBeforeRun(taskId, projectId)
  const { launchId } = await request<{ ok: boolean; id: string; launchId: string }>(
    `/api/tasks/${encodeURIComponent(taskId)}/run`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(projectId ? { 'x-orchestos-project-id': projectId } : {}),
      },
      body: JSON.stringify(sessionId ? { sessionId } : {}),
    },
  )
  await waitForTaskRun(taskBeforeRun, projectId, onStarted, launchId)
}

/** ERP.4.13 — commitea los archivos sucios elegidos y lanza la tarea (`POST /api/tasks/:id/commit-run`). */
export async function commitAndRunProjectTask(
  taskId: string,
  files: string[],
  projectId?: string | null,
  onStarted?: () => void,
  sessionId?: string,
): Promise<void> {
  const taskBeforeRun = await getTaskBeforeRun(taskId, projectId)
  const { launchId } = await request<{ ok: boolean; id: string; launchId: string }>(
    `/api/tasks/${encodeURIComponent(taskId)}/commit-run`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(projectId ? { 'x-orchestos-project-id': projectId } : {}),
      },
      body: JSON.stringify(sessionId ? { files, sessionId } : { files }),
    },
  )
  await waitForTaskRun(taskBeforeRun, projectId, onStarted, launchId)
}

async function getTaskBeforeRun(
  taskId: string,
  projectId?: string | null,
): Promise<ProjectTaskRow> {
  const task = (await getProjectTasks(projectId)).find((task) => task.id === taskId)
  if (!task) throw new Error(`Task ${taskId} disappeared before starting`)
  return task
}

async function waitForTaskRun(
  taskBeforeRun: ProjectTaskRow,
  projectId?: string | null,
  onStarted?: () => void,
  launchId?: string,
): Promise<void> {
  const taskId = taskBeforeRun.id
  onStarted?.()
  const startedAt = Date.now()
  while (true) {
    const tasks = await getProjectTasks(projectId)
    const lastTask = tasks.find((task) => task.id === taskId)
    if (!lastTask) throw new Error(`Task ${taskId} disappeared after approval`)
    // ERP.4.13: bloqueada por árbol sucio — el run terminó sin empezar; el hilo ofrece "Commit & Run"
    if (lastTask.status === 'pending' && lastTask.retryReason?.startsWith(DIRTY_TREE_REASON_PREFIX))
      return
    // A failed attempt returns to pending. Compare against the pre-launch snapshot:
    // /run preserves the previous failure while the new attempt starts.
    if (
      lastTask.status === 'pending' &&
      ((lastTask.retryCount ?? 0) !== (taskBeforeRun.retryCount ?? 0) ||
        (lastTask.runId ?? null) !== (taskBeforeRun.runId ?? null))
    ) {
      if (lastTask.retryReason) throw new Error(`Retry scheduled: ${lastTask.retryReason}`)
      return
    }
    if (lastTask.status !== 'pending' && lastTask.status !== 'running') {
      if (
        lastTask.status === 'failed' ||
        lastTask.status === 'failed_permanent' ||
        lastTask.status === 'paused'
      ) {
        throw new Error(lastTask.retryReason || `Task ${taskId} failed`)
      }
      return
    }
    const ended = launchOutcome(lastTask, launchId)
    if (ended?.error) throw new Error(ended.error)
    if (ended) return
    const interval = Date.now() - startedAt < 60_000 ? 250 : 2_000
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}

export async function deleteProjectTask(taskId: string, projectId?: string | null): Promise<void> {
  await request(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
    headers: projectId ? { 'x-orchestos-project-id': projectId } : {},
  })
}

export async function execCommand(
  sessionId: string,
  cmd: string,
  projectId: string | null,
): Promise<ConsoleExecResponse> {
  return request<ConsoleExecResponse>(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/exec`, projectId),
    {
      ...jsonInit('POST', { cmd }),
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
    },
  )
}

/** Espejo de `ChatUploadResponse` (src/dashboard/types.ts). */
export interface ChatUploadResponse {
  fileId: string
  type: 'image' | 'text'
  preview: string
  filename: string
}

export async function uploadChatFile(
  file: File,
  signal?: AbortSignal,
): Promise<ChatUploadResponse> {
  const form = new FormData()
  form.append('file', file)
  return request<ChatUploadResponse>('/api/chat/upload', { method: 'POST', body: form, signal })
}

export async function sendMessage(options: ChatSendOptions): Promise<ChatSendResponse> {
  const body: Record<string, unknown> = {
    sessionId: options.sessionId,
    history: [],
    message: options.message,
    requestKey: crypto.randomUUID(),
  }
  if (options.approvalMode) body.approvalMode = options.approvalMode
  if (options.agent) body.agent = options.agent
  if (options.model) body.model = options.model
  const fileIds = (options.attachments ?? []).flatMap((attachment) =>
    attachment.fileId ? [attachment.fileId] : [],
  )
  if (fileIds.length) body.fileIds = fileIds
  if (options.effort) body.effort = options.effort.toLowerCase()
  return request<ChatSendResponse>(scopedSessionPath('/api/chat', options.projectId), {
    ...jsonInit('POST', body),
    headers: { ...sessionScope(options.projectId).headers, 'Content-Type': 'application/json' },
  })
}

export function getDefaultChatAgent(): Promise<{ agent: string | null }> {
  return request<{ agent: string | null }>('/api/chat/default-agent')
}

export async function downloadChatDocument(
  sessionId: string,
  path: string,
  name: string,
): Promise<void> {
  const response = await fetch(
    `/api/chat/sessions/${encodeURIComponent(sessionId)}/files?path=${encodeURIComponent(path)}&project=none`,
  )
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function getCliModels(): Promise<CliModelCatalog[]> {
  return request<CliModelCatalog[]>('/api/chat/cli-models')
}

export function decideSessionMessage(
  id: string,
  decision: 'approve' | 'discard',
): Promise<{ status: 'approved' | 'discarded' }> {
  return request(`/api/chat/session-messages/${encodeURIComponent(id)}/${decision}`, {
    method: 'POST',
  })
}

export function getCliCommands(cli: string, projectId?: string): Promise<CliCommand[]> {
  const params = new URLSearchParams({ cli })
  if (projectId) params.set('projectId', projectId)
  return request<CliCommand[]>(`/api/chat/cli-commands?${params}`, undefined, isCliCommandList)
}

export function runCliCommand(
  sessionId: string,
  name: string,
  projectId?: string,
): Promise<{ ok: boolean }> {
  return request(
    scopedSessionPath(`/api/chat/sessions/${encodeURIComponent(sessionId)}/cli-command`, projectId),
    {
      ...jsonInit('POST', { name }),
      headers: { ...sessionScope(projectId).headers, 'Content-Type': 'application/json' },
    },
    isOkResponse,
  )
}

export async function removeEscapeScenario({ id, projectId }: { id: string; projectId: string }) {
  const response = await fetch(`/api/escapes/${encodeURIComponent(id)}/scenario`, {
    method: 'DELETE',
    headers: { 'x-orchestos-project-id': projectId },
  })
  // The complaint was already undone: the scenario is gone with it.
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`)
}

export async function undoEscape({ id, projectId }: { id: string; projectId: string }) {
  const response = await fetch(`/api/escapes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'x-orchestos-project-id': projectId },
  })
  // Already gone (undone in another window) is what the user asked for.
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`)
}
