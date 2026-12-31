import { Database } from 'bun:sqlite'
import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { resolveTurnPolicy, type TurnPolicy } from '../../agent-policy/turn-policy.ts'
import { check, parseJson, z } from '../../boundary/index.ts'
import { mcpResultText } from '../../boundary/mcp-result.ts'
import {
  type ContextSnapshot,
  contextDelta,
  type GitProbe,
  type GitState,
  gitDelta,
  gitState,
} from '../../chat/context-delta.ts'
import { redactSensitive } from '../../security/secrets.ts'
import type { ApprovalAdapter } from '../approvals.ts'
import { decideApproval } from '../approvals.ts'
import {
  brokenBinaryError,
  directCommand,
  terminateTree,
  treeSpawnOptions,
} from '../process-tree.ts'
import {
  AGENT_IDLE_REASON,
  AgentIdleError,
  type AgentIdleOptions,
  watchAgentIdle,
} from './agent-idle.ts'
import { AgentRecoveryError, type RecoveryUsage, recoverAgentTurn } from './agent-recovery.ts'
import { CliFailure, type CliNotice, classifyCliFailure, cliFailureNotice } from './cli-failure.ts'
import { CODEX_LEAN_ARGS } from './codex.ts'
import { codexApprovalRequest } from './codex-approval.ts'
import { type ExecutorStepEvent, readonlyCommandTarget } from './step-event.ts'
import { codexHomeRoots } from './task-secret-paths.ts'

type JsonRpcMessage = {
  id?: string | number
  method?: string
  params?: any
  result?: any
  error?: { code?: number; message?: string; data?: unknown }
}
type Child = ChildProcessWithoutNullStreams

export function codexTurnSandbox(policy: TurnPolicy, writableRoots: string[]) {
  return policy.codexSandbox === 'workspace-write'
    ? {
        type: 'workspaceWrite',
        writableRoots: [...new Set([...writableRoots, ...codexHomeRoots()])],
        networkAccess: policy.commandNetwork,
      }
    : { type: 'readOnly', networkAccess: policy.commandNetwork }
}

const skillsListSchema = z.object({
  data: z.array(
    z.object({
      cwd: z.string(),
      skills: z.array(
        z.object({ name: z.string(), description: z.string(), enabled: z.boolean() }),
      ),
    }),
  ),
})

type TurnDiagnostics = {
  notifications: Record<string, number>
  dropped: Record<string, number>
  stdoutBytes: number
  stderrBytes: number
  nativeLogReadErrors?: number
}

function turnDiagnostics(): TurnDiagnostics {
  return {
    notifications: Object.create(null),
    dropped: Object.create(null),
    stdoutBytes: 0,
    stderrBytes: 0,
  }
}

type TurnState = {
  turnId: string | null
  idle?: ReturnType<typeof watchAgentIdle>
  idleExpired: boolean
  finished: boolean
  retired: Set<string>
  text: string
  messageItemId?: string
  messageBoundary?: boolean
  usage?: Record<string, number>
  /** CX.6.1 — último evento de uso y ventana del modelo. */
  lastUsage?: any
  contextWindow?: number | null
  onDelta?: (delta: string) => void
  onStep?: (event: ExecutorStepEvent) => void
  logPhase?: (event: string, details?: Record<string, unknown>) => void
  firstDelta?: boolean
  responseStarted?: boolean
  lastNotice?: CliNotice
  model?: string
  diagnostics: TurnDiagnostics
  finish: (error?: Error) => void
  onTurnId?: () => void
  /** The agent started a tool: repeating the task in another thread would repeat its work. */
  worked?: boolean
}

type TaskApprovalThread = {
  rootId: string
  turnId?: string
  items: Map<string, unknown>
}

type TurnOptions = {
  signal?: AbortSignal
  idleOptions?: AgentIdleOptions
  onStep?: TurnState['onStep']
  priceUsage?: (usage: Omit<RecoveryUsage, 'usd'>, model?: string) => number | null
}

function measuredUsage(state: TurnState, priceUsage?: TurnOptions['priceUsage'], model?: string) {
  if (!state.usage) return
  const cacheReadTokens = state.usage.cachedInputTokens ?? 0
  const tokens = {
    inputTokens: Math.max(0, (state.usage.inputTokens ?? 0) - cacheReadTokens),
    cacheReadTokens,
    cacheWriteTokens: state.usage.cacheWriteInputTokens ?? 0,
    outputTokens: state.usage.outputTokens ?? 0,
  }
  return { ...tokens, usd: priceUsage?.(tokens, model) ?? null }
}

class CodexAppServerError extends Error {
  constructor(
    message: string,
    readonly protocol = false,
  ) {
    super(message)
  }
}

const NO_USAGE: RecoveryUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  usd: null,
}

class ThreadOpenIdleError extends AgentIdleError {}

function attemptFailure(cause: unknown, sessionId?: string, usage?: RecoveryUsage) {
  const error = cause instanceof Error ? cause : new Error(String(cause))
  if (error instanceof ThreadOpenIdleError) return { kind: 'idle' as const, usage }
  if (error instanceof AgentIdleError)
    return { kind: 'idle' as const, retryable: false as const, sessionId, usage }
  return {
    kind: isExpiredThreadError(error.message) ? ('expired' as const) : ('failed' as const),
    error,
    sessionId,
    usage,
  }
}

function schedule(options: AgentIdleOptions | undefined, callback: () => void, ms: number) {
  if (options?.clock) return options.clock.schedule(callback, ms)
  const timer = setTimeout(callback, ms)
  return () => clearTimeout(timer)
}

export interface CodexAppServerThreadStore {
  get(sessionId: string): { threadId: string | null; contextHash: string | null }
  set(sessionId: string, threadId: string, contextHash: string): void
}

interface CodexAppServerOptions {
  binary: string
  env: Record<string, string>
  store: CodexAppServerThreadStore
  lean?: boolean
  permissionArgs?: string[]
  spawnProcess?: (binary: string, args: string[], env: Record<string, string>) => Child
  stopTimeoutMs?: number
  gitDir?: (cwd: string) => string
  /** USO.96 — último contexto enviado por sesión; sin él, el reenvío es el system completo. */
  context?: {
    get(sessionId: string): ContextSnapshot | null
    set(sessionId: string, state: ContextSnapshot): void
  }
  git?: GitProbe
}

/** Override de config que se pasa al hilo (AT.20/AT.21: servidor MCP con `create_task` y/o `run_readonly`). */
type ThreadConfig = Record<string, unknown>

function normalizedPrompt(prompt: string): string {
  return prompt
    .replace(/^Now:.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function codexContextHash(prompt: string): string {
  return createHash('sha256').update(normalizedPrompt(prompt)).digest('hex')
}

/** Mismo hash, nombre neutro: lo usan también los chats de otros CLI (AT.19.1). */
export const chatContextHash = codexContextHash

export class CodexAppServer {
  private child: Child | null = null
  private stopping: Promise<void> = Promise.resolve()
  private reader: ReturnType<typeof createInterface> | null = null
  private nextId = 1
  private pending = new Map<
    string | number,
    { resolve(value: any): void; reject(error: Error): void }
  >()
  private ready: Promise<void> | null = null
  private resumed = new Set<string>()
  /** AT.20 — si el hilo se abrió/reanudó con la herramienta `create_task` (solo en este proceso). */
  /** Clave de las herramientas MCP (conjunto + raíz) con que se abrió cada hilo; '' = ninguna. */
  private toolOffered = new Map<string, string>()
  private turns = new Map<string, TurnState>()
  private openChatTurns = 0
  private taskApprovals = new Map<
    string,
    { adapter: ApprovalAdapter; cwd: string; threads: Map<string, TaskApprovalThread> }
  >()
  private taskThreads = new Map<string, TaskApprovalThread>()
  private handlesTaskApprovals = false
  private readonly spawnProcess: NonNullable<CodexAppServerOptions['spawnProcess']>

  constructor(private readonly options: CodexAppServerOptions) {
    this.spawnProcess =
      options.spawnProcess ??
      ((binary, args, env) => {
        const [program = binary, ...programArgs] = directCommand([binary, ...args], env.PATH)
        return spawn(program, programArgs, { env, stdio: 'pipe', ...treeSpawnOptions() })
      })
  }

  private async ensureReady(): Promise<void> {
    if (this.child && this.ready) return this.ready
    await this.stopping
    if (this.child && this.ready) return this.ready
    this.resumed.clear()
    const thatChild = this.spawnProcess(
      this.options.binary,
      [
        'app-server',
        ...(this.options.lean === false ? [] : CODEX_LEAN_ARGS),
        ...(this.options.permissionArgs ?? []),
      ],
      this.options.env,
    )
    this.child = thatChild
    this.child.stderr.on('data', (chunk) => {
      for (const state of this.turns.values())
        state.diagnostics.stderrBytes += Buffer.byteLength(chunk)
    })
    this.child.stdout.on('data', (chunk) => {
      for (const state of this.turns.values())
        state.diagnostics.stdoutBytes += Buffer.byteLength(chunk)
    })
    this.reader = createInterface({ input: this.child.stdout })
    this.reader.on('line', (line) => {
      if (this.child === thatChild) this.receive(line)
    })
    this.child.on('error', (error) => {
      if (this.child !== thatChild) return
      const broken = brokenBinaryError(this.options.binary, error)
      this.failAll(
        new CodexAppServerError(
          broken === error
            ? `app-server spawn failed: ${error.message}`
            : (broken as Error).message,
          true,
        ),
      )
    })
    this.child.on('exit', (code, signal) => {
      if (this.child !== thatChild) return
      this.failAll(
        new CodexAppServerError(`app-server exited (${code ?? signal ?? 'unknown'})`, true),
      )
      this.child = null
      this.ready = null
      this.reader = null
      this.resumed.clear()
    })
    this.ready = (async () => {
      await this.request(
        'initialize',
        {
          clientInfo: { name: 'orchestos', title: 'OrchestOS', version: '1.0.0' },
          capabilities: { experimentalApi: false, requestAttestation: false },
        },
        10_000,
      )
      this.notify('initialized', {})
    })()
    try {
      await this.ready
    } catch (error) {
      if (this.child === thatChild) this.kill()
      throw error
    }
  }

  private receive(line: string): void {
    const parsed = parseJson(z.object({}).passthrough(), line)
    if (!parsed.ok) {
      this.failAll(new CodexAppServerError('invalid JSON-RPC response', true))
      return
    }
    const message = parsed.data as JsonRpcMessage
    if (message.id !== undefined && message.method) {
      if (!this.handlesTaskApprovals) return
      const { id, method, params } = message
      const thread = this.taskThreads.get(params?.threadId)
      const state = thread && this.taskApprovals.get(thread.rootId)
      const turn = thread && this.turns.get(thread.rootId)
      const isLive = () =>
        thread !== undefined &&
        this.taskThreads.get(params.threadId) === thread &&
        !!turn?.turnId &&
        !turn.finished &&
        !turn.idleExpired &&
        typeof params.turnId === 'string' &&
        params.turnId.length > 0 &&
        (thread.rootId === params.threadId
          ? turn.turnId === params.turnId
          : !thread.turnId || thread.turnId === params.turnId)
      const elicitation = method === 'mcpServer/elicitation/request'
      const supported =
        method === 'item/fileChange/requestApproval' ||
        method === 'item/commandExecution/requestApproval' ||
        (elicitation && params?._meta?.codex_approval_kind === 'mcp_tool_call')
      const child = this.child
      const reply = (decision: 'accept' | 'decline') => {
        if (!child || this.child !== child) return
        let result: unknown
        switch (method) {
          case 'mcpServer/elicitation/request':
            result = { action: decision, content: decision === 'accept' ? {} : null, _meta: null }
            break
          case 'item/permissions/requestApproval':
            result = { permissions: {}, scope: 'turn' }
            break
          case 'item/tool/requestUserInput':
            result = { answers: {} }
            break
          case 'item/tool/call':
            result = { success: false, contentItems: [] }
            break
          case 'applyPatchApproval':
          case 'execCommandApproval':
            result = { decision: 'abort' }
            break
          case 'item/fileChange/requestApproval':
          case 'item/commandExecution/requestApproval':
            result = { decision }
            break
          default:
            child.stdin.write(
              `${JSON.stringify({ id, error: { code: -32601, message: 'Method not supported' } })}\n`,
            )
            return
        }
        child.stdin.write(`${JSON.stringify({ id, result })}\n`)
      }
      if (!state || !thread || !supported || !isLive()) {
        reply('decline')
        return
      }
      if (thread.rootId !== params.threadId) thread.turnId ??= params.turnId
      const request = codexApprovalRequest(
        method,
        params,
        thread.items.get(params.itemId),
        state.cwd,
      )
      console.error(
        `[codex-approval] ${JSON.stringify({
          event: 'request',
          method: message.method,
          itemId: message.params.itemId,
          itemFound: thread.items.has(message.params.itemId),
          kind: request.kind,
          files: request.detail.files ?? [],
          withinProject: request.withinProject ?? false,
          readOnly: request.readOnly ?? false,
          paramsKeys: Object.keys(message.params),
          changesInParams: Object.hasOwn(message.params, 'changes'),
          command:
            typeof message.params.command === 'string'
              ? redactSensitive(message.params.command).slice(0, 300)
              : undefined,
          commandActions: Array.isArray(message.params.commandActions)
            ? message.params.commandActions
                .map((action: unknown) =>
                  action && typeof action === 'object' && 'type' in action
                    ? action.type
                    : undefined,
                )
                .filter((type: unknown): type is string => typeof type === 'string')
            : [],
          availableDecisions: message.params.availableDecisions,
        })}`,
      )
      const decide = async () => state.adapter.requestApproval(request)
      void (turn?.idle ? turn.idle.awaitingApproval(decide) : decide()).then(
        (decision) => {
          const automatic =
            decideApproval(state.adapter.mode, request, new Set()) === 'auto-approve'
          console.error(
            `[codex-approval] ${JSON.stringify({
              event: 'decision',
              itemId: message.params.itemId,
              decision,
              auto: automatic,
            })}`,
          )
          reply(decision === 'approve' && isLive() ? 'accept' : 'decline')
        },
        () => {
          console.error(
            `[codex-approval] ${JSON.stringify({
              event: 'decision',
              itemId: message.params.itemId,
              decision: 'reject',
              auto: false,
            })}`,
          )
          reply('decline')
        },
      )
      return
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      if (message.error)
        pending.reject(
          new CodexAppServerError(
            message.error.message ?? 'app-server request failed',
            this.isProtocolError(message.error),
          ),
        )
      else pending.resolve(message.result)
      return
    }
    if (message.method) this.notification(message.method, message.params ?? {})
  }

  private isProtocolError(error: { code?: number; message?: string }): boolean {
    if (isExpiredThreadError(error.message ?? '')) return false
    return (
      error.code === -32601 ||
      error.code === -32602 ||
      /method not found|unknown method|invalid params|unknown field/i.test(error.message ?? '')
    )
  }

  private request(
    method: string,
    params: unknown,
    timeoutMs: number | null = 15_000,
    onResolved?: (result: any) => void,
    signal?: AbortSignal,
  ): Promise<any> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (!this.child)
      return Promise.reject(new CodexAppServerError('app-server is not running', true))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        if (timer !== undefined) clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.pending.delete(id)
      }
      const fail = (error: Error) => {
        cleanup()
        reject(error)
      }
      const abort = () => fail(signal?.reason)
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              fail(new CodexAppServerError(`${method} timed out`, method === 'initialize'))
            }, timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      this.pending.set(id, {
        resolve: (value) => {
          cleanup()
          onResolved?.(value)
          resolve(value)
        },
        reject: fail,
      })
      this.child?.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`,
        (error) => {
          if (error) fail(new CodexAppServerError(error.message, true))
        },
      )
    })
  }

  async listSkills(cwd: string) {
    await this.ensureReady()
    const result = check(skillsListSchema, await this.request('skills/list', { cwds: [cwd] }))
    if (!result.ok) throw new CodexAppServerError(`Invalid skills/list response: ${result.error}`)
    return result.data.data.find((entry) => entry.cwd === cwd)?.skills ?? []
  }

  async cliCommand(sessionId: string, name: string): Promise<void> {
    if (name !== 'compact') throw new Error('Unsupported Codex command')
    const { threadId } = this.options.store.get(sessionId)
    if (!threadId) throw new Error('No Codex thread. Start a conversation first.')
    if (this.turns.has(threadId)) throw new Error('Codex thread is busy')
    await this.ensureReady()
    if (!this.resumed.has(threadId)) {
      await this.request('thread/resume', { threadId })
    }
    await this.request('thread/compact/start', { threadId })
  }

  private notify(method: string, params: unknown): void {
    this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  private logTurn(
    event: string,
    threadId: string | null,
    startedAt: number,
    error?: unknown,
    diagnostics?: TurnDiagnostics,
    details?: Record<string, unknown>,
  ): void {
    let errorDetails: { kind: string; method?: string; name?: string } | undefined
    if (error !== undefined) {
      const message = error instanceof Error ? error.message : String(error)
      const timeoutMethod = message.match(/^([\w/]+) timed out$/)?.[1]
      errorDetails = timeoutMethod
        ? { kind: 'timeout', method: timeoutMethod }
        : { kind: 'error', name: error instanceof Error ? error.name : typeof error }
    }
    console.error(
      `[codex-turn] ${JSON.stringify({
        event,
        threadId,
        ms: Date.now() - startedAt,
        ...errorDetails,
        ...(event === 'turn-error' || event === 'turn-completed' ? diagnostics : undefined),
        ...details,
      })}`,
    )
  }

  private trackTaskApprovalItems(method: string, params: any): void {
    const thread = this.taskThreads.get(params.threadId)
    if (!thread) return
    const state = this.taskApprovals.get(thread.rootId)
    const turn = this.turns.get(thread.rootId)
    if (!state || !turn?.turnId || turn.finished || turn.idleExpired) return
    const isRoot = thread.rootId === params.threadId
    if (!isRoot && method === 'turn/started' && typeof params.turn?.id === 'string') {
      thread.turnId = params.turn.id
      thread.items.clear()
    }
    if (
      (method !== 'item/started' && method !== 'item/completed') ||
      typeof params.turnId !== 'string'
    )
      return
    if (isRoot ? turn.turnId !== params.turnId : thread.turnId && thread.turnId !== params.turnId)
      return
    if (!isRoot) thread.turnId ??= params.turnId
    const item = params.item
    if (method === 'item/started' && !['userMessage', 'agentMessage'].includes(item?.type))
      turn.worked = true
    if (method === 'item/started' && item?.type === 'fileChange' && typeof item.id === 'string') {
      thread.items.set(item.id, item)
    }
    if (
      item?.type === 'subAgentActivity' &&
      item.kind === 'started' &&
      typeof item.agentThreadId === 'string' &&
      item.agentThreadId &&
      !this.taskThreads.has(item.agentThreadId) &&
      !this.turns.has(item.agentThreadId)
    ) {
      const child = { rootId: thread.rootId, items: new Map() }
      this.taskThreads.set(item.agentThreadId, child)
      state.threads.set(item.agentThreadId, child)
    }
  }

  private notification(method: string, params: any): void {
    this.trackTaskApprovalItems(method, params)
    const observed = this.turns.get(params.threadId)
    for (const state of observed ? [observed] : this.turns.values()) {
      const counts = state.diagnostics.notifications
      counts[method] = (counts[method] ?? 0) + 1
      if (!observed) {
        const dropped = state.diagnostics.dropped
        dropped['no-state'] = (dropped['no-state'] ?? 0) + 1
      }
    }
    const drop = (reason: string) => {
      if (observed) {
        const dropped = observed.diagnostics.dropped
        dropped[reason] = (dropped[reason] ?? 0) + 1
      }
    }
    const notificationTurn = params.turnId ?? params.turn?.id
    if (observed?.idleExpired || observed?.retired.has(notificationTurn)) {
      if (
        observed.idleExpired &&
        method === 'turn/completed' &&
        notificationTurn === observed.turnId
      )
        observed.finish()
      return
    }
    if (observed && notificationTurn && observed.turnId && notificationTurn !== observed.turnId) {
      drop('turnId-mismatch')
      return
    }
    // Protocol 0.164.0: only record status/auth enums, never account payloads or credentials.
    if (method === 'thread/status/changed' || method === 'account/updated') {
      const isThread = method === 'thread/status/changed'
      const status = params.status
      const details = isThread
        ? {
            status: {
              type: ['notLoaded', 'idle', 'systemError', 'active'].includes(status?.type)
                ? status.type
                : 'unknown',
              ...(Array.isArray(status?.activeFlags)
                ? {
                    activeFlags: status.activeFlags.filter((flag: unknown) =>
                      ['waitingOnApproval', 'waitingOnUserInput'].includes(String(flag)),
                    ),
                  }
                : {}),
            },
          }
        : {
            fields: Object.keys(params),
            authMode:
              params.authMode === null
                ? null
                : [
                      'apikey',
                      'chatgpt',
                      'chatgptAuthTokens',
                      'headers',
                      'agentIdentity',
                      'personalAccessToken',
                      'bedrockApiKey',
                      'bedrockAccessKeys',
                    ].includes(params.authMode)
                  ? params.authMode
                  : 'unknown',
            planType:
              params.planType === null
                ? null
                : /^(free|go|plus|pro|prolite|promax|team|self_serve_business_(prolite|usage_based)|business|ent26|enterprise(_cbp_(automation|usage_based))?|edu(_plus|_pro)?|sci(_plus)?|unknown)$/.test(
                      params.planType,
                    )
                  ? params.planType
                  : 'unknown',
          }
      const states = isThread ? (observed ? [observed] : []) : [...this.turns.values()]
      if (!states.length)
        this.logTurn(
          method,
          isThread ? params.threadId : null,
          Date.now(),
          undefined,
          undefined,
          details,
        )
      for (const state of states) {
        state.logPhase?.(method, details)
        const notice: CliNotice | undefined =
          isThread && status?.type === 'systemError'
            ? {
                kind: 'unknown',
                message: 'Codex reported a system error for this thread.',
                detail: JSON.stringify(details),
              }
            : !isThread && params.authMode === null
              ? {
                  kind: 'auth',
                  message: 'Codex reported no authentication mode for this account.',
                  detail: JSON.stringify(details),
                }
              : undefined
        if (notice) {
          state.lastNotice = notice
          state.onStep?.({ type: 'notice', label: notice.message, notice })
        }
      }
    }
    if (method === 'account/rateLimits/updated') {
      const limits = params.rateLimits
      const windows = [limits, ...Object.values(params.rateLimitsByLimitId ?? {})] as any[]
      const exhausted = windows
        .flatMap((limit) => [limit?.primary, limit?.secondary])
        .find((limit) => limit?.usedPercent >= 100)
      if (exhausted) {
        const resetDate =
          typeof exhausted.resetsAt === 'number' ? new Date(exhausted.resetsAt * 1000) : undefined
        const reset = resetDate
          ? `${resetDate.toDateString() === new Date().toDateString() ? '' : `${resetDate.toLocaleDateString('en-US')} `}${resetDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`
          : undefined
        const message = reset
          ? `Codex usage limit reached — resets at ${reset}`
          : 'Codex usage limit reached.'
        for (const state of this.turns.values()) {
          const notice: CliNotice = { kind: 'quota', message, detail: JSON.stringify(limits) }
          state.lastNotice = notice
          state.onStep?.({ type: 'notice', label: message, notice })
        }
      }
    }
    if (observed && !observed.finished) {
      if (method === 'turn/started' && typeof params.turn?.id === 'string') {
        observed.turnId ??= params.turn.id
        observed.onTurnId?.()
      }
      if (notificationTurn && notificationTurn === observed.turnId) {
        observed.idle?.touch()
        const item = params.item
        if (item?.type === 'commandExecution' && typeof item.id === 'string') {
          if (method === 'item/started') observed.idle?.commandStarted(item.id)
          if (method === 'item/completed') observed.idle?.commandEnded(item.id)
        }
      }
      if (method === 'turn/started' && !observed.responseStarted) {
        const notice: CliNotice = {
          kind: 'no-response',
          message: `Request sent to ${observed.model || 'the model'}`,
          detail: 'no response yet, no error reported by Codex',
        }
        observed.onStep?.({ type: 'notice', label: notice.message, notice })
      }
      if (method.startsWith('item/') && params.item?.type !== 'userMessage') {
        observed.responseStarted = true
      }
    }
    const matching =
      observed && !observed.finished && notificationTurn && notificationTurn === observed.turnId
        ? observed
        : undefined
    if (method === 'item/started' && params.item?.type === 'fileChange') {
      if (!matching) return
      console.error(
        `[codex-approval] ${JSON.stringify({
          event: 'item-started',
          itemId: params.item.id,
          files: (params.item.changes ?? [])
            .flatMap((change: any) => [change.path, change.kind?.move_path])
            .filter((path: unknown): path is string => typeof path === 'string'),
        })}`,
      )
    }
    if (method === 'item/agentMessage/delta' || method === 'item/reasoning/summaryTextDelta') {
      const state = matching
      if (!state) return
      if (typeof params.delta !== 'string') {
        drop('no-delta-string')
        return
      }
      if (method === 'item/agentMessage/delta') {
        if (!state.firstDelta) {
          state.firstDelta = true
          state.logPhase?.('first-delta')
        }
        const itemId = typeof params.itemId === 'string' ? params.itemId : undefined
        const newItem = !!itemId && !!state.messageItemId && itemId !== state.messageItemId
        const separator = state.text && (newItem || state.messageBoundary) ? '\n\n' : ''
        state.messageBoundary = false
        if (itemId) state.messageItemId = itemId
        state.text += separator + params.delta
        state.onDelta?.(separator + params.delta)
      } else if (params.delta.trim())
        state.onStep?.({ type: 'reasoning', label: 'reasoning', detail: params.delta })
      return
    }
    if (method === 'thread/tokenUsage/updated') {
      const state = matching
      if (state) {
        // Un evento por llamada al modelo: el costo del turno es la suma de cada `last`.
        const last = params.tokenUsage?.last
        if (last) {
          const sum = state.usage ?? {}
          for (const key of [
            'inputTokens',
            'cachedInputTokens',
            'cacheWriteInputTokens',
            'outputTokens',
          ])
            sum[key] = (sum[key] ?? 0) + (Number(last[key]) || 0)
          state.usage = sum
          state.lastUsage = last
        }
        if (params.tokenUsage && 'modelContextWindow' in params.tokenUsage)
          state.contextWindow = params.tokenUsage.modelContextWindow ?? null
      }
      return
    }
    if (method === 'item/started' && params.item?.type === 'agentMessage') {
      if (matching?.text) matching.messageBoundary = true
      return
    }
    if (method === 'item/completed') {
      const state = matching
      if (!state) return
      const item = params.item
      if (item?.type === 'agentMessage')
        state.onStep?.({ type: 'text', label: 'text', detail: item.text })
      else if (item?.type === 'commandExecution')
        state.onStep?.({
          type: 'tool_use',
          label: 'command',
          detail: item.command,
          target: item.cwd,
          ok: item.exitCode == null ? undefined : item.exitCode === 0,
          exitCode: item.exitCode ?? undefined,
          output: item.aggregatedOutput ?? undefined,
          durationMs: item.durationMs ?? undefined,
        })
      else if (item?.type === 'fileChange') {
        const paths = (item.changes ?? [])
          .map((change: any) => change.path)
          .filter(Boolean)
          .join(', ')
        state.onStep?.({
          type: 'tool_use',
          label: 'file_change',
          ...(['failed', 'declined'].includes(item.status) ? { ok: false } : {}),
          detail: paths || JSON.stringify(item.changes ?? []),
          target: paths || undefined,
        })
      } else if (item?.type === 'mcpToolCall') {
        const output = mcpResultText(item.result)
        const label =
          item.server && item.tool ? `mcp__${item.server}__${item.tool}` : (item.tool ?? 'mcp')
        const target = readonlyCommandTarget(label, item.arguments)
        state.onStep?.({
          type: 'tool_use',
          label,
          ...(target === undefined ? {} : { target }),
          ...(output === undefined ? {} : { output }),
          detail: item.arguments === undefined ? item.server : JSON.stringify(item.arguments),
          ok: item.status === 'failed' ? false : item.status === 'completed' ? true : undefined,
        })
      }
      return
    }
    if (method === 'turn/completed') {
      const state = matching
      if (state) {
        state.logPhase?.('turn-completed')
        if (params.turn?.status === 'failed')
          state.finish(
            new CliFailure(
              cliFailureNotice(
                params.turn.error?.message ?? 'Codex turn failed',
                'Codex CLI',
                state.model,
              ),
            ),
          )
        else {
          state.onStep?.({
            type: 'step_finish',
            label: 'step_finish',
            tokens: { input: state.usage?.inputTokens, output: state.usage?.outputTokens },
          })
          state.finish()
        }
      }
    } else if (method === 'error') {
      const state = notificationTurn ? matching : observed?.retired.size ? undefined : observed
      if (state && params.willRetry) {
        const message = params.error?.message ?? 'Codex is retrying the request'
        const notice: CliNotice = {
          kind: 'retrying',
          message,
          detail: JSON.stringify(params.error),
        }
        state.lastNotice = notice
        state.onStep?.({ type: 'notice', label: message, notice })
      }
      if (state && !params.willRetry)
        state.finish(
          new CliFailure(
            cliFailureNotice(
              params.error?.message ?? 'Codex turn failed',
              'Codex CLI',
              state.model,
            ),
          ),
        )
    }
  }

  private failAll(error: Error): void {
    for (const p of this.pending.values()) p.reject(error)
    for (const state of this.turns.values()) state.finish(error)
  }

  private watchNativeLog(threadId: string, state: TurnState) {
    const nativeLogStartedAt = Date.now()
    const seenAttempts = new Set<number>()
    const pollNativeLog = () => {
      if (state.responseStarted || this.turns.get(threadId) !== state || state.idleExpired) {
        clearInterval(nativeLogTimer)
        return
      }
      const home = this.options.env.CODEX_HOME ?? join(this.options.env.HOME ?? homedir(), '.codex')
      let db: Database | undefined
      try {
        db = new Database(join(home, 'logs_2.sqlite'), { readonly: true })
        const rows = db
          .query<{ feedback_log_body: string | null }, [string, number]>(
            "SELECT feedback_log_body FROM logs WHERE thread_id = ? AND ts >= ? AND level IN ('WARN', 'ERROR') ORDER BY ts, id",
          )
          // Codex may log in the second before the watch starts; other turns are dropped by turn_id below.
          .all(threadId, Math.floor(nativeLogStartedAt / 1000) - 1)
        for (const row of rows) {
          const body = row.feedback_log_body
          if (typeof body !== 'string') continue
          const loggedTurn = body.match(/\bturn_id=([^\s]+)/)?.[1]
          if (loggedTurn && state.turnId && loggedTurn !== state.turnId) continue
          const retry = body.match(
            /stream disconnected - retrying sampling request \((\d+)\/(\d+) in (\d+(?:\.\d+)?)s\)/,
          )
          const status = body.match(/last status:\s*(\d{3})(?:\s+([A-Za-z][A-Za-z -]{0,79}))?/)
          if (!retry || !status) continue
          const attempt = Number(retry[1])
          const max = Number(retry[2])
          const seconds = Math.ceil(Number(retry[3]))
          if (
            !Number.isSafeInteger(attempt) ||
            attempt < 1 ||
            !Number.isSafeInteger(max) ||
            max < attempt ||
            !Number.isSafeInteger(seconds) ||
            seenAttempts.has(attempt)
          )
            continue
          seenAttempts.add(attempt)
          const statusText = `${status[1]}${status[2] ? ` ${status[2].trim()}` : ''}`
          const kind = Number(status[1]) >= 500 ? 'overloaded' : classifyCliFailure(statusText)
          const notice: CliNotice = {
            kind: 'retrying',
            message: `Codex got ${statusText} — retry ${attempt}/${max} in ${seconds} s`,
            detail: cliFailureNotice(statusText, 'Codex', state.model, kind).message,
          }
          state.lastNotice = notice
          state.onStep?.({ type: 'notice', label: notice.message, notice })
        }
      } catch {
        state.diagnostics.nativeLogReadErrors = (state.diagnostics.nativeLogReadErrors ?? 0) + 1
      } finally {
        db?.close()
      }
    }
    const nativeLogTimer = setInterval(pollNativeLog, 2_000)
    return () => clearInterval(nativeLogTimer)
  }

  private async openThread(
    method: 'thread/start' | 'thread/resume',
    params: unknown,
    input: TurnOptions,
  ) {
    const timeout = new AbortController()
    const idle = watchAgentIdle(
      () => timeout.abort(new ThreadOpenIdleError()),
      input.onStep,
      input.idleOptions,
    )
    try {
      const signal = input.signal ? AbortSignal.any([input.signal, timeout.signal]) : timeout.signal
      return await this.request(method, params, null, undefined, signal)
    } finally {
      idle.clear()
    }
  }

  private async runTurnAttempt(
    threadId: string,
    params: Record<string, unknown>,
    state: TurnState,
    input: TurnOptions,
    hooks: { onStartReply?: () => void; onDispatched?: () => () => void } = {},
    pricingModel?: string,
  ) {
    if (this.turns.has(threadId)) throw new CodexAppServerError('Codex thread is busy')
    input.signal?.throwIfAborted()
    const terminal = Promise.withResolvers<void>()
    const idleResult = Promise.withResolvers<{ retryable?: false; sessionId?: string }>()
    const startRequest = new AbortController()
    const child = this.child
    state.finish = (error) => {
      if (state.finished) return
      state.finished = true
      state.idle?.clear()
      error ? terminal.reject(error) : terminal.resolve()
    }
    this.turns.set(threadId, state)

    const interrupt = new AbortController()
    let interruption: Promise<unknown> | undefined
    const sendInterrupt = () => {
      if (!state.turnId || interruption) return interruption
      return (interruption = this.request(
        'turn/interrupt',
        { threadId, turnId: state.turnId },
        null,
        undefined,
        interrupt.signal,
      ))
    }
    state.onTurnId = () => {
      if (input.signal?.aborted) void sendInterrupt()?.catch(() => {})
    }
    let cancelStop: (() => void) | undefined
    const abort = () => {
      state.idle?.clear()
      if (state.idleExpired) {
        interrupt.abort()
        idleResult.resolve({ retryable: false, sessionId: threadId })
        return
      }
      if (state.finished) return
      void sendInterrupt()?.catch(() => {})
      const stopTimeoutMs = this.options.stopTimeoutMs ?? 5_000
      cancelStop = schedule(
        input.idleOptions,
        () => {
          console.warn(
            `[codex-app-server] interrupted turn did not finish within ${stopTimeoutMs / 1000}s`,
            { threadId, turnId: state.turnId },
          )
          state.finish()
        },
        stopTimeoutMs,
      )
    }
    input.signal?.addEventListener('abort', abort, { once: true })
    const recover = async () => {
      if (input.signal?.aborted) return
      state.idleExpired = true
      if (!state.turnId) {
        idleResult.resolve({})
        return
      }
      state.retired.add(state.turnId)
      let acknowledged = false
      const deadline = Promise.withResolvers<void>()
      const cancel = schedule(input.idleOptions, () => deadline.reject(new AgentIdleError()), 2_000)
      try {
        await Promise.race([
          Promise.all([
            sendInterrupt()?.then(() => {
              acknowledged = true
            }),
            terminal.promise,
          ]),
          deadline.promise,
          idleResult.promise,
        ])
        idleResult.resolve({ sessionId: threadId })
      } catch (error) {
        if (!input.signal?.aborted && isExpiredThreadError(String(error))) {
          idleResult.reject(error)
          return
        }
        if (
          !input.signal?.aborted &&
          this.child === child &&
          (!acknowledged ||
            [...this.turns.values()].every((turn) => turn.finished || turn.idleExpired))
        )
          void this.kill(new AgentIdleError())
        idleResult.resolve({ retryable: false, sessionId: threadId })
      } finally {
        cancel()
      }
    }
    state.idle = watchAgentIdle(
      () => {
        void recover()
      },
      input.onStep,
      input.idleOptions,
    )
    const finish = () =>
      terminal.promise.then(
        () => (state.idleExpired ? idleResult.promise : null),
        (error) => (state.idleExpired ? idleResult.promise : Promise.reject(error)),
      )
    let cleanDispatch: (() => void) | undefined
    try {
      const completed = finish()
      const started = this.request(
        'turn/start',
        { threadId, ...params },
        null,
        (result) => {
          const id = result?.turn?.id
          if (typeof id === 'string' && !state.retired.has(id)) state.turnId ??= id
          hooks.onStartReply?.()
          state.onTurnId?.()
        },
        startRequest.signal,
      ).then(
        () => completed,
        (error) => (state.idleExpired ? idleResult.promise : Promise.reject(error)),
      )
      cleanDispatch = hooks.onDispatched?.()
      const idle = await Promise.race([started, completed, idleResult.promise])
      const usage = measuredUsage(state, input.priceUsage, pricingModel)
      if (idle) return { kind: 'idle' as const, ...idle, usage }
      return { kind: 'done' as const, value: state, sessionId: threadId, usage }
    } catch (error) {
      if (!input.signal?.aborted && !(error instanceof AgentIdleError)) {
        // The server can report a failure before the terminal notification reaches us.
        void sendInterrupt()?.catch(() => {})
      }
      if (input.signal?.aborted)
        return {
          kind: 'done' as const,
          value: state,
          sessionId: threadId,
          usage: measuredUsage(state, input.priceUsage, pricingModel),
        }
      return attemptFailure(error, threadId, measuredUsage(state, input.priceUsage, pricingModel))
    } finally {
      if (this.turns.get(threadId) === state) this.turns.delete(threadId)
      state.idle?.clear()
      startRequest.abort()
      interrupt.abort()
      input.signal?.removeEventListener('abort', abort)
      cancelStop?.()
      cleanDispatch?.()
    }
  }

  /** Counted from the first await: between opening the thread and starting the turn nothing else shows it. */
  async turn(...args: Parameters<CodexAppServer['runChatTurn']>) {
    this.openChatTurns++
    try {
      return await this.runChatTurn(...args)
    } finally {
      this.openChatTurns--
    }
  }

  async runChatTurn(
    input: TurnOptions & {
      generalChat?: boolean
      canEdit?: boolean
      cut?: boolean
      policy?: TurnPolicy
      sessionId: string
      cwd: string
      systemPrompt: string
      message: string
      imagePaths?: string[]
      transcript?: string
      model?: string
      effort?: string
      threadConfig?: ThreadConfig
      offerKey?: string
      onDelta?: TurnState['onDelta']
      resetText?: () => void
    },
  ) {
    const policy =
      input.policy ??
      resolveTurnPolicy({
        agent: 'codex',
        surface: input.cut ? 'cut' : input.generalChat ? 'general' : input.canEdit ? 'dev' : 'chat',
        devApprovalMode: input.canEdit ? 'auto-edit' : undefined,
      })
    // /cut widens the sandbox only for this turn, not for the persistent thread.
    const threadSandbox = input.cut
      ? resolveTurnPolicy({ agent: 'codex', surface: 'chat' }).codexSandbox
      : policy.codexSandbox
    const startedAt = Date.now()
    const diagnostics = turnDiagnostics()
    const retired = new Set<string>()
    const stored = this.options.store.get(input.sessionId)
    const hash = codexContextHash(input.systemPrompt)
    const offerKey = input.threadConfig ? (input.offerKey ?? 'tools') : ''
    let threadId: string | null = null
    let observedModel: string | undefined
    let useStored = true
    let expired = false
    type AttemptValue = {
      threadId: string
      text: string
      contextUsed: number | null
      contextWindow: number | null
      model?: string
      commitContext: () => void
    }
    let cancelled: (AttemptValue & Partial<RecoveryUsage>) | undefined
    try {
      const result = await recoverAgentTurn({
        initial: { prompt: input.message },
        freshPrompt: () => input.message,
        signal: input.signal,
        resetText: input.resetText,
        attempt: async ({ prompt, sessionId }) => {
          try {
            await this.ensureReady()
            input.signal?.throwIfAborted()
            const continuing = sessionId !== undefined
            const openedWith = stored.threadId ? this.toolOffered.get(stored.threadId) : undefined
            const changedTools =
              useStored &&
              openedWith !== undefined &&
              openedWith !== offerKey &&
              !!stored.threadId &&
              this.resumed.has(stored.threadId)
            threadId = sessionId ?? (useStored && !changedTools ? stored.threadId : null)
            useStored = false
            const freshThread = !threadId
            const threadConfig = {
              cwd: input.cwd,
              sandbox: threadSandbox,
              approvalPolicy: 'never',
              model: input.model,
              ...(input.threadConfig ? { config: input.threadConfig } : {}),
            }
            if (!threadId) {
              const started = await this.openThread(
                'thread/start',
                {
                  ...threadConfig,
                  developerInstructions: input.systemPrompt,
                },
                input,
              )
              threadId = started?.thread?.id
              this.logTurn('thread-start', threadId, startedAt)
              if (typeof threadId !== 'string')
                throw new CodexAppServerError('thread/start response missing thread.id', true)
              observedModel = started?.model ?? started?.thread?.model ?? undefined
              this.options.store.set(input.sessionId, threadId, hash)
              if (expired || changedTools) {
                const label = expired
                  ? 'Codex thread expired — started a new one'
                  : 'Codex thread restarted to change its tools'
                const detail = input.transcript
                  ? 'earlier turns were resent'
                  : "earlier turns are not in Codex's memory"
                input.onStep?.({ type: 'reasoning', label: `${label} (${detail})` })
              }
            } else if (!this.resumed.has(threadId)) {
              const resumed = await this.openThread(
                'thread/resume',
                {
                  ...threadConfig,
                  threadId,
                  excludeTurns: true,
                },
                input,
              )
              this.logTurn('thread-resume', threadId, startedAt)
              observedModel = resumed?.thread?.model ?? undefined
            }
            this.resumed.add(threadId)
            this.toolOffered.set(threadId, offerKey)
            const turnAt = new Date().toISOString()
            const previousContext = this.options.context?.get(input.sessionId) ?? null
            const git: GitState =
              this.options.git && !input.generalChat
                ? gitState(this.options.git, input.cwd, previousContext)
                : { head: null, commits: [], worktreeChanges: [] }
            const snapshot = {
              system: input.systemPrompt,
              head: git.head,
              worktree: git.worktree,
              at: turnAt,
            }
            const hasGitChanges = git.commits.length > 0 || git.worktreeChanges.length > 0
            const includeTranscript = freshThread
            const changed = !includeTranscript && (stored.contextHash !== hash || hasGitChanges)
            const delta = changed
              ? contextDelta(previousContext, { ...snapshot, ...git })
              : includeTranscript && previousContext && hasGitChanges
                ? gitDelta(git)
                : ''
            const contextUpdate = delta
              ? `<orchestos-context-update>\n${delta}\n</orchestos-context-update>\n\n`
              : ''
            const message = continuing
              ? prompt
              : `${contextUpdate}${includeTranscript ? (input.transcript ?? '') : ''}${prompt}`

            const state: TurnState = {
              turnId: null,
              idleExpired: false,
              finished: false,
              retired,
              text: '',
              diagnostics,
              model: input.model,
              onDelta: input.onDelta,
              onStep: input.onStep,
              logPhase: (event, details) =>
                this.logTurn(event, threadId, startedAt, undefined, diagnostics, details),
              finish: () => {},
            }
            if (!continuing) {
              if (process.env.ORCHESTOS_GATE_CAPTURE_DIR) {
                try {
                  mkdirSync(process.env.ORCHESTOS_GATE_CAPTURE_DIR, { recursive: true })
                  writeFileSync(
                    join(
                      process.env.ORCHESTOS_GATE_CAPTURE_DIR,
                      `chat-cli-input-${input.sessionId}.txt`,
                    ),
                    message,
                  )
                } catch {}
              }
            }
            const activeThread = threadId
            const attempt = await this.runTurnAttempt(
              activeThread,
              {
                input: [
                  { type: 'text', text: message },
                  ...(continuing
                    ? []
                    : (input.imagePaths ?? []).map((path) => ({ type: 'localImage', path }))),
                ],
                cwd: input.cwd,
                model: input.model,
                effort: input.effort,
                approvalPolicy: 'never',
                sandboxPolicy: codexTurnSandbox(
                  policy,
                  input.cut
                    ? [
                        input.cwd,
                        this.options.gitDir
                          ? this.options.gitDir(input.cwd)
                          : execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
                              cwd: input.cwd,
                              env: this.options.env,
                              encoding: 'utf8',
                            }).trim(),
                      ]
                    : [input.cwd],
                ),
              },
              state,
              input,
              {
                onStartReply: () => this.logTurn('turn-start', activeThread, startedAt),
                onDispatched: () => this.watchNativeLog(activeThread, state),
              },
              observedModel,
            )
            if (attempt.kind === 'expired') expired = true
            if (attempt.kind !== 'done') return attempt
            if (!input.signal?.aborted) this.options.store.set(input.sessionId, activeThread, hash)
            const value: AttemptValue = {
              threadId: activeThread,
              text: state.text,
              contextUsed: state.lastUsage ? Number(state.lastUsage.totalTokens) || null : null,
              contextWindow: state.contextWindow ?? null,
              model: observedModel,
              commitContext: () => {
                if (!input.signal?.aborted) this.options.context?.set(input.sessionId, snapshot)
              },
            }
            if (input.signal?.aborted) cancelled = { ...value, ...attempt.usage }
            return { ...attempt, value }
          } catch (error) {
            const failed = attemptFailure(error)
            if (failed.kind === 'expired') expired = true
            return failed
          }
        },
      })
      if (result.kind === 'idle')
        throw new AgentRecoveryError(
          result.usage,
          result.exhausted ? undefined : AGENT_IDLE_REASON,
          result.sessionId,
        )
      return { ...result.value, ...result.usage }
    } catch (error) {
      if (input.signal?.aborted && cancelled) {
        const partial: AttemptValue & Partial<RecoveryUsage> = cancelled
        return {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          usd: null as number | null,
          ...partial,
        }
      }
      this.logTurn('turn-error', threadId, startedAt, error, diagnostics)
      throw error
    }
  }

  /** Task thread, resumed on a retry and persisted like a native one: Codex only tells the model where it saved a generated image in a non-ephemeral thread. */
  async taskTurn(
    input: TurnOptions & {
      cwd: string
      prompt: string
      model: string
      effort?: string
      approvals: ApprovalAdapter
      threadConfig?: ThreadConfig
      /** Hilo de una corrida anterior: recibe solo la corrección. */
      resume?: { sessionId: string; prompt: string }
    },
  ) {
    const retired = new Set<string>()
    this.handlesTaskApprovals = true
    const approvalPolicy = input.approvals.mode === 'auto-edit' ? 'on-request' : 'untrusted'
    // The legacy sandbox fields would replace the task server's named permission profile.
    const threadParams = {
      cwd: input.cwd,
      approvalPolicy,
      approvalsReviewer: 'user',
      model: input.model,
      ...(input.threadConfig ? { config: input.threadConfig } : {}),
    }
    let resumed = false
    let began = false
    const onStep: TurnOptions['onStep'] = (step) => {
      if (step.type === 'tool_use' || step.type === 'text' || step.type === 'reasoning')
        began = true
      input.onStep?.(step)
    }
    const result = await recoverAgentTurn({
      initial: input.resume ? { ...input.resume } : { prompt: input.prompt },
      freshPrompt: () => input.prompt,
      signal: input.signal,
      attempt: async ({ prompt, sessionId }) => {
        try {
          await this.ensureReady()
          input.signal?.throwIfAborted()
          let threadId = sessionId
          const previousRun = !!input.resume && sessionId === input.resume.sessionId
          if (previousRun && !resumed) {
            try {
              await this.openThread(
                'thread/resume',
                { ...threadParams, threadId, excludeTurns: true },
                input,
              )
              resumed = true
            } catch (error) {
              input.signal?.throwIfAborted()
              // The correction alone means nothing in another thread: start over with the whole task.
              return {
                kind: 'expired' as const,
                error: error instanceof Error ? error : new Error(String(error)),
                usage: { ...NO_USAGE },
              }
            }
          }
          if (!threadId) {
            const started = await this.openThread(
              'thread/start',
              { ...threadParams, ephemeral: false },
              input,
            )
            threadId = started?.thread?.id
            if (typeof threadId !== 'string')
              throw new CodexAppServerError('Missing task thread.id', true)
          }
          const state: TurnState = {
            turnId: null,
            idleExpired: false,
            finished: false,
            retired,
            text: '',
            diagnostics: turnDiagnostics(),
            onStep,
            finish: () => {},
          }
          const rootThread = { rootId: threadId, items: new Map() }
          const threads = new Map([[threadId, rootThread]])
          this.taskThreads.set(threadId, rootThread)
          this.taskApprovals.set(threadId, { adapter: input.approvals, cwd: input.cwd, threads })
          try {
            const attempt = await this.runTurnAttempt(
              threadId,
              {
                input: [{ type: 'text', text: prompt }],
                cwd: input.cwd,
                model: input.model,
                effort: input.effort,
                approvalPolicy,
                approvalsReviewer: 'user',
              },
              state,
              input,
            )
            began ||= !!state.worked || !!state.text
            if (!previousRun || input.signal?.aborted) return attempt
            if (began)
              return attempt.kind === 'expired' ? { ...attempt, kind: 'failed' as const } : attempt
            // Nothing came out of the old thread, or it never took the correction.
            const unsent = attempt.kind === 'idle' && !attempt.sessionId
            if (attempt.kind !== 'failed' && !unsent) return attempt
            return {
              kind: 'expired' as const,
              error:
                attempt.kind === 'failed'
                  ? attempt.error
                  : new CodexAppServerError('Codex did not take the correction'),
              usage: attempt.usage,
            }
          } finally {
            for (const id of threads.keys()) this.taskThreads.delete(id)
            this.taskApprovals.delete(threadId)
          }
        } catch (error) {
          return attemptFailure(error)
        }
      },
    })
    if (result.kind === 'idle')
      throw new AgentRecoveryError(
        result.usage,
        result.exhausted ? undefined : AGENT_IDLE_REASON,
        result.sessionId,
      )
    if (!result.value.usage && !result.usage.usagePartial)
      throw new CodexAppServerError('Codex task returned no usage; cost unknown')
    return { threadId: result.sessionId, finalText: result.value.text, ...result.usage }
  }

  isIdle(): boolean {
    return this.openChatTurns === 0 && this.turns.size === 0 && this.pending.size === 0
  }

  /** USO.38: termina el grupo y conserva la espera pendiente entre llamadas al apagado. */
  kill(error: Error = new CodexAppServerError('app-server stopped', true)): Promise<void> {
    this.failAll(error)
    this.reader?.close()
    this.reader = null
    if (this.child) {
      const child = this.child
      const exited = new Promise<number>((resolve) => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null)
          return resolve(child.exitCode ?? 0)
        child.once('exit', (code) => resolve(code ?? 0))
        // Arranque fallido (ENOENT): Bun emite `error` sin `exit`.
        child.once('error', () => resolve(1))
      })
      // terminateTree: grupo POSIX o taskkill /T en Windows (codex.cmd → node → binario).
      this.stopping = terminateTree(
        { pid: child.pid, kill: (signal) => child.kill(signal), exited },
        2000,
      ).then(() => {})
      this.child = null
    }
    this.ready = null
    this.resumed.clear()
    return this.stopping
  }
}

function isExpiredThreadError(message: string): boolean {
  return /thread (?:not found|expired|does not exist)|no (?:such )?rollout|rollout (?:not found|does not exist)/i.test(
    message,
  )
}

const servers = new Map<string, CodexAppServer>()
export function getCodexAppServer(
  configHome: string,
  binary: string,
  env: Record<string, string>,
  store: CodexAppServerThreadStore,
  session: Pick<CodexAppServerOptions, 'context' | 'git' | 'spawnProcess'> = {},
): CodexAppServer {
  let server = servers.get(configHome)
  if (!server) {
    server = new CodexAppServer({ binary, env, store, ...session })
    servers.set(configHome, server)
  }
  return server
}
/**
 * Codex starts the user's MCP servers inside the thread's folder and Windows will not delete a folder in
 * use. Threads resume from disk on the next turn. The project's own turns were just cancelled and need a moment
 * to settle; a server still busy after that is working for another project and is left alone.
 */
export async function releaseProjectFolders(
  platform = process.platform,
  settleMs = 2_000,
): Promise<void> {
  if (platform !== 'win32') return
  const deadline = Date.now() + settleMs
  await Promise.all(
    [...servers.values()].map(async (server) => {
      while (!server.isIdle() && Date.now() < deadline) await Bun.sleep(50)
      if (server.isIdle()) await server.kill()
    }),
  )
}
export function stopCodexAppServers(): Promise<void> {
  const exited = [...servers.values()].map((server) => server.kill())
  servers.clear()
  return Promise.all(exited).then(() => {})
}
