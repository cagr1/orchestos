import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DevApprovalMode, TurnPolicy } from '../../agent-policy/turn-policy.ts'
import { decideClaudeResume } from '../../chat/claude-resume.ts'
import {
  contextDelta,
  type GitProbe,
  type GitState,
  gitDelta,
  gitState,
  systemGitProbe,
} from '../../chat/context-delta.ts'
import {
  clearClaudeChatSession,
  getChatContextState,
  getClaudeChatSession,
  setChatContextState,
  setClaudeChatSession,
} from '../../db/chat-sessions.ts'
import type { McpOffer } from '../../mcp/adapters.ts'
import { type ReadAudit, uninstrumentedReadAudit } from '../read-audit.ts'
import { CliFailure, type CliNotice, cliFailureNotice } from './cli-failure.ts'
import { KNOWN_CLIS } from './cli-registry.ts'
import { CODEX_CHAT_EFFORT_LEVELS, runCodexChat } from './codex.ts'
import { CLAUDE_CLI_EFFORTS, ClaudeSessionNotFoundError, runClaudeChat } from './external.ts'
import { runOpencodeChat } from './opencode.ts'
import type { ExecutorStepEvent } from './step-event.ts'

export interface CliRoleDeps {
  claude?: typeof runClaudeChat
  codex?: typeof runCodexChat
  opencode?: typeof runOpencodeChat
  git?: GitProbe
}

export interface CliRoleInput {
  cwd: string
  projectRoot?: string
  system: string
  message: string
  timeout: number | undefined
  model: string
  effort?: string
  readDirs?: string[]
  deps?: CliRoleDeps
}

export interface CliRoleResult {
  text: string
  inputTokens: number
  outputTokens: number
  model: string
  usd?: number | null
}

export interface CliTurnInput extends Omit<CliRoleInput, 'timeout'> {
  cut?: boolean
  devApprovalMode?: DevApprovalMode
  policy?: TurnPolicy
  generalChat?: boolean
  signal?: AbortSignal
  hasProjectContext: boolean
  sessionId?: string
  historyLength: number
  transcript: string
  imagePaths: string[]
  attachmentsDir?: string
  mcpOffer?: McpOffer
  onStep: (step: ExecutorStepEvent) => void
  onText: (text: string) => void
  resetText?: () => void
}

export interface CliTurnResult extends CliRoleResult {
  usagePartial?: boolean
  resultLabel: string
  readAudit: ReadAudit
  responseReadAudit?: ReadAudit
  cacheReadTokens?: number
  cacheWriteTokens?: number
  cliSessionId?: string
  contextUsed?: number | null
  contextWindow?: number | null
  afterSuccess?: () => void
}

export interface CliChatAdapter {
  chat: boolean
  terminal?: boolean
  reason?: string
  label: string
  efforts: readonly string[]
  /** Codex offers create_task only on its persistent session transport. */
  taskToolRequiresSession: boolean
  validateModel: (model: string | undefined, models: readonly { id: string }[]) => string | null
  runTurn: (input: CliTurnInput) => Promise<CliTurnResult>
  runRole: (input: CliRoleInput) => Promise<CliRoleResult>
  failure: (
    error: Error & { readAudit?: ReadAudit },
    model?: string,
  ) => {
    notice?: CliNotice
    message: string
    record?: { error: string; readAudit: ReadAudit }
  }
}

const adapters = new Map<string, CliChatAdapter>()

/** Public registration used by built-in and additional CLI adapters alike. */
export function registerCliChatAdapter(agent: string, adapter: CliChatAdapter): void {
  if (!KNOWN_CLIS.some((cli) => cli.id === agent)) throw new Error(`Unknown CLI: ${agent}`)
  if (adapters.has(agent)) throw new Error(`CLI chat adapter already registered: ${agent}`)
  adapters.set(agent, adapter)
}

/** Agent ids accepted for chat roles, in registration order, with API last. */
export function roleAgentIds(): string[] {
  return [...adapters.keys(), 'api']
}

export function cliChatAdapterFor(agent: string | undefined): CliChatAdapter | undefined {
  return agent ? adapters.get(agent) : undefined
}

function validateCatalogModel(agent: string): CliChatAdapter['validateModel'] {
  return (model, models) => {
    if (models.length && !model) return `A model is required for the ${agent} CLI session`
    if (model && models.length && !models.some((item) => item.id === model))
      return `Model "${model}" is not available for the ${agent} CLI`
    return null
  }
}

function captureInput(sessionId: string | undefined, text: string): void {
  if (!sessionId || !process.env.ORCHESTOS_GATE_CAPTURE_DIR) return
  try {
    mkdirSync(process.env.ORCHESTOS_GATE_CAPTURE_DIR, { recursive: true })
    writeFileSync(
      join(process.env.ORCHESTOS_GATE_CAPTURE_DIR, `chat-cli-input-${sessionId}.txt`),
      text,
    )
  } catch {}
}

registerCliChatAdapter('claude', {
  chat: true,
  label: 'Claude Code CLI',
  efforts: CLAUDE_CLI_EFFORTS,
  taskToolRequiresSession: false,
  validateModel: validateCatalogModel('claude'),
  runRole: (i) =>
    (i.deps?.claude ?? runClaudeChat)(
      i.cwd,
      i.system,
      i.message,
      i.timeout,
      i.model,
      i.effort,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      i.readDirs,
    ),
  async runTurn(i) {
    const onAbort = () => {
      if (i.sessionId) clearClaudeChatSession(i.sessionId)
    }
    i.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      i.signal?.throwIfAborted()
      const { chatContextHash } = await import('./codex-app-server.ts')
      const contextHash = chatContextHash(i.system)
      const resumeDecision = decideClaudeResume({
        hasSession: !!i.sessionId,
        hasProjectContext: i.hasProjectContext,
        generalChat: i.generalChat,
        stored: i.sessionId
          ? getClaudeChatSession(i.sessionId)
          : { sessionId: null, contextHash: null, messageCount: null },
        historyLength: i.historyLength,
        contextHash,
      })
      const imageNote = i.imagePaths.map((p) => `\nAttached image: ${p}`).join('')
      const turnAt = new Date().toISOString()
      const previousContext = i.sessionId ? getChatContextState(i.sessionId) : null
      const git: GitState =
        i.hasProjectContext && !i.generalChat
          ? gitState(i.deps?.git ?? systemGitProbe, i.projectRoot ?? i.cwd, previousContext)
          : { head: null, commits: [], worktreeChanges: [] }
      const snapshot = { system: i.system, head: git.head, worktree: git.worktree, at: turnAt }
      const hasGitChanges = git.commits.length > 0 || git.worktreeChanges.length > 0
      const formatUpdate = (delta: string) =>
        `<orchestos-context-update>\n${delta}\n</orchestos-context-update>\n\n`
      const newSessionUpdate = previousContext && hasGitChanges ? formatUpdate(gitDelta(git)) : ''
      const resumedUpdate =
        resumeDecision.resume && (resumeDecision.contextUpdate || hasGitChanges)
          ? formatUpdate(contextDelta(previousContext, { ...snapshot, ...git }))
          : ''
      const input = resumeDecision.resume
        ? `${resumedUpdate}${i.message}${imageNote}`
        : `${newSessionUpdate}${i.transcript}${i.message}${imageNote}`
      captureInput(i.sessionId, input)
      const freshPrompt = () => {
        i.onStep({
          type: 'reasoning',
          label: 'Claude session expired — started a new one (earlier turns were resent)',
        })
        const retryInput = `${newSessionUpdate}${i.transcript}${i.message}${imageNote}`
        captureInput(i.sessionId, retryInput)
        return retryInput
      }
      const runTurn = (text: string, resume?: string) =>
        (i.deps?.claude ?? runClaudeChat)(
          i.cwd,
          i.system,
          text,
          undefined,
          i.model,
          i.effort,
          i.onStep,
          i.onText,
          i.attachmentsDir,
          resume,
          i.mcpOffer,
          i.signal,
          i.generalChat,
          i.cut,
          i.readDirs,
          i.devApprovalMode,
          i.policy,
          { freshPrompt, resetText: i.resetText },
        )
      let result: Awaited<ReturnType<typeof runTurn>>
      try {
        result = await runTurn(input, resumeDecision.resume ?? undefined)
      } catch (error) {
        if (i.signal?.aborted) throw error
        if (!i.deps?.claude || !(error instanceof ClaudeSessionNotFoundError)) throw error
        i.resetText?.()
        result = await runTurn(freshPrompt())
      }
      return {
        ...result,
        resultLabel: `${result.model} via Claude Code CLI${result.effort ? ` (effort: ${result.effort})` : ''}`,
        cliSessionId: result.sessionId,
        responseReadAudit: result.readAudit,
        afterSuccess: () => {
          if (
            !i.signal?.aborted &&
            i.sessionId &&
            (i.hasProjectContext || i.generalChat) &&
            result.sessionId
          ) {
            setClaudeChatSession(i.sessionId, result.sessionId, contextHash, i.historyLength + 2)
            setChatContextState(i.sessionId, snapshot)
          }
        },
      }
    } finally {
      i.signal?.removeEventListener('abort', onAbort)
    }
  },
  failure: (e, model) => ({
    message: (e instanceof CliFailure
      ? e.notice
      : cliFailureNotice(e.message, 'Claude Code CLI', model)
    ).message,
    notice:
      e instanceof CliFailure ? e.notice : cliFailureNotice(e.message, 'Claude Code CLI', model),
    record: e.readAudit
      ? { error: `Claude stream failed: ${e.message}`, readAudit: e.readAudit }
      : undefined,
  }),
})

registerCliChatAdapter('codex', {
  chat: true,
  label: 'Codex CLI',
  efforts: CODEX_CHAT_EFFORT_LEVELS,
  taskToolRequiresSession: true,
  validateModel: validateCatalogModel('codex'),
  runRole: (i) =>
    (i.deps?.codex ?? runCodexChat)(
      i.cwd,
      i.system,
      i.message,
      i.timeout,
      i.model,
      i.effort,
      undefined,
      undefined,
      undefined,
      undefined,
      i.projectRoot,
    ),
  async runTurn(i) {
    const result = await runCodexChat(
      i.cwd,
      i.system,
      i.message,
      undefined,
      i.model,
      i.effort,
      i.onStep,
      i.sessionId,
      i.onText,
      i.transcript,
      undefined,
      i.imagePaths,
      i.mcpOffer,
      i.signal,
      i.cut,
      i.devApprovalMode !== undefined && i.devApprovalMode !== 'supervised',
      i.policy,
      { resetText: i.resetText },
    )
    return {
      ...result,
      resultLabel: `${result.model} via Codex CLI${i.effort ? ` (effort: ${i.effort})` : ''}`,
      readAudit: uninstrumentedReadAudit(),
      cliSessionId: result.threadId,
      afterSuccess: () => {
        if (!i.signal?.aborted) result.commitContext?.()
      },
    }
  },
  failure: (e, model) => ({
    message: (e instanceof CliFailure ? e.notice : cliFailureNotice(e.message, 'Codex CLI', model))
      .message,
    notice: e instanceof CliFailure ? e.notice : cliFailureNotice(e.message, 'Codex CLI', model),
    record: { error: `Codex CLI failed: ${e.message}`, readAudit: uninstrumentedReadAudit() },
  }),
})

// OpenCode cannot interrupt chat: stopping waits for the motor to finish.
registerCliChatAdapter('opencode', {
  chat: false,
  terminal: true,
  reason: 'OpenCode se usa como terminal en el tab Dev; el chat no lo ejecuta.',
  label: 'OpenCode CLI',
  efforts: [],
  taskToolRequiresSession: false,
  validateModel: validateCatalogModel('opencode'),
  runRole: (i) =>
    (i.deps?.opencode ?? runOpencodeChat)(i.cwd, i.system, i.message, i.timeout, i.model),
  async runTurn() {
    throw new Error('chat no soportado')
  },
  failure: (e) => ({ message: e.message }),
})
