import { check, parseJson, z } from '../../boundary/index.ts'
import { spawnCli, terminateTree } from '../process-tree.ts'
import { whichCli } from './cli-discovery.ts'
import { correctionPrompt } from './retry-prompt.ts'
import { taskCliEnv } from './task-cli-env.ts'
import { taskScopeLines } from './task-prompt.ts'
/**
 * src/run/executors/codex.ts — G.4.2b
 *
 * Tercer executor de CLI (junto a external.ts/claude y opencode.ts), mismo
 * contrato `ExecutorEngine`. Contrato real verificado en vivo (2026-07-27,
 * `codex exec --help` + probe real contra un git repo temporal):
 *   - `codex exec "<prompt>" --json --sandbox workspace-write --color never`
 *     — headless por diseño ("Run Codex non-interactively"), sin flag
 *     equivalente a `--auto`/`--allowedTools`: `--sandbox workspace-write`
 *     alcanza para que escriba archivos sin pedir confirmación interactiva.
 *   - Sin flag de system-prompt separado (igual que opencode) — contrato +
 *     contexto + skill + user content van en el único argumento `prompt`.
 *   - `--json` emite JSONL: `thread.started`, `turn.started`,
 *     `item.started`/`item.completed` (item.type: `agent_message`,
 *     `command_execution`, `file_change`, `error`), `turn.completed` con
 *     `usage: {input_tokens, cached_input_tokens, cache_write_input_tokens,
 *     output_tokens, reasoning_output_tokens}`.
 *   - **Sin costo en USD en el evento** (a diferencia de claude/opencode) —
 *     se computa con `calcCost()` sobre el catálogo real, y SOLO si el
 *     modelo corrido está en catálogo (`getCatalog()?.has(model)`).
 *   - `-m <model>`: Codex usa naming nativo de OpenAI (`gpt-5.4`), NO el id
 *     estilo OpenRouter de OrchestOS (`openai/gpt-5.4`) — mismo criterio que
 *     `orchestosModelToCliModel()`.
 *   - **BB.6 (2026-08-18)**: si el modelo configurado NO es `openai/*`, ya no
 *     se corre con el default de Codex — se lanza antes del spawn. Ver
 *     `codexCostUnmeasurableMessage()` para el porqué completo. El comentario
 *     anterior afirmaba que el default era `gpt-5.4` "confirmado en
 *     `~/.codex/config.toml`"; al verificarlo ese archivo declaraba
 *     `gpt-6-luna` — el dato se desactualizó solo, que es exactamente por qué
 *     no se puede tarifar contra un default que OrchestOS no controla.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { codexAdapter } from '../../../scripts/context-adapters.ts'
import {
  resolveTaskPolicy,
  resolveTurnPolicy,
  type TurnPolicy,
} from '../../agent-policy/turn-policy.ts'
import { systemGitProbe } from '../../chat/context-delta.ts'
import {
  getChatContextState,
  getChatSession,
  getCodexChatThread,
  setChatContextState,
  setCodexChatThread,
} from '../../db/chat-sessions.ts'
import {
  codexExecMcpArgs,
  codexMcpThreadConfig,
  type McpOffer,
  mcpOfferKey,
  taskMcpOffer,
  withVerifyWebLine,
} from '../../mcp/adapters.ts'
import { getCatalog } from '../../router/model-catalog.ts'
import { knownCostWithCache } from '../../router/pricing.ts'
import { cliChildEnv } from '../path-policy.ts'
import { type AgentIdleOptions, watchAgentIdle } from './agent-idle.ts'
import {
  AgentRecoveryError,
  pausedAfterRecovery,
  type RecoveryUsage,
  recoverAgentTurn,
  recoveryCostLabel,
} from './agent-recovery.ts'
import { CodexAppServer, getCodexAppServer } from './codex-app-server.ts'
import { startRunTimers } from './run-timers.ts'
import { startSpawnTrace } from './spawn-trace.ts'
import { codexCommandActivity, codexEventToStep, type ExecutorStepEvent } from './step-event.ts'
import { codexHomeRoots, codexTaskPermissionArgs } from './task-secret-paths.ts'
import type { ExecutorEngine, ExecutorOutcome } from './types.ts'
import { readWorktreeDiff } from './worktree-diff.ts'

/** UI.8.6 — sandbox de una tarea en Codex; `describePermissions` lo lee de acá. */
const codexTaskPolicy = resolveTaskPolicy({ engine: 'codex' })
export const CODEX_TASK_SANDBOX = codexTaskPolicy.codexSandbox

export class ExecutorCodexError extends Error {}

const CODEX_BINARY = 'codex'
// Las llamadas internas no usan plugins; desactivarlos evita ~116 MB por proyecto.
export const CODEX_LEAN_ARGS = [
  '-c',
  'features.plugins=false',
  '-c',
  'features.remote_plugin=false',
] as const

export function findCodexBinary(): string | null {
  return whichCli(CODEX_BINARY)
}

export function codexUnavailableMessage(pathHint?: string): string {
  const where = pathHint ? ` (PATH searched: ${pathHint})` : ''
  return [
    `codex binary "${CODEX_BINARY}" not found in PATH${where}.`,
    `Install Codex (https://github.com/openai/codex) or use --engine single-shot / --engine agentic / --engine external / --engine opencode instead.`,
  ].join(' ')
}

export function orchestosModelToCodexModel(model: string | undefined): string | undefined {
  if (!model) return undefined
  if (model.startsWith('openai/')) return model.slice('openai/'.length)
  // Chat CLI catalogs return native Codex ids (for example gpt-6-luna).
  // They must not be treated as an implicit request for Codex's default.
  if (!model.includes('/')) return model
  return undefined
}

/** Pricing is published under OpenRouter ids; Codex catalogs expose native ids. */
function codexPricingId(model: string): string {
  return model.includes('/') ? model : `openai/${model}`
}

/**
 * BB.6 (2026-08-18) — guard de costo medible, ANTES de gastar tokens.
 *
 * El costo de codex se computa con `calcCost(codexPricingId(ctx.model), …)` porque el binario
 * no reporta USD. Eso solo es válido si `ctx.model` es **el modelo que codex
 * realmente corrió**, y eso pasa únicamente cuando le pasamos `-m`.
 *
 * Si `ctx.model` no es un id `openai/*`, `orchestosModelToCodexModel()` devuelve
 * `undefined`, se omite `-m`, y **codex corre con su propio default** — que es
 * un valor que OrchestOS no controla ni puede leer del stream. Verificado contra
 * el binario real (2026-08-18): ningún evento de `codex exec --json`
 * (`thread.started` / `turn.started` / `item.completed` / `turn.completed`)
 * expone el modelo; `turn.completed` solo trae `usage`. Tampoco sirve leer
 * `~/.codex/config.toml`: en esta máquina declara `gpt-6-luna`, mientras el
 * comentario de este archivo afirmaba `gpt-5.4` — el dato se desactualizó solo.
 *
 * Sin esto, tarifar tokens de un modelo con el precio de otro produce un número
 * con apariencia de real: el `$0.00924` de BB.4 eran tokens del default de codex
 * cobrados a precio de `deepseek-v4-flash`. Mismo criterio que F0.8 y que
 * opencode/external: costo desconocido se declara, no se fabrica.
 */
function codexCostUnmeasurableMessage(orchestosModel: string | undefined): string {
  return [
    `codex would run with its own default model because OrchestOS model "${orchestosModel ?? '(none)'}" is not an "openai/*" id, so -m was omitted.`,
    `The real model is unknowable (codex does not report it in --json), so its cost cannot be measured and OrchestOS refuses to fabricate one.`,
    `Set an "openai/*" model that exists in the pricing catalog, or run this task with --engine external / --engine opencode instead.`,
  ].join(' ')
}

export function buildCodexPrompt(ctx: Parameters<ExecutorEngine['run']>[0]): string {
  return [
    ctx.effectiveContext,
    ctx.skillInstructions,
    ctx.instinctBlock,
    ctx.progressBlock,
    ...taskScopeLines(
      ctx.task.output,
      resolveTaskPolicy({ engine: 'codex' }),
      ctx.verificationCommands,
    ),
    ctx.prompt.userContent,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function buildCodexArgs(
  _prompt: string,
  model?: string,
  cliEffort?: string,
  mcpOffer?: McpOffer,
): string[] {
  const args = [
    'exec',
    '-',
    '--json',
    '--color',
    'never',
    '-c',
    'model_reasoning_summary=auto',
    ...codexTaskPermissionArgs(codexTaskPolicy.commandNetwork),
  ]
  if (model) args.push('-m', model)
  if (cliEffort) args.push('-c', `model_reasoning_effort=${cliEffort}`)
  if (mcpOffer?.tools.length) args.push(...codexExecMcpArgs(mcpOffer))
  return args
}

export function buildCodexResumeArgs(
  sessionId: string,
  model?: string,
  cliEffort?: string,
  mcpOffer?: McpOffer,
): string[] {
  const args = [
    'exec',
    'resume',
    sessionId,
    '-',
    '--json',
    '-c',
    'model_reasoning_summary=auto',
    ...codexTaskPermissionArgs(codexTaskPolicy.commandNetwork),
  ]
  if (model) args.push('-m', model)
  if (cliEffort) args.push('-c', `model_reasoning_effort=${cliEffort}`)
  if (mcpOffer?.tools.length) args.push(...codexExecMcpArgs(mcpOffer))
  return args
}

export function buildCodexArgsDisplay(
  model?: string,
  cliEffort?: string,
  mcpOffer?: McpOffer,
): string[] {
  const args = buildCodexArgs('', model, cliEffort, mcpOffer)
  args[1] = '<contract>'
  return args
}

// -- subprocess ---------------------------------------------------------------

async function runCodex(
  cwd: string,
  args: string[],
  timeoutMs: number | undefined,
  onStep?: (event: ExecutorStepEvent) => void,
  env: Record<string, string> = cliChildEnv('codex'),
  signal?: AbortSignal,
  input?: string,
  idleOptions?: AgentIdleOptions,
) {
  signal?.throwIfAborted()
  const binary = findCodexBinary()
  if (!binary) throw new ExecutorCodexError(codexUnavailableMessage(env.PATH))
  const proc = spawnCli([binary, ...args], {
    cwd,
    env,
    stdin: input === undefined ? 'ignore' : new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const trace = startSpawnTrace('codex', proc.pid, args, cwd, env)
  let stderrText = ''
  const stderrDone = new Response(proc.stderr)
    .text()
    .then((t) => {
      stderrText = t
    })
    .catch(() => {})

  let timedOut = false
  let termination: Promise<number> | undefined
  const terminate = () => (termination ??= terminateTree(proc))
  const expire = () => {
    timedOut = true
    void terminate()
  }
  const roleTimers = timeoutMs === undefined ? undefined : startRunTimers(timeoutMs, expire)
  const idle = roleTimers ? undefined : watchAgentIdle(expire, onStep, idleOptions)
  const abort = () => void terminate()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()

  const reader = proc.stdout.getReader()
  const decoder = new TextDecoder()
  let stdout = ''
  let lineBuffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      roleTimers?.touch()
      idle?.touch()
      trace.firstByte()
      const chunk = decoder.decode(value, { stream: true })
      stdout += chunk
      lineBuffer += chunk
      let nl: number
      while ((nl = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, nl).trim()
        lineBuffer = lineBuffer.slice(nl + 1)
        if (!line || (!onStep && !idle)) continue
        try {
          const evt = JSON.parse(line)
          if (idle) codexCommandActivity(evt, idle)
          if (onStep) for (const step of codexEventToStep(evt)) onStep(step)
        } catch {
          // línea parcial/corrupta, log no-JSON o fallo al mostrar un paso: no aborta la corrida
        }
      }
    }
    stdout += decoder.decode()
    const exitCode = await proc.exited
    roleTimers?.clear()
    idle?.clear()
    await stderrDone
    await termination
    trace.end(exitCode, stderrText, timedOut)
    signal?.throwIfAborted()
  } catch (error) {
    roleTimers?.clear()
    idle?.clear()
    await terminate()
    throw error
  } finally {
    roleTimers?.clear()
    idle?.clear()
    signal?.removeEventListener('abort', abort)
    reader.releaseLock()
  }

  return { stdout, stderrText, timedOut, idleExpired: timedOut && idle !== undefined }
}

// -- JSONL parsing --------------------------------------------------------------

interface CodexTurnCompleted {
  type: 'turn.completed'
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cached_input_tokens?: number
    cache_write_input_tokens?: number
  }
}

function finiteTokenCount(value: unknown): number {
  const parsed = check(z.number(), value)
  return parsed.ok ? parsed.data : 0
}

interface CodexStreamResult {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  threadId?: string
  finalText?: string
}

function codexStreamSummary(stdout: string) {
  let last: CodexTurnCompleted | undefined
  let threadId: string | undefined
  let finalText: string | undefined
  let began = false
  let errorMessage: string | undefined
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const evt = JSON.parse(trimmed)
      if (evt?.type === 'thread.started' && typeof evt.thread_id === 'string')
        threadId = evt.thread_id
      if (evt?.type === 'turn.started') began = true
      if (evt?.type === 'turn.completed') last = evt
      if (evt?.type === 'error' && typeof evt.message === 'string') errorMessage = evt.message
      if (evt?.type === 'turn.failed' && typeof evt.error?.message === 'string')
        errorMessage = evt.error.message
      if (
        evt?.type === 'item.completed' &&
        evt.item?.type === 'agent_message' &&
        typeof evt.item.text === 'string' &&
        evt.item.text.trim()
      )
        finalText = evt.item.text
    } catch {}
  }
  return {
    completed: !!last,
    hasUsage: [
      last?.usage?.input_tokens,
      last?.usage?.output_tokens,
      last?.usage?.cached_input_tokens,
      last?.usage?.cache_write_input_tokens,
    ].some(Number.isFinite),
    began,
    errorMessage,
    parsed: {
      inputTokens: Math.max(
        0,
        finiteTokenCount(last?.usage?.input_tokens) -
          finiteTokenCount(last?.usage?.cached_input_tokens),
      ),
      outputTokens: finiteTokenCount(last?.usage?.output_tokens),
      cacheReadTokens: finiteTokenCount(last?.usage?.cached_input_tokens),
      cacheWriteTokens: finiteTokenCount(last?.usage?.cache_write_input_tokens),
      threadId,
      finalText,
    },
  }
}

function codexExecSessionExpired(message = ''): boolean {
  return /thread (?:not found|expired|does not exist)|no (?:such )?rollout|rollout (?:not found|does not exist)|no session found/i.test(
    message,
  )
}

function codexMissingTerminal(): ExecutorCodexError {
  return new ExecutorCodexError(
    'codex produced no turn.completed event — cost unknown, not reported as $0',
  )
}

export function parseCodexStream(stdout: string): CodexStreamResult {
  const { completed, parsed } = codexStreamSummary(stdout)
  if (!completed) throw codexMissingTerminal()
  return parsed
}

const tokenCount = z.number().catch(0)
const rolloutUsageSchema = z.object({
  payload: z.object({
    info: z.object({
      total_token_usage: z.object({
        input_tokens: tokenCount,
        cached_input_tokens: tokenCount,
        cache_write_input_tokens: tokenCount,
        output_tokens: tokenCount,
      }),
    }),
  }),
})
type CodexTokens = Omit<RecoveryUsage, 'usd' | 'usagePartial'>

/** Lo que una sesión lleva gastado, según el último total de su rollout. */
export function codexSessionUsage(codexHome: string, threadId: string): CodexTokens | null {
  try {
    const path = findCodexRollout(join(codexHome, 'sessions'), threadId)
    if (!path) return null
    for (const line of readFileSync(path, 'utf8').split('\n').reverse()) {
      if (!line.includes('"total_token_usage"')) continue
      const parsed = parseJson(rolloutUsageSchema, line)
      if (!parsed.ok) continue
      const total = parsed.data.payload.info.total_token_usage
      return {
        inputTokens: Math.max(0, total.input_tokens - total.cached_input_tokens),
        cacheReadTokens: total.cached_input_tokens,
        cacheWriteTokens: total.cache_write_input_tokens,
        outputTokens: total.output_tokens,
      }
    }
  } catch {}
  return null
}

/** `codex exec resume` informa el acumulado de la sesión: sin restar, el reintento cobra otra vez lo anterior. */
export function sinceSessionStart(tokens: CodexTokens, before: CodexTokens | null): CodexTokens {
  const added = (key: keyof CodexTokens) => Math.max(0, tokens[key] - (before?.[key] ?? 0))
  return {
    inputTokens: added('inputTokens'),
    cacheReadTokens: added('cacheReadTokens'),
    cacheWriteTokens: added('cacheWriteTokens'),
    outputTokens: added('outputTokens'),
  }
}

function codexExecUsage(
  summary: ReturnType<typeof codexStreamSummary>,
  pricingId?: string,
  before: CodexTokens | null = null,
): RecoveryUsage | undefined {
  if (!summary.hasUsage) return undefined
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = sinceSessionStart(
    summary.parsed,
    before,
  )
  const usd = pricingId
    ? knownCostWithCache(pricingId, {
        input: inputTokens,
        output: outputTokens,
        cacheRead: cacheReadTokens,
        cacheWrite: cacheWriteTokens,
      })
    : null
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, usd }
}

/** Uso de cada intento: resta lo que esa misma sesión ya había informado o gastado antes de la corrida. */
function codexExecMeter(
  pricingId?: string,
  start?: { sessionId: string; spent: CodexTokens | null },
) {
  let session = start?.sessionId
  let spent = start?.spent ?? null
  return (summary: ReturnType<typeof codexStreamSummary>, sessionId?: string) => {
    const usage = codexExecUsage(
      summary,
      pricingId,
      sessionId !== undefined && sessionId === session ? spent : null,
    )
    if (usage) {
      session = summary.parsed.threadId ?? sessionId
      spent = summary.parsed
    }
    return usage
  }
}

// -- chat (CC.1-D1, 2026-08-19) -----------------------------------------------
//
// CC.1 (2026-08-16) bloqueaba `agent: codex` en el chat entero con un 422
// ("no verified read-only transport") — decisión de implementación, no un
// límite pedido por User: en ese momento nadie había verificado si el
// binario tenía un flag real de solo-lectura equivalente a
// `--allowedTools Read,Glob,Grep` de Claude. Sí lo tiene: `codex exec --help`
// confirma `--sandbox <read-only|workspace-write|danger-full-access>`. Mismo
// criterio que `runClaudeChat` en external.ts: `--sandbox read-only` es la
// frontera real (el binario no puede escribir aunque corra contra el
// proyecto real), no un texto en el prompt pidiéndoselo por favor.
interface CodexChatResult {
  usagePartial?: boolean
  threadId?: string
  commitContext?: () => void
  text: string
  /** Last agent message; `text` also carries the progress messages before it. */
  finalText?: string
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  usd: number | null
  model: string
  /** CX.6 — contexto real del último `token_count` del rollout; null si no apareció. */
  contextUsed: number | null
  contextWindow: number | null
}

/** CX.6 — rollout `sessions/YYYY/MM/DD/rollout-*-<threadId>.jsonl` bajo el CODEX_HOME del spawn. */
function findCodexRollout(dir: string, threadId: string): string | null {
  let entries: import('node:fs').Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = findCodexRollout(full, threadId)
      if (found) return found
    } else if (entry.name.startsWith('rollout-') && entry.name.endsWith(`-${threadId}.jsonl`)) {
      return full
    }
  }
  return null
}

export async function readCodexRolloutContext(
  codexHome: string,
  threadId: string | undefined,
): Promise<{ contextUsed: number | null; contextWindow: number | null }> {
  const none = { contextUsed: null, contextWindow: null }
  if (!threadId) return none
  const sessions = join(codexHome, 'sessions')
  if (!existsSync(sessions)) return none
  try {
    const path = findCodexRollout(sessions, threadId)
    const reading = path ? await codexAdapter.read(path) : null
    return reading ? { contextUsed: reading.used, contextWindow: reading.window } : none
  } catch {
    return none
  }
}

const codexWritableRootsArgs = [
  '-c',
  `sandbox_workspace_write.writable_roots=${JSON.stringify(codexHomeRoots())}`,
]

export function buildCodexChatArgs(
  _prompt: string,
  model?: string,
  cliEffort?: string,
  imagePaths: string[] = [],
  mcpOffer?: McpOffer,
  cut = false,
  canEdit = false,
  policy = resolveTurnPolicy({
    agent: 'codex',
    surface: cut ? 'cut' : canEdit ? 'dev' : 'chat',
    devApprovalMode: canEdit ? 'auto-edit' : undefined,
  }),
): string[] {
  const args = [
    'exec',
    '-',
    '--json',
    '--sandbox',
    policy.codexSandbox,
    '--color',
    'never',
    '--skip-git-repo-check',
    '-c',
    'model_reasoning_summary=auto',
    ...CODEX_LEAN_ARGS,
  ]
  if (policy.editFiles)
    args.push(
      ...codexWritableRootsArgs,
      '-c',
      `sandbox_workspace_write.network_access=${policy.commandNetwork}`,
    )
  args.push('-c', `web_search="${policy.webTools ? 'live' : 'disabled'}"`)
  if (model) args.push('-m', model)
  if (cliEffort) args.push('-c', `model_reasoning_effort=${cliEffort}`)
  // UI.24.6a — `codex exec -i, --image <FILE>...`; va tras el prompt, un flag por imagen.
  for (const path of imagePaths) args.push('--image', path)
  // AT.20 — respaldo sin app-server: el servidor MCP va por `-c` y se aprueba su herramienta sin preguntar.
  if (mcpOffer?.tools.length) args.push(...codexExecMcpArgs(mcpOffer))
  return args
}

export const CODEX_CHAT_EFFORT_LEVELS = Object.freeze([
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const)

function codexChatAppServer(binary: string) {
  return getCodexAppServer(
    join(homedir(), '.codex'),
    binary,
    cliChildEnv('codex'),
    { get: getCodexChatThread, set: setCodexChatThread },
    { context: { get: getChatContextState, set: setChatContextState }, git: systemGitProbe },
  )
}

export async function listCodexChatSkills(cwd: string) {
  const binary = findCodexBinary()
  if (!binary) throw new ExecutorCodexError(codexUnavailableMessage(process.env.PATH))
  return codexChatAppServer(binary).listSkills(cwd)
}

interface CodexChatRecoveryOptions {
  idleOptions?: AgentIdleOptions
  resetText?: () => void
}

async function runCodexChatExec(
  cwd: string,
  systemPrompt: string,
  userMessage: string,
  timeoutMs: number | undefined,
  model?: string,
  cliEffort?: string,
  onChatStep?: (event: ExecutorStepEvent) => void,
  imagePaths: string[] = [],
  mcpOffer?: McpOffer,
  signal?: AbortSignal,
  cut = false,
  canEdit = false,
  policy?: TurnPolicy,
  recovery?: CodexChatRecoveryOptions,
): Promise<CodexChatResult> {
  if (!findCodexBinary()) {
    throw new ExecutorCodexError(codexUnavailableMessage(process.env.PATH))
  }

  const codexModel = orchestosModelToCodexModel(model)
  const prompt = [systemPrompt, userMessage].filter(Boolean).join('\n\n')

  const args = buildCodexChatArgs(
    prompt,
    codexModel,
    cliEffort,
    imagePaths,
    mcpOffer,
    cut,
    canEdit,
    policy,
  )
  const env = cliChildEnv('codex')
  const catalogId = model ? codexPricingId(model) : undefined
  const pricingId = catalogId && getCatalog()?.has(catalogId) ? catalogId : undefined
  const measure = codexExecMeter(pricingId)
  const result = await recoverAgentTurn({
    initial: { prompt },
    freshPrompt: () => prompt,
    signal,
    resetText: recovery?.resetText,
    async attempt({ prompt: input, sessionId }) {
      let text = ''
      let ran: Awaited<ReturnType<typeof runCodex>>
      try {
        ran = await runCodex(
          cwd,
          sessionId ? resumeCodexChatArgs(args, sessionId) : args,
          timeoutMs,
          (step) => {
            if (step.type === 'text' && step.detail)
              text += text ? `\n\n${step.detail}` : step.detail
            onChatStep?.(step)
          },
          env,
          signal,
          input,
          recovery?.idleOptions,
        )
      } catch (e) {
        signal?.throwIfAborted()
        throw new ExecutorCodexError(
          `failed to spawn codex: ${e instanceof Error ? e.message : String(e)}`,
        )
      }
      const summary = codexStreamSummary(ran.stdout)
      const usage = measure(summary, sessionId)
      if (ran.idleExpired) return { kind: 'idle', sessionId: summary.parsed.threadId, usage }
      if (!summary.completed) {
        const error = ran.timedOut
          ? new ExecutorCodexError(
              `codex timed out after ${timeoutMs}ms with no parseable output — cost unknown, not reported as $0`,
            )
          : codexMissingTerminal()
        if (
          sessionId &&
          (codexExecSessionExpired(summary.errorMessage) || codexExecSessionExpired(ran.stderrText))
        )
          return { kind: 'expired', error }
        throw error
      }
      if (model && !codexModel) throw new ExecutorCodexError(codexCostUnmeasurableMessage(model))
      return {
        kind: 'done',
        sessionId: summary.parsed.threadId,
        usage,
        value: { text, finalText: summary.parsed.finalText },
      }
    },
  })
  if (result.kind === 'idle') throw new AgentRecoveryError(result.usage)
  return {
    threadId: result.sessionId,
    ...result.value,
    ...result.usage,
    model: model ?? 'codex (cli default model)',
    ...(await readCodexRolloutContext(join(homedir(), '.codex'), result.sessionId)),
  }
}

function resumeCodexChatArgs(args: string[], sessionId: string): string[] {
  const sandbox = args.indexOf('--sandbox')
  const color = args.indexOf('--color')
  // Resume takes the sandbox policy through the config override. JSON needs no color flag.
  return [
    'exec',
    'resume',
    sessionId,
    ...args.slice(1, sandbox),
    '-c',
    `sandbox_mode="${args[sandbox + 1]}"`,
    ...args.slice(sandbox + 2, color),
    ...args.slice(color + 2),
  ]
}

export async function runCodexChat(
  cwd: string,
  systemPrompt: string,
  userMessage: string,
  timeoutMs: number | undefined,
  model?: string,
  cliEffort?: string,
  onChatStep?: (event: ExecutorStepEvent) => void,
  sessionId?: string,
  onTextDelta?: (text: string) => void,
  transcript?: string,
  _projectRoot?: string,
  imagePaths: string[] = [],
  mcpOffer?: McpOffer,
  signal?: AbortSignal,
  cut = false,
  canEdit = false,
  policy?: TurnPolicy,
  recovery?: CodexChatRecoveryOptions,
): Promise<CodexChatResult> {
  signal?.throwIfAborted()
  if (!sessionId)
    return runCodexChatExec(
      cwd,
      systemPrompt,
      userMessage,
      timeoutMs,
      model,
      cliEffort,
      onChatStep,
      imagePaths,
      mcpOffer,
      signal,
      cut,
      canEdit,
      policy,
      recovery,
    )
  const binary = findCodexBinary()
  if (!binary) throw new ExecutorCodexError(codexUnavailableMessage(process.env.PATH))
  if (model && !orchestosModelToCodexModel(model))
    throw new ExecutorCodexError(codexCostUnmeasurableMessage(model))

  const chatSession = getChatSession(sessionId)
  const isGeneralSession = chatSession?.project_id === null
  const turnPolicy =
    policy ??
    resolveTurnPolicy({
      agent: 'codex',
      surface: cut ? 'cut' : isGeneralSession ? 'general' : canEdit ? 'dev' : 'chat',
      devApprovalMode: canEdit ? 'auto-edit' : undefined,
    })
  const server = codexChatAppServer(binary)
  const notifyStep = (step: ExecutorStepEvent) => onChatStep?.(step)
  try {
    const result = await server.turn({
      generalChat: isGeneralSession,
      policy: turnPolicy,
      cut,
      sessionId,
      cwd,
      systemPrompt,
      message: userMessage,
      imagePaths,
      transcript,
      model: orchestosModelToCodexModel(model),
      effort: cliEffort,
      threadConfig: {
        ...(mcpOffer?.tools.length ? codexMcpThreadConfig(mcpOffer) : {}),
        web_search: turnPolicy.webTools ? 'live' : 'disabled',
      },
      // Web availability is part of the thread configuration it was started with.
      offerKey: JSON.stringify([
        isGeneralSession ? cwd : null,
        turnPolicy.webTools,
        mcpOfferKey(mcpOffer),
      ]),
      signal,
      idleOptions: recovery?.idleOptions,
      resetText: recovery?.resetText,
      onDelta: onTextDelta,
      onStep: notifyStep,
      priceUsage: (usage, observedModel) => {
        const pricingModel = observedModel ?? model
        const pricingId = pricingModel ? codexPricingId(pricingModel) : undefined
        return pricingId && getCatalog()?.has(pricingId)
          ? priceCodexAppServerUsage(pricingId, usage)
          : null
      },
    })
    return {
      threadId: result.threadId,
      text: result.text,
      inputTokens: result.inputTokens,
      cacheReadTokens: result.cacheReadTokens,
      cacheWriteTokens: result.cacheWriteTokens,
      outputTokens: result.outputTokens,
      usd: result.usd,
      usagePartial: result.usagePartial,
      model: result.model ?? model ?? 'codex (cli default model)',
      contextUsed: result.contextUsed,
      contextWindow: result.contextWindow,
      commitContext: result.commitContext,
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if (
      error instanceof Error &&
      'protocol' in error &&
      (error as Error & { protocol: boolean }).protocol
    ) {
      const reason = error.message
      notifyStep({
        type: 'reasoning',
        label: `Codex app-server unavailable — using codex exec (${reason})`,
        detail: `Codex app-server unavailable — using codex exec (${reason})`,
      })
      return runCodexChatExec(
        cwd,
        systemPrompt,
        userMessage,
        timeoutMs,
        model,
        cliEffort,
        onChatStep,
        imagePaths,
        mcpOffer,
        signal,
        cut,
        turnPolicy.editFiles,
        turnPolicy,
        recovery,
      )
    }
    throw error
  }
}

function priceCodexAppServerUsage(pricingId: string, usage: Omit<RecoveryUsage, 'usd'>) {
  return knownCostWithCache(pricingId, {
    input: usage.inputTokens,
    output: usage.outputTokens,
    cacheRead: usage.cacheReadTokens,
    cacheWrite: usage.cacheWriteTokens,
  })
}

export async function runCodexChatCommand(sessionId: string, name: string): Promise<void> {
  const session = getChatSession(sessionId)
  if (!session) throw new ExecutorCodexError('Chat session not found')
  const binary = findCodexBinary()
  if (!binary) throw new ExecutorCodexError(codexUnavailableMessage(process.env.PATH))
  const server = codexChatAppServer(binary)
  await server.cliCommand(sessionId, name)
}

// -- engine ---------------------------------------------------------------------

export const codexEngine: ExecutorEngine = {
  async run(ctx, opts) {
    if (!findCodexBinary()) {
      throw new ExecutorCodexError(codexUnavailableMessage(process.env.PATH))
    }

    if (!ctx.worktree) {
      throw new ExecutorCodexError(
        'codex engine requires worktree sandbox mode — refusing to run an uncontrolled external process against the real project directory',
      )
    }

    const mcpOffer = taskMcpOffer(ctx.task, ctx.effectiveRoot)
    const prompt = withVerifyWebLine(buildCodexPrompt(ctx), mcpOffer)
    const codexModel = orchestosModelToCodexModel(ctx.model)

    // BB.6: el modelo explícito evita que Codex ejecute un modelo distinto.
    if (!codexModel) {
      throw new ExecutorCodexError(codexCostUnmeasurableMessage(ctx.model))
    }

    const catalogId = codexPricingId(ctx.model ?? codexModel)
    const pricingId = getCatalog()?.has(catalogId) ? catalogId : undefined
    const costWarning = pricingId
      ? undefined
      : `cost unknown: model ${ctx.model ?? codexModel} not in pricing catalog`
    const withCostWarning = (outcome: ExecutorOutcome): ExecutorOutcome => {
      if (costWarning) {
        outcome.usdUnknown = true
        outcome.log.push(costWarning)
      }
      return outcome
    }

    const env = taskCliEnv('codex', ctx.effectiveRoot)
    let parsed: ReturnType<typeof parseCodexStream>
    let resumedSessionId: string | undefined
    let execUsage: RecoveryUsage | undefined
    let appServerUsage: RecoveryUsage | undefined
    const approvalMode = ctx.task.approvalMode ?? 'full'
    const previousSession = ctx.task.resume?.session_id
    const correction = () => withVerifyWebLine(correctionPrompt(ctx.task), mcpOffer)
    if (approvalMode !== 'full') {
      if (!opts.approvals) throw new ExecutorCodexError('Task approval adapter is required')
      const server = new CodexAppServer({
        binary: CODEX_BINARY,
        env,
        lean: false,
        permissionArgs: codexTaskPermissionArgs(codexTaskPolicy.commandNetwork),
        store: { get: () => ({ threadId: null, contextHash: null }), set: () => {} },
      })
      try {
        const result = await server.taskTurn({
          cwd: ctx.effectiveRoot,
          prompt,
          resume: previousSession
            ? { sessionId: previousSession, prompt: correction() }
            : undefined,
          model: codexModel,
          effort: ctx.cliEffort,
          approvals: opts.approvals,
          signal: opts.signal,
          idleOptions: opts.idleOptions,
          priceUsage: (usage) => (pricingId ? priceCodexAppServerUsage(pricingId, usage) : null),
          onStep: opts.onStep,
          threadConfig: mcpOffer ? codexMcpThreadConfig(mcpOffer) : undefined,
        })
        parsed = result
        appServerUsage = result
      } catch (error) {
        if (error instanceof AgentRecoveryError)
          return withCostWarning(
            pausedAfterRecovery(ctx.model, error.sessionId, error.usage, error.message),
          )
        throw error
      } finally {
        server.kill()
      }
    } else {
      const measure = codexExecMeter(
        pricingId,
        previousSession
          ? {
              sessionId: previousSession,
              spent: codexSessionUsage(
                env.CODEX_HOME ?? join(homedir(), '.codex'),
                previousSession,
              ),
            }
          : undefined,
      )
      const result = await recoverAgentTurn({
        initial: {
          sessionId: previousSession,
          prompt: previousSession ? correction() : prompt,
        },
        freshPrompt: () => prompt,
        signal: opts.signal,
        async attempt({ prompt: input, sessionId }) {
          let began = false
          let ran: Awaited<ReturnType<typeof runCodex>>
          try {
            ran = await runCodex(
              ctx.effectiveRoot,
              sessionId
                ? buildCodexResumeArgs(sessionId, codexModel, ctx.cliEffort, mcpOffer)
                : buildCodexArgs(input, codexModel, ctx.cliEffort, mcpOffer),
              undefined,
              (step) => {
                if (step.type === 'tool_use' || step.type === 'text' || step.type === 'reasoning')
                  began = true
                opts.onStep?.(step)
              },
              env,
              opts.signal,
              input,
              opts.idleOptions,
            )
          } catch (e) {
            opts.signal?.throwIfAborted()
            const error = new ExecutorCodexError(e instanceof Error ? e.message : String(e))
            if (sessionId && !began) return { kind: 'expired', error }
            throw error
          }
          const summary = codexStreamSummary(ran.stdout)
          const usage = measure(summary, sessionId)
          if (ran.idleExpired) return { kind: 'idle', sessionId: summary.parsed.threadId, usage }
          if (!summary.completed) {
            const error = summary.errorMessage
              ? new ExecutorCodexError(summary.errorMessage)
              : codexMissingTerminal()
            if (
              sessionId &&
              ((!began && !summary.began) ||
                codexExecSessionExpired(summary.errorMessage) ||
                codexExecSessionExpired(ran.stderrText))
            )
              return { kind: 'expired', error }
            throw error
          }
          return {
            kind: 'done',
            sessionId: summary.parsed.threadId,
            usage,
            value: { ...summary.parsed, resumedSessionId: sessionId },
          }
        },
      })
      if (result.kind === 'idle')
        return withCostWarning(pausedAfterRecovery(ctx.model, result.sessionId, result.usage))
      resumedSessionId = result.value.resumedSessionId
      parsed = { ...result.value, ...result.usage, threadId: result.sessionId }
      execUsage = result.usage
    }

    // F0.8 — costo desconocido explícito, nunca $0 silencioso: codex no
    // expone total_cost_usd (a diferencia de claude/opencode), así que solo
    // se computa si el modelo corrido está en el catálogo real.
    const usd =
      !pricingId || appServerUsage
        ? (appServerUsage?.usd ?? 0)
        : (execUsage?.usd ??
          knownCostWithCache(pricingId, {
            input: parsed.inputTokens,
            output: parsed.outputTokens,
            cacheRead: parsed.cacheReadTokens,
            cacheWrite: parsed.cacheWriteTokens,
          }) ??
          0)

    const files = readWorktreeDiff(ctx.effectiveRoot, ctx.task.output)

    const outcome: ExecutorOutcome = {
      cliSessionId: parsed.threadId,
      files,
      inputTokens: parsed.inputTokens,
      cacheReadTokens: parsed.cacheReadTokens,
      cacheWriteTokens: parsed.cacheWriteTokens,
      outputTokens: parsed.outputTokens,
      finalText: parsed.finalText,
      usd,
      iterations: 1, // codex exec no expone conteo de turnos internos en --json
      costByIteration: [
        {
          label: recoveryCostLabel('codex (exec)', (appServerUsage ?? execUsage)?.usagePartial),
          model: ctx.model,
          inputTokens: parsed.inputTokens,
          outputTokens: parsed.outputTokens,
          costUsd: usd,
          source:
            costWarning || (appServerUsage ?? execUsage)?.usd === null ? 'unknown' : undefined,
          binary: CODEX_BINARY,
          args:
            approvalMode === 'full'
              ? resumedSessionId
                ? buildCodexResumeArgs(resumedSessionId, codexModel, ctx.cliEffort, mcpOffer)
                : buildCodexArgsDisplay(codexModel, ctx.cliEffort, mcpOffer)
              : ['app-server'],
        },
      ],
      log: [`codex: ${files.length} file(s) changed in worktree`],
    }

    return withCostWarning(outcome)
  },
}
