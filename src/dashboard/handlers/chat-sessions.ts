import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { contextWindowFor } from '../../../scripts/context-budget.ts'
import { readBody, z } from '../../boundary/index.ts'
import {
  documentsFromEnvelope,
  removeChatDirectory,
  resolveChatDocument,
} from '../../chat/documents.ts'
import {
  CheckpointError,
  previewChanges,
  restoreChanges,
  sessionTurnChanges,
  type TurnChanges,
} from '../../chat/turn-checkpoints.ts'
import { loadOrcheConfig } from '../../config/load.ts'
import { hasChatFollowupWork, skipPendingChatFollowups } from '../../db/chat-followups.ts'
import {
  archiveChatSession,
  type ChatMessageRecord,
  ChatSessionBusyError,
  type ChatSessionMode,
  type ChatSessionRecord,
  createChatSession,
  deleteChatSession,
  getChatSession,
  getClaudeChatSession,
  getCodexChatThread,
  listChatMessages,
  listChatSessions,
  restoreChatSession,
  rewindTargetTurn,
  rewindToUserMessage,
  type TaskReportData,
  updateChatSession,
} from '../../db/chat-sessions.ts'
import { listChatTurnSteps } from '../../db/chat-turn-steps.ts'
import {
  getActiveTurn,
  getLastPersistentTaskId,
  getLastTurn,
  getTurn,
  hasActiveTurn,
  listChatTurns,
  sessionHasPersistentWork,
  turnSettled,
} from '../../db/chat-turns.ts'
import { insertConsoleCommand, listConsoleCommands } from '../../db/console-commands.ts'
import { getProjectById } from '../../db/projects.ts'
import { getRunSteps } from '../../db/run-steps.ts'
import { getLatestMeasuredContextWindow, getRun, runUnreviewed } from '../../db/runs.ts'
import {
  approveSessionMessage,
  discardSessionMessage,
  listApprovedInbound,
  listSessionMessagesForTurn,
  SessionMessageError,
} from '../../db/session-messages.ts'
import { chatTurnApprovals } from '../../run/approvals.ts'
import { runOneCheck } from '../../run/checks.ts'
import { cliChatAdapterFor } from '../../run/executors/chat-adapters.ts'
import { KNOWN_CLIS } from '../../run/executors/cli-registry.ts'
import { runCodexChatCommand } from '../../run/executors/codex.ts'
import type { StorageOptions } from '../../storage/scan.ts'
import { removeChatTranscripts } from '../../storage/transcripts.ts'
import { codexContextWindow } from '../chat-cli-models.ts'
import { getLiveText } from '../chat-live.ts'
import { type DefaultChatAgentDeps, readDefaultChatAgent } from '../default-chat-agent.ts'
import { errorResponse, jsonResponse } from '../http.ts'
import {
  type DashboardProjectContext,
  DashboardProjectError,
  dashboardProjectFromId,
  resolveDashboardProject,
} from '../project-context.ts'
import type { ChatMessageRow, ChatSessionRow } from '../types.ts'

import {
  activeChatTurnActivity,
  isChatTurnDelegating,
  stopActiveChatTurn,
  stopChatTurn,
} from './chat-turn-registry.ts'

const MODES = new Set<ChatSessionMode>(['chat', 'code'])
const TITLE_MAX_LENGTH = 160

function toSessionRow(row: ChatSessionRecord): ChatSessionRow {
  const agentName =
    row.agent === 'claude'
      ? 'Claude'
      : row.agent === 'api'
        ? row.title.startsWith('ChatGPT: ')
          ? 'ChatGPT'
          : 'OpenRouter'
        : KNOWN_CLIS.find((cli) => cli.id === row.agent)?.label
  const prefix = agentName ? `${agentName}: ` : null
  const lastModelLabel =
    [...listChatMessages(row.id)].reverse().find((message) => message.role === 'assistant')
      ?.model ?? null
  const lastEffort = lastModelLabel?.match(/\(effort: ([^)]+)\)/i)?.[1] ?? null
  const lastModel =
    lastModelLabel?.replace(/\s+via\s+.+$/i, '').replace(/\s*\(effort: [^)]+\)/i, '') ?? null
  const activeTurn = getActiveTurn(row.id)
  return {
    id: row.id,
    projectId: row.project_id,
    agent: row.agent,
    mode: row.mode,
    title: prefix && row.title.startsWith(prefix) ? row.title.slice(prefix.length) : row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    running: activeTurn !== null,
    delegating: activeTurn !== null && isChatTurnDelegating(row.id, activeTurn.id),
    hasPersistentWork: sessionHasPersistentWork(row.id),
    lastPersistentTaskId: getLastPersistentTaskId(row.id),
    lastModel,
    lastEffort,
  }
}

/** Los reportes guardados antes de `unreviewed` lo toman de su run. */
function withReviewState(report: TaskReportData): TaskReportData {
  if (report.unreviewed || report.review || report.outcome !== 'done' || !report.runId)
    return report
  const run = getRun(report.runId)
  return run && runUnreviewed(run) ? { ...report, unreviewed: true } : report
}

/** Los mensajes de la sesión; el último del asistente de cada turno con cambios lleva `changes`. */
function sessionMessageRows(sessionId: string): ChatMessageRow[] {
  const changes = sessionTurnChanges(sessionId)
  const rows = listChatMessages(sessionId)
  const owner = new Map<number, TurnChanges>()
  for (const row of [...rows].reverse()) {
    const found = row.turn_id ? changes.get(row.turn_id) : undefined
    if (!found || row.role !== 'assistant' || row.taskReport || row.cutReport) continue
    owner.set(row.id, found)
    changes.delete(row.turn_id as string)
  }
  return rows.map((row) => {
    const found = owner.get(row.id)
    return found ? { ...toMessageRow(row), changes: found } : toMessageRow(row)
  })
}

function toMessageRow(row: ChatMessageRecord): ChatMessageRow {
  const documents =
    row.role === 'assistant' && row.turn_id
      ? documentsFromEnvelope(getTurn(row.turn_id)?.response_envelope_json ?? null)
      : undefined
  const proposal =
    row.role === 'assistant' && row.turn_id ? listSessionMessagesForTurn(row.turn_id)[0] : undefined
  return {
    ...(proposal
      ? {
          sessionMessage: {
            id: proposal.id,
            toSessionId: proposal.to_session_id,
            toTitle: proposal.toTitle,
            toAgent: proposal.toAgent,
            content: proposal.content,
            status: proposal.status,
          },
        }
      : {}),
    ...(documents ? { documents } : {}),
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    ...(row.origin ? { origin: row.origin } : {}),
    content: row.content,
    model: row.model,
    taskId: row.task_id,
    taskHeld: row.task_held,
    existingFiles: row.existing_files,
    turnId: row.turn_id,
    ...(row.stopped ? { stopped: true } : {}),
    ...(row.cutReport ? { cutReport: row.cutReport } : {}),
    ...(row.taskReport ? { taskReport: withReviewState(row.taskReport) } : {}),
    createdAt: row.created_at,
  }
}

function sessionIdFromUrl(url: URL): string | null {
  const match = url.pathname.match(
    /^\/api\/chat\/sessions\/([^/]+)(?:\/messages|\/timeline|\/context|\/turn-status|\/stop|\/archive|\/restore|\/exec|\/console|\/cli-command|\/rewind|\/changes|\/undo|\/redo)?$/,
  )
  if (!match?.[1]) return null
  try {
    const id = decodeURIComponent(match[1]).trim()
    return id && id.length <= 128 ? id : null
  } catch {
    return null
  }
}

/** La sesión de la URL, solo si el proyecto pedido es el suyo. */
function scopedSession(req: Request, url: URL): ChatSessionRecord | Response {
  const id = sessionIdFromUrl(url)
  const session = id ? getChatSession(id) : null
  if (!session) return errorResponse('Chat session not found', 404)
  const selected =
    req.headers.get('x-orchestos-project-id')?.trim() || url.searchParams.get('project')?.trim()
  if (selected !== (session.project_id ?? 'none'))
    return errorResponse('Chat session scope mismatch', 403)
  return session
}

function checkpointScope(session: ChatSessionRecord, turnId: string) {
  if (!session.project_id) throw new CheckpointError('No project files in this chat', 400)
  if (getTurn(turnId)?.session_id !== session.id)
    throw new CheckpointError('Chat turn not found', 404)
  return {
    root: dashboardProjectFromId(session.project_id).root,
    projectId: session.project_id,
    sessionId: session.id,
    turnId,
  }
}

function checkpointFailure(error: unknown): Response {
  if (error instanceof CheckpointError || error instanceof DashboardProjectError)
    return errorResponse(error.message, error.status)
  if (error instanceof ChatSessionBusyError) return errorResponse(error.message, 409)
  throw error
}

export async function handleApiChatSessionChanges(req: Request, url: URL): Promise<Response> {
  const session = scopedSession(req, url)
  if (session instanceof Response) return session
  const query = z
    .object({ turn: z.string().min(1), action: z.enum(['undo', 'redo']) })
    .safeParse({ turn: url.searchParams.get('turn'), action: url.searchParams.get('action') })
  if (!query.success) return errorResponse('Invalid turn or action', 400)
  try {
    const scope = checkpointScope(session, query.data.turn)
    return jsonResponse(await previewChanges({ ...scope, action: query.data.action }))
  } catch (error) {
    return checkpointFailure(error)
  }
}

export async function handleApiChatSessionRestoreChanges(
  req: Request,
  url: URL,
): Promise<Response> {
  const session = scopedSession(req, url)
  if (session instanceof Response) return session
  const parsed = await readBody(
    z.object({ turnId: z.string().min(1), fingerprint: z.string().min(1) }),
    req,
  )
  if (!parsed.ok) return errorResponse('Invalid turn or fingerprint', 400)
  try {
    const scope = checkpointScope(session, parsed.data.turnId)
    return jsonResponse(
      await restoreChanges({
        ...scope,
        fingerprint: parsed.data.fingerprint,
        action: url.pathname.endsWith('/redo') ? 'redo' : 'undo',
      }),
    )
  } catch (error) {
    return checkpointFailure(error)
  }
}

export async function handleApiChatSessionRewind(req: Request, url: URL): Promise<Response> {
  const session = scopedSession(req, url)
  if (session instanceof Response) return session
  const parsed = await readBody(
    z.object({
      messageId: z.number().int().positive(),
      restoreFiles: z.boolean().optional(),
      fingerprint: z.string().optional(),
    }),
    req,
  )
  if (!parsed.ok) return errorResponse('Invalid message id', 400)
  const { messageId, restoreFiles, fingerprint } = parsed.data
  try {
    if (restoreFiles) {
      const target = rewindTargetTurn(session.id, messageId)
      if (!target) return errorResponse('User message not found', 404)
      if (target.turnId) {
        const scope = checkpointScope(session, target.turnId)
        const preview = await previewChanges({ ...scope, action: 'undo' })
        if (preview.fingerprint !== fingerprint)
          throw new CheckpointError('Files changed, review again')
        // Primero se deshace: si falla, la conversación queda entera.
        if (preview.files.length)
          await restoreChanges({ ...scope, action: 'undo', fingerprint: preview.fingerprint })
      }
    }
    const result = rewindToUserMessage(session.id, messageId)
    return result ? jsonResponse(result) : errorResponse('User message not found', 404)
  } catch (error) {
    return checkpointFailure(error)
  }
}

export async function handleApiChatSessionCliCommand(
  req: Request,
  url: URL,
  deps: { execute?: typeof runCodexChatCommand } = {},
): Promise<Response> {
  const id = sessionIdFromUrl(url)
  const session = id ? getChatSession(id) : null
  if (!session || !id) return errorResponse('Chat session not found', 404)
  const selected =
    req.headers.get('x-orchestos-project-id')?.trim() || url.searchParams.get('project')?.trim()
  if (selected !== (session.project_id ?? 'none'))
    return errorResponse('Chat session scope mismatch', 403)
  const parsed = await readBody(z.object({ name: z.unknown() }).passthrough(), req)
  if (!parsed.ok) return errorResponse('Invalid JSON body', 400)
  const { name } = parsed.data
  if (session.agent !== 'codex' || name !== 'compact')
    return errorResponse('Unsupported CLI command', 400)
  if (!getCodexChatThread(id).threadId)
    return errorResponse('No Codex thread. Start a conversation first.', 409)
  if (hasActiveTurn(id)) return errorResponse('Chat session is busy', 409)
  try {
    await (deps.execute ?? runCodexChatCommand)(id, name)
    return jsonResponse({ ok: true })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 502)
  }
}

export interface ConsoleLine {
  at: string
  kind: 'turn' | 'step' | 'command' | 'output' | 'error'
  text: string
}

export function handleApiChatSessionExec(req: Request, url: URL): Promise<Response> {
  return execConsoleCommand(req, url)
}

async function execConsoleCommand(req: Request, url: URL): Promise<Response> {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  const session = getChatSession(id)
  if (!session) return errorResponse('Chat session not found', 404)
  if (!session.project_id) return errorResponse('Console commands require a project session', 400)
  const selected =
    req.headers.get('x-orchestos-project-id')?.trim() || url.searchParams.get('project')?.trim()
  if (selected !== session.project_id)
    return errorResponse('Console commands require an explicit project', 403)

  let parsed: unknown
  try {
    parsed = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 400)
  }
  const cmd =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as { cmd?: unknown }).cmd
      : undefined
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 1000) {
    return errorResponse('cmd must contain 1-1000 characters', 400)
  }

  try {
    const project = dashboardProjectFromId(session.project_id)
    const result = await runOneCheck({ cmd }, project.root)
    const row = insertConsoleCommand({
      sessionId: id,
      cmd,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut,
      elapsedMs: result.elapsedMs,
    })
    return jsonResponse({
      cmd: result.cmd,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      elapsedMs: result.elapsedMs,
      timedOut: result.timedOut,
      id: row.id,
    })
  } catch (error) {
    const status = error instanceof DashboardProjectError ? error.status : 500
    return errorResponse(error instanceof Error ? error.message : String(error), status)
  }
}

export function handleApiChatSessionConsole(url: URL): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  const session = getChatSession(id)
  if (!session) return errorResponse('Chat session not found', 404)

  const lines: ConsoleLine[] = []
  for (const turn of listChatTurns(id)) {
    lines.push({ at: turn.created_at, kind: 'turn', text: `[turn] ${turn.status}` })
    if (turn.error) lines.push({ at: turn.updated_at, kind: 'error', text: turn.error })
    if (turn.task_id) {
      for (const step of getRunSteps(turn.task_id, 0, session.project_id)) {
        if (step.type === 'agent_activity' || step.type === 'phase') continue
        let text = `[tool] ${step.label}`
        if (step.type === 'text') text = `[text] ${step.detail || step.label}`
        if (step.type === 'notice') text = `[notice] ${step.label}`
        if (step.type === 'step_finish') {
          const tokens = step.tokens_json ? ` ${step.tokens_json}` : ''
          const cost = step.cost_usd != null ? ` cost ${step.cost_usd}` : ''
          text = `[step]${tokens}${cost}`
        }
        lines.push({ at: step.created_at, kind: 'step', text })
      }
    }
  }
  for (const command of listConsoleCommands(id)) {
    lines.push({ at: command.created_at, kind: 'command', text: `$ ${command.cmd}` })
    if (command.stdout) lines.push({ at: command.created_at, kind: 'output', text: command.stdout })
    if (command.stderr) lines.push({ at: command.created_at, kind: 'error', text: command.stderr })
    lines.push({
      at: command.created_at,
      kind: command.exit_code === 0 ? 'output' : 'error',
      text: `exit ${command.exit_code}`,
    })
  }
  lines.sort((a, b) => a.at.localeCompare(b.at))
  return jsonResponse({ lines, pending: hasActiveTurn(id) })
}

function validTitle(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim().length > 0 && value.trim().length <= TITLE_MAX_LENGTH
  )
}

// I.4 (Mes 30) — el aside de conversaciones filtra por proyecto activo. Sin
// proyecto (sesión general), lista las sesiones con project_id null — nunca
// TODAS, mezclar chats de proyectos distintos no tiene sentido con >1 proyecto.
export function handleApiChatSessionsList(req: Request): Response {
  const params = new URL(req.url).searchParams
  const archive = params.get('archived') === '1' ? 'archived' : 'active'
  if (
    archive === 'archived' &&
    !params.has('project') &&
    !req.headers.get('x-orchestos-project-id')
  ) {
    return jsonResponse(listChatSessions(undefined, archive).map(toSessionRow))
  }
  if (!req.headers.get('x-orchestos-project-id') && params.get('project') === 'none') {
    return jsonResponse(listChatSessions(null, archive).map(toSessionRow))
  }
  let projectId: string | null
  try {
    const selected =
      req.headers.get('x-orchestos-project-id')?.trim() || params.get('project')?.trim()
    projectId = selected ? resolveDashboardProject(req).id : null
  } catch {
    projectId = null
  }
  return jsonResponse(listChatSessions(projectId, archive).map(toSessionRow))
}

export function handleApiChatActivity(): Response {
  return jsonResponse(
    activeChatTurnActivity().flatMap((activity) => {
      const session = getChatSession(activity.id)
      if (!session?.project_id || session.archived_at) return []
      const project = getProjectById(session.project_id)
      if (!project || project.removed_at) return []
      const turn = getActiveTurn(activity.id)
      const approvals = turn ? chatTurnApprovals(turn.id).map((request) => request.approvalId) : []
      return [{ ...activity, projectId: project.id, ...(approvals.length ? { approvals } : {}) }]
    }),
  )
}

export async function handleApiChatSessionsCreate(
  req: Request,
  fallbackProject?: DashboardProjectContext,
  defaultAgentDeps: DefaultChatAgentDeps = {},
): Promise<Response> {
  let parsed: unknown
  try {
    parsed = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 400)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return errorResponse('JSON body must be an object', 400)
  }
  const body = parsed as { projectId?: unknown; agent?: unknown; mode?: unknown; title?: unknown }

  if (
    body.projectId !== undefined &&
    body.projectId !== null &&
    typeof body.projectId !== 'string'
  ) {
    return errorResponse('projectId must be a string or null', 400)
  }
  const explicitProject =
    req.headers.get('x-orchestos-project-id')?.trim() ||
    new URL(req.url).searchParams.get('project')?.trim()
  let selectedProject = explicitProject && explicitProject !== 'none' ? fallbackProject : undefined
  if (
    body.projectId === undefined &&
    !selectedProject &&
    explicitProject &&
    explicitProject !== 'none'
  ) {
    try {
      selectedProject = resolveDashboardProject(req)
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? Number(error.status) : 400
      return errorResponse(error instanceof Error ? error.message : String(error), status)
    }
  }
  const projectId =
    body.projectId === undefined ? (selectedProject?.id ?? null) : (body.projectId as string | null)
  let configRoot = selectedProject?.root
  if (projectId) {
    try {
      configRoot = dashboardProjectFromId(projectId).root
    } catch (error) {
      const status = error instanceof Error && 'status' in error ? Number(error.status) : 400
      return errorResponse(error instanceof Error ? error.message : String(error), status)
    }
  }
  const agent =
    body.agent ??
    (await readDefaultChatAgent(
      projectId !== null ? loadOrcheConfig(configRoot!).agent : undefined,
      defaultAgentDeps,
    )) ??
    'api'
  if (
    typeof agent !== 'string' ||
    (agent !== 'local' &&
      agent !== 'api' &&
      !cliChatAdapterFor(agent)?.chat &&
      !cliChatAdapterFor(agent)?.terminal)
  ) {
    return errorResponse('chat no soportado', 400)
  }
  // R.1 — la autoridad de ejecutar no es una preferencia que el dashboard
  // deba reconstruir: nace del contexto persistido de la sesión. Las sesiones
  // nuevas de proyecto entran en Code; las generales permanecen en Chat.
  // Una sesión de proyecto no puede quedar en Chat: ahí el selector de permisos
  // se ignoraría.
  const mode = body.mode ?? 'chat'
  if (typeof mode !== 'string' || !MODES.has(mode as ChatSessionMode)) {
    return errorResponse('Invalid mode', 400)
  }
  if (body.title !== undefined && !validTitle(body.title)) {
    return errorResponse(`title must contain 1-${TITLE_MAX_LENGTH} characters`, 400)
  }

  try {
    const session = createChatSession({
      projectId,
      agent,
      mode: projectId === null ? (mode as ChatSessionMode) : 'code',
      title: body.title as string | undefined,
    })
    return jsonResponse(toSessionRow(session), 201)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('FOREIGN KEY constraint failed')) {
      return errorResponse('projectId does not reference an existing project', 400)
    }
    return errorResponse(message, 500)
  }
}

export function handleApiChatSessionMessages(url: URL): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  if (!getChatSession(id)) return errorResponse('Chat session not found', 404)
  return jsonResponse(sessionMessageRows(id))
}

export function handleApiChatSessionTimeline(url: URL): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  if (!getChatSession(id)) return errorResponse('Chat session not found', 404)
  const turns = listChatTurns(id)
  const messages = sessionMessageRows(id)
  const commands = listConsoleCommands(id)
  const steps = listChatTurnSteps(id)
  const inbound = listApprovedInbound(id).map((row) => ({
    kind: 'session-message' as const,
    id: row.id,
    at: row.decided_at ?? row.created_at,
    fromTitle: row.fromTitle,
    fromAgent: row.fromAgent,
    content: row.content,
    consumed: row.consumed_turn_id !== null,
  }))
  const events = [
    ...inbound,
    ...turns.map((turn) => ({ kind: 'turn' as const, at: turn.created_at, turnId: turn.id })),
    ...steps.map((step) => ({
      kind: 'step' as const,
      at: step.created_at,
      turnId: step.turn_id,
      seq: step.seq,
    })),
    ...commands.map((command) => ({
      kind: 'command' as const,
      at: command.created_at,
      id: command.id,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at) || ('seq' in a ? a.seq : 0) - ('seq' in b ? b.seq : 0))
  const activeTurn = getActiveTurn(id)
  return jsonResponse({
    approvals: activeTurn ? chatTurnApprovals(activeTurn.id) : [],
    live: getLiveText(id),
    turns: turns.map((turn) => ({
      id: turn.id,
      status: turn.status,
      settled: turnSettled(turn),
      createdAt: turn.created_at,
      updatedAt: turn.updated_at,
      error: turn.error,
      steps: steps
        .filter((step) => step.turn_id === turn.id)
        .map((step) => ({
          seq: step.seq,
          type: step.type,
          ...(step.type === 'notice' && step.detail ? { notice: JSON.parse(step.detail) } : {}),
          tool: step.tool,
          target: step.target,
          added: step.added,
          removed: step.removed,
          exitCode: step.exit_code,
          ok: step.ok === null ? null : step.ok === 1,
          output: step.output,
          detail: step.detail,
          durationMs: step.duration_ms,
          createdAt: step.created_at,
        })),
    })),
    messages,
    commands: commands.map((command) => ({
      id: command.id,
      cmd: command.cmd,
      exitCode: command.exit_code,
      stdout: command.stdout,
      stderr: command.stderr,
      elapsedMs: command.elapsed_ms,
      createdAt: command.created_at,
    })),
    pending: hasActiveTurn(id),
    followupPending: hasChatFollowupWork(id),
    events,
  })
}

export async function handleApiChatSessionContext(url: URL): Promise<Response> {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  if (!getChatSession(id)) return errorResponse('Chat session not found', 404)
  const empty = { used: null, window: null, pct: null, model: null, source: null, engine: null }
  const turn = [...listChatTurns(id)].reverse().find((candidate) => candidate.run_id)
  if (!turn?.run_id) return jsonResponse(empty)
  const run = getRun(turn.run_id)
  if (!run) return jsonResponse(empty)
  const requestedModel = cleanContextModel(url.searchParams.get('model')?.trim() ?? '')
  const runModel = cleanContextModel(run.model)
  const model = requestedModel || runModel
  const engine = run.provider || null
  // CX.6 — medido por el CLI (última llamada) solo si el modelo pedido es el que corrió el run.
  if (
    run.context_used_tokens != null &&
    run.context_window_tokens != null &&
    run.context_window_tokens > 0 &&
    (!requestedModel || requestedModel === runModel)
  ) {
    const { context_used_tokens: used, context_window_tokens: window } = run
    return jsonResponse({
      used,
      window,
      ...(await modelMaximum(runModel, window)),
      pct: (used / window) * 100,
      model: runModel,
      source: 'measured',
      engine,
    })
  }
  // CX.6.1 — lo medido se conserva; la ventana se estima si el CLI no la dio o el modelo pedido es otro.
  if (run.context_used_tokens != null) {
    const used = run.context_used_tokens
    const window = await windowFor(engine, model)
    return jsonResponse({
      used,
      window,
      ...(await modelMaximum(model, window)),
      pct: window ? (used / window) * 100 : null,
      model,
      source: 'estimated',
      engine,
    })
  }
  // Un CLI llama al modelo varias veces por turno: sin su medición, la suma del run no es el contexto.
  if (engine && KNOWN_CLIS.some((cli) => cli.id === engine)) return jsonResponse(empty)
  const used = run.input_tokens + run.cache_read_tokens + run.cache_write_tokens + run.output_tokens
  const window = await windowFor(engine, model)
  return jsonResponse({
    used,
    window,
    ...(await modelMaximum(model, window)),
    pct: window ? (used / window) * 100 : null,
    model,
    source: 'estimated',
    engine,
  })
}

async function windowFor(engine: string | null, model: string): Promise<number | null> {
  return (
    (engine === 'codex' ? codexContextWindow(model) : null) ??
    (engine
      ? getLatestMeasuredContextWindow(engine, (m) => cleanContextModel(m) === model)
      : null) ??
    (await contextWindowFor(model))
  )
}

/** Lo que el modelo admite por API, solo cuando el CLI da menos. */
async function modelMaximum(model: string, window: number | null): Promise<{ modelMax?: number }> {
  const max = await contextWindowFor(model)
  return max && window && max > window ? { modelMax: max } : {}
}

function cleanContextModel(model: string): string {
  return model
    .replace(/\s+via\s+.+$/i, '')
    .replace(/\s*\(effort: [^)]+\)/i, '')
    .trim()
}

type ChatTurnStatusRow =
  | { kind: 'none' }
  | { kind: 'pending'; turnId: string; requestKey: string }
  | { kind: 'failed'; error: string | null }
  | { kind: 'interrupted'; userContent: string | null; hasAttachments: boolean }

// R.5 (decisión 11) — al montar/recargar una sesión, el cliente pregunta acá
// si hay un turno en curso o si el último terminó failed/interrupted sin
// que nadie lo haya visto. 'completed' no aplica: ya está en chat_messages,
// que es lo que fetchChatSession() ya trae. SES.1c persiste el texto original
// para ofrecer un nuevo turno explícito; los adjuntos deben adjuntarse otra vez.
export function handleApiChatSessionTurnStatus(url: URL): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  if (!getChatSession(id)) return errorResponse('Chat session not found', 404)
  const turn = getLastTurn(id)
  if (!turn || (turn.origin === 'task-event' && turn.status !== 'pending'))
    return jsonResponse({ kind: 'none' } satisfies ChatTurnStatusRow)
  const interrupted = () =>
    jsonResponse({
      kind: 'interrupted',
      userContent: turn.origin === 'task-event' ? null : turn.user_content,
      hasAttachments: turn.has_attachments === 1,
    } satisfies ChatTurnStatusRow)
  // Completed and cancelled turns already have their persisted text in chat_messages.
  if (turn.status === 'completed' || turn.status === 'cancelled')
    return jsonResponse({ kind: 'none' } satisfies ChatTurnStatusRow)
  if (turn.status === 'failed') {
    return jsonResponse({ kind: 'failed', error: turn.error } satisfies ChatTurnStatusRow)
  }
  if (turn.status === 'interrupted') {
    return interrupted()
  }
  // status === 'pending': lease vencido y nadie lo reclamó todavía es, para
  // el cliente, indistinguible de interrupted; el arranque y beginTurn lo reconcilian.
  const leaseExpired = !turn.owner_expires_at || turn.owner_expires_at < new Date().toISOString()
  if (leaseExpired) return interrupted()
  return jsonResponse({
    kind: 'pending',
    turnId: turn.id,
    requestKey: turn.request_key,
  } satisfies ChatTurnStatusRow)
}

export async function handleApiChatSessionPatch(req: Request, url: URL): Promise<Response> {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)

  let parsed: unknown
  try {
    parsed = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 400)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return errorResponse('JSON body must be an object', 400)
  }
  const body = parsed as Record<string, unknown>
  const keys = Object.keys(body)
  if (keys.length === 0 || keys.some((key) => key !== 'mode' && key !== 'title')) {
    return errorResponse('Only mode and title can be changed; agent is immutable', 400)
  }
  if (
    body.mode !== undefined &&
    (typeof body.mode !== 'string' || !MODES.has(body.mode as ChatSessionMode))
  ) {
    return errorResponse('Invalid mode', 400)
  }
  if (body.mode === 'chat' && getChatSession(id)?.project_id)
    return errorResponse('Project sessions use code mode', 400)
  if (body.title !== undefined && !validTitle(body.title)) {
    return errorResponse(`title must contain 1-${TITLE_MAX_LENGTH} characters`, 400)
  }

  const updated = updateChatSession(id, {
    mode: body.mode as ChatSessionMode | undefined,
    title: body.title as string | undefined,
  })
  return updated
    ? jsonResponse(toSessionRow(updated))
    : errorResponse('Chat session not found', 404)
}

export function handleApiChatSessionDelete(
  url: URL,
  storageOptions: StorageOptions = {},
): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  // R.5 (decisión 10) — un turno pending con lease vigente es trabajo en
  // vuelo; el CASCADE de chat_sessions se lo llevaría sin que nadie lo viera.
  if (hasActiveTurn(id)) {
    return errorResponse('Cannot delete a conversation with a response in progress', 409)
  }
  const session = getChatSession(id)
  if (session) {
    try {
      removeChatTranscripts(
        {
          claudeSessionId: getClaudeChatSession(id).sessionId,
          codexThreadId: getCodexChatThread(id).threadId,
        },
        storageOptions,
      )
    } catch (error) {
      console.error('[storage] Could not remove chat transcripts', error)
    }
  }
  if (session?.project_id === null) removeChatDirectory(id)
  return deleteChatSession(id)
    ? jsonResponse({ ok: true })
    : errorResponse('Chat session not found', 404)
}

export function handleApiChatDocument(url: URL): Response {
  const match = url.pathname.match(/^\/api\/chat\/sessions\/([^/]+)\/files$/)
  if (!match?.[1]) return errorResponse('Invalid session id', 400)
  try {
    const id = decodeURIComponent(match[1])
    const session = getChatSession(id)
    if (!session || session.project_id !== null) return errorResponse('Chat session not found', 404)
    const path = resolveChatDocument(id, url.searchParams.get('path') ?? '')
    // Serve as a download: generated HTML/SVG must not execute in the dashboard origin.
    return new Response(readFileSync(path), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(path))}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "sandbox; default-src 'none'",
      },
    })
  } catch {
    return errorResponse('Document not found or outside chat folder', 404)
  }
}

export function handleApiChatSessionArchive(url: URL, restore = false): Response {
  const id = sessionIdFromUrl(url)
  if (!id) return errorResponse('Invalid session id', 400)
  // SES.1 — archivar = detener + archivar: el abort llega a terminateTree del executor.
  if (!restore) stopActiveChatTurn(id)
  const updated = restore ? restoreChatSession(id) : archiveChatSession(id)
  return updated
    ? jsonResponse(toSessionRow(updated))
    : errorResponse('Chat session not found', 404)
}

export async function handleApiChatSessionStop(req: Request, url: URL): Promise<Response> {
  const id = sessionIdFromUrl(url)
  if (!id || !getChatSession(id)) return errorResponse('Chat session not found', 404)
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 400)
  }
  const turnId =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as { turnId?: unknown }).turnId
      : undefined
  if (typeof turnId !== 'string' || !turnId.trim()) {
    skipPendingChatFollowups(id, 'stopped-by-user')
    return stopActiveChatTurn(id)
      ? jsonResponse({ status: 'stopping' }, 202)
      : jsonResponse({ status: 'idle' })
  }
  const turn = getTurn(turnId)
  if (!turn || turn.session_id !== id) return errorResponse('Chat turn not found', 404)
  skipPendingChatFollowups(id, 'stopped-by-user')
  if (stopChatTurn(id, turnId)) return jsonResponse({ status: 'stopping' }, 202)
  // The turn ended as Stop was pressed and a task result already opened the next one.
  const active = getActiveTurn(id)
  if (active?.origin === 'task-event' && stopChatTurn(id, active.id))
    return jsonResponse({ status: 'stopping' }, 202)
  return jsonResponse({ status: turn.status })
}

export function handleApiSessionMessageDecision(url: URL): Response {
  const match = url.pathname.match(/^\/api\/chat\/session-messages\/([^/]+)\/(approve|discard)$/)
  if (!match?.[1]) return errorResponse('Invalid session message id', 400)
  try {
    const row =
      match[2] === 'approve'
        ? approveSessionMessage(decodeURIComponent(match[1]))
        : discardSessionMessage(decodeURIComponent(match[1]))
    return jsonResponse({ id: row.id, status: row.status })
  } catch (error) {
    if (error instanceof SessionMessageError) return errorResponse(error.message, error.status)
    throw error
  }
}
