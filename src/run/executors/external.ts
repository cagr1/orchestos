import { homedir } from 'node:os'
import { safeTimeoutMs } from '../../boundary/config-limits.ts'
import { check, parseJson, z } from '../../boundary/index.ts'
import { spawnCli, terminateTree } from '../process-tree.ts'
import { whichCli } from './cli-discovery.ts'
import { CliFailure, claudeFailureKind, cliFailureNotice } from './cli-failure.ts'
import { correctionPrompt } from './retry-prompt.ts'
import { taskCliEnv } from './task-cli-env.ts'
/**
 * src/run/executors/external.ts — B.1
 *
 * Tercera implementación de ExecutorEngine: delega la tarea completa a
 * Claude Code headless (`claude -p`) corriendo dentro del worktree del
 * sandbox. Diseño completo y las 4 decisiones: docs/done/design/external-executor-design.md.
 *
 * A diferencia de single-shot/agentic (que devuelven un buffer en memoria y
 * dejan que enforceContract() haga el ÚNICO write real a disco), el proceso
 * externo escribe directo al filesystem del worktree mientras corre. Este
 * engine no reimplementa el filtrado del contrato — lee TODO lo que cambió
 * (autorizado o no) vía `git status --porcelain` y se lo entrega tal cual al
 * harness como `files: FileChange[]`. enforceContract() sigue siendo la
 * única frontera real (§2/§5 del diseño): si algo cae fuera de `output[]`,
 * lanza CONTRACT VIOLATION igual que hoy, y el `finally` de runTask() ya
 * descarta cualquier worktree vivo — verificado en el diseño, no hace falta
 * lógica de revert nueva acá.
 */

import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { recordClaudeRateLimitEvent } from '../../../scripts/session-status.ts'
import {
  type DevApprovalMode,
  resolveTaskPolicy,
  resolveTurnPolicy,
  type TurnPolicy,
} from '../../agent-policy/turn-policy.ts'
import {
  claudeMcpArgs,
  type McpOffer,
  taskMcpOffer,
  withVerifyWebLine,
} from '../../mcp/adapters.ts'
import { type ApprovalAdapter, pendingApprovals } from '../approvals.ts'
import { cliChildEnv } from '../path-policy.ts'
import { ClaudeReadAudit, type ReadAudit, successfulReadPaths } from '../read-audit.ts'
import { type AgentIdleOptions, watchAgentIdle } from './agent-idle.ts'
import {
  AgentRecoveryError,
  pausedAfterRecovery,
  type RecoveryUsage,
  recoverAgentTurn,
  recoveryCostLabel,
} from './agent-recovery.ts'
import { claudeCostSince, claudeSessionCost } from './claude-session-cost.ts'
import { KNOWN_CLIS } from './cli-registry.ts'
import { MAX_RUN_MS, startRunTimers, type TimeoutKind } from './run-timers.ts'
import { startSpawnTrace } from './spawn-trace.ts'
import {
  claudeCommandActivity,
  claudeEventToStep,
  claudeEventToTextDelta,
  type ExecutorStepEvent,
} from './step-event.ts'
import { taskScopeLines } from './task-prompt.ts'
import { TASK_SECRET_PATHS } from './task-secret-paths.ts'
import type { ExecutorEngine, ExecutorOutcome } from './types.ts'
import { readWorktreeDiff } from './worktree-diff.ts'

/** Claude has no sandbox on native Windows: these rules stop its file tools and `cat`, not a script it writes. */
export function claudeSecretRules(platform = process.platform) {
  if (platform !== 'win32') return {}
  return {
    permissions: {
      deny: TASK_SECRET_PATHS.flatMap((path) => [`Read(${path})`, `Read(${path}/**)`]),
    },
  }
}

const claudeTaskSettings = {
  ...claudeSecretRules(),
  sandbox: {
    enabled: true,
    autoAllowBashIfSandboxed: false,
    allowUnsandboxedCommands: false,
    failIfUnavailable: false,
    network: { allowedDomains: ['*'], allowLocalBinding: true },
    filesystem: {
      allowWrite: ['//'],
      denyRead: TASK_SECRET_PATHS,
    },
  },
}

export const CLAUDE_TASK_SETTINGS = JSON.stringify(claudeTaskSettings)

/** `ask` from the hook outranks the user's own allow rules, so the permission tool decides. */
function claudeAskingSettings(matcher: string): string {
  const command = [process.execPath, join(import.meta.dir, 'claude-task-pre-tool.cjs')]
    .map((arg) => `'${arg.replaceAll("'", "'\\''")}'`)
    .join(' ')
  return JSON.stringify({
    ...claudeTaskSettings,
    hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command }] }] },
  })
}

const CLAUDE_PERMISSION_TOOL = 'mcp__orchestos__approve_action'

function claudeSubagentBlockArgs(): string[] {
  const capability = KNOWN_CLIS.find((cli) => cli.id === 'claude')?.subagentBlock
  return capability && capability !== 'not-guaranteed' ? capability.args : []
}

export class ExecutorExternalError extends Error {
  readAudit?: ReadAudit
}

/** `claude --resume <id>` sobre una sesión que el CLI ya no tiene (AT.19.1). */
export class ClaudeSessionNotFoundError extends ExecutorExternalError {}

const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000 // 20min sin salida — mismo default documentado en §4 del diseño
// `claude -p` emite `result` pero no sale mientras viva un Bash en segundo plano (p. ej. `vite preview`): sin
// salida nueva en este plazo, la respuesta final vale y se cierra el árbol. NORTE corrida 8 (2026-12-07).
const RESULT_SETTLE_MS = 60 * 1000
const CLAUDE_BINARY = 'claude'

/**
 * C.2 — detección honesta del binario externo. Se chequea ANTES del spawn
 * (en `externalEngine.run()` y en cualquier punto de selección temprana que
 * lo importe — ver `src/cli.ts` task run y `GET /api/system/engines/external/availability`).
 * `Bun.which` es sync y busca en `PATH` siguiendo el orden estándar del OS;
 * retorna la ruta absoluta si está instalado, `null` si no. Exportamos la
 * función para que el endpoint del dashboard y la CLI reusen la misma lógica
 * (no duplicar `Bun.which` en 3 sitios y arriesgar drift).
 */
export function findClaudeBinary(): string | null {
  return whichCli(CLAUDE_BINARY)
}

/** Mensaje canónico cuando el binario no está. Reusado en engine, CLI y API. */
export function claudeUnavailableMessage(pathHint?: string): string {
  const where = pathHint ? ` (PATH searched: ${pathHint})` : ''
  return [
    `Claude Code binary "${CLAUDE_BINARY}" not found in PATH${where}.`,
    `Install Claude Code (https://claude.com/download) or use --engine single-shot / --engine agentic instead.`,
  ].join(' ')
}

interface ClaudeCodeJson {
  session_id?: string
  /** Texto final del agente (evento `type: "result"`). */
  result?: string
  /** `true` cuando el CLI terminó con error (p. ej. "Not logged in"): `result` trae el motivo. */
  is_error?: boolean
  terminal_reason?: string
  /** Con `error_during_execution` el motivo viene aquí y `result` falta. */
  errors?: string[]
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_read_input_tokens?: number
    cache_creation_input_tokens?: number
  }
  total_cost_usd?: number
  num_turns?: number
  /** Hallazgo real de User (2026-08-17): pedir `--model sonnet` (alias) muestra
   *  "Sonnet" en la UI sin decir a qué versión concreta resolvió — el CLI SÍ lo
   *  reporta acá, keyed por el nombre canónico real (ej. "claude-sonnet-5"). */
  modelUsage?: Record<string, { canonicalModel?: string; contextWindow?: number }>
}

const claudeUsageSchema = z
  .object({
    input_tokens: z.number().optional(),
    output_tokens: z.number().optional(),
    cache_read_input_tokens: z.number().optional(),
    cache_creation_input_tokens: z.number().optional(),
  })
  .passthrough()

const claudeCodeSchema = z
  .object({
    session_id: z.string().optional(),
    result: z.string().optional(),
    is_error: z.boolean().optional(),
    terminal_reason: z.string().optional(),
    errors: z.array(z.string()).optional(),
    usage: claudeUsageSchema.optional(),
    total_cost_usd: z.number().optional(),
    num_turns: z.number().optional(),
    modelUsage: z
      .record(
        z.string(),
        z
          .object({ canonicalModel: z.string().optional(), contextWindow: z.number().optional() })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough()

/** CX.6 — uso de la ÚLTIMA llamada al modelo del turno (mensaje `assistant`), no el acumulado de `result`. */
interface LastAssistantUsage {
  used: number
  model?: string
}

/** CX.6 — contexto real = input + cache_read + cache_creation de la última llamada; ventana = la que reporta el CLI. */
export function claudeContextMeasure(
  last: LastAssistantUsage | undefined,
  modelUsage: ClaudeCodeJson['modelUsage'],
): { contextUsed: number | null; contextWindow: number | null } {
  if (!last) return { contextUsed: null, contextWindow: null }
  const windows = Object.entries(modelUsage ?? {}).flatMap(([key, value]) =>
    typeof value?.contextWindow === 'number' && value.contextWindow > 0
      ? [{ key, window: value.contextWindow }]
      : [],
  )
  const match = windows.find((w) => w.key === last.model)
  const window =
    match?.window ?? (windows.length ? Math.max(...windows.map((w) => w.window)) : null)
  return { contextUsed: window === null ? null : last.used, contextWindow: window }
}

/** Nombre canónico del modelo que respondió. En una sesión reanudada `modelUsage` acumula todos los modelos
 *  usados desde el principio: manda el del último mensaje; con varios y sin ese dato, `undefined`. */
function resolvedCliModel(
  parsed: ClaudeCodeJson,
  last: LastAssistantUsage | undefined,
): string | undefined {
  const keys = Object.keys(parsed.modelUsage ?? {})
  const answered = last?.model
  if (answered && keys.some((key) => key === answered || key.startsWith(`${answered}[`)))
    return answered
  return keys.length === 1 ? keys[0] : undefined
}

// -- worktree diff → FileChange[] (decisión d: diff completo, sin filtrar) ------
// G.5 — extraído a worktree-diff.ts, reusado también por opencode.ts.

// -- prompt (decisión a: contrato vía prompt explícito, no el único control) ----

export function buildSystemPrompt(ctx: Parameters<ExecutorEngine['run']>[0]): string {
  return [
    ctx.effectiveContext,
    ctx.skillInstructions,
    ctx.instinctBlock,
    ctx.progressBlock,
    ...taskScopeLines(
      ctx.task.output,
      resolveTaskPolicy({ engine: 'external' }),
      ctx.verificationCommands,
    ),
  ]
    .filter(Boolean)
    .join('\n\n')
}

// -- subprocess ------------------------------------------------------------------

/**
 * Construye la línea de comandos que se le pasa a `claude -p`. Centralizado
 * para que runClaudeCode() (el spawn real) y costByIteration[0].args (la
 * "info de proceso" que C.1 muestra en el detalle del run) reporten los
 * MISMOS args — una sola fuente de verdad. El system prompt se reemplaza
 * por el placeholder `<contract>` en la copia persistida: el prompt real
 * puede tener miles de chars (contrato + skills + instincts + context) y
 * no aporta a "info de proceso" — el usuario quiere ver la forma del comando,
 * no su contenido.
 */
/**
 * E.15 (Mes 22, 2026-07-17) — bug real reportado por User: `ctx.model` ya
 * se resolvía (executor_model / config role) y hasta se guardaba en el
 * registro de costo (`costByIteration[0].model` más abajo), pero nunca se
 * pasaba al subproceso real — `claude -p` corría siempre con el modelo por
 * defecto del binario, ignorando en silencio cualquier elección explícita
 * del usuario. Mismo problema con el nivel de esfuerzo: el CLI real soporta
 * `--effort low|medium|high|xhigh|max` (verificado con `claude --help`) y
 * OrchestOS nunca lo exponía. `orchestosModelToCliModel()` solo traduce el
 * prefijo `provider/` de nuestros ids estilo OpenRouter (`anthropic/claude-
 * sonnet-5`) al nombre que el CLI espera (`claude-sonnet-5`) — si el modelo
 * configurado no es de Anthropic, se omite `--model` a propósito: el CLI
 * solo sirve modelos de Anthropic, y forzar un id ajeno fallaría con un
 * error del propio binario en vez de un mal comportamiento silencioso.
 */
export function orchestosModelToCliModel(model: string | undefined): string | undefined {
  if (!model) return undefined
  if (model.startsWith('anthropic/')) return model.slice('anthropic/'.length)
  // Chat CLI catalogs expose native aliases (fable|opus|sonnet) directly.
  if (!model.includes('/')) return model
  return undefined
}

/**
 * G.3.1 — `--output-format json` (blob único al final) reemplazado por
 * `stream-json` + `--include-partial-messages`: NDJSON incremental, requiere
 * `--verbose` (el CLI lo exige junto con stream-json en modo --print).
 * Habilita leer línea por línea mientras el proceso corre en vez de esperar
 * a que termine — prerequisito de G.3.2 (normalización de eventos) y G.3.3
 * (persistencia/UI en vivo). El evento final `type: "result"` trae los
 * mismos campos (`total_cost_usd`/`usage`/`num_turns`) que antes traía el
 * blob de `--output-format json` — verificado en vivo 2026-07-27.
 */
export function buildClaudeArgs(
  systemPrompt: string,
  model?: string,
  effort?: string,
  blockSubagents = false,
  taskSettings = false,
  approvals?: Pick<ApprovalAdapter, 'runId' | 'mode'>,
  projectRoot = process.cwd(),
  resumeSessionId?: string,
  mcpOffer?: McpOffer,
): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--append-system-prompt',
    systemPrompt,
    '--allowedTools',
    resolveTaskPolicy({
      engine: 'external',
      approvalMode: approvals?.mode,
    }).claudeAllowedTools.join(','),
  ]
  const cliModel = orchestosModelToCliModel(model)
  if (cliModel) args.push('--model', cliModel)
  if (effort) args.push('--effort', effort)
  if (blockSubagents) args.push(...claudeSubagentBlockArgs())
  if (taskSettings) {
    const settings =
      approvals && approvals.mode !== 'full' ? claudeAskingSettings('*') : CLAUDE_TASK_SETTINGS
    args.push('--settings', settings, '--add-dir', homedir())
  }
  if (approvals && approvals.mode !== 'full') {
    if (!taskSettings)
      throw new ExecutorExternalError('Claude action approvals require task settings')
    args.push(
      '--permission-mode',
      'manual',
      '--permission-prompt-tool',
      CLAUDE_PERMISSION_TOOL,
      '--mcp-config',
      JSON.stringify({
        mcpServers: {
          orchestos: {
            command: process.execPath,
            args: [
              join(import.meta.dir, '../../mcp/server.ts'),
              '--tools',
              ['approve_action', ...(mcpOffer?.tools ?? [])].join(','),
              '--approval-run',
              approvals.runId,
              '--approval-mode',
              approvals.mode,
              '--root',
              projectRoot,
              ...(mcpOffer?.previewDir ? ['--preview-dir', mcpOffer.previewDir] : []),
              ...(mcpOffer?.previewDir && mcpOffer.dashboardPort
                ? ['--preview-owner', String(mcpOffer.dashboardPort)]
                : []),
              ...(mcpOffer?.previewDir && mcpOffer.dashboardPort && mcpOffer.previewSession
                ? ['--preview-session', mcpOffer.previewSession]
                : []),
            ],
          },
        },
      }),
    )
  } else if (mcpOffer?.tools.length) {
    const mcpArgs = claudeMcpArgs(mcpOffer)
    args.push(...mcpArgs.slice(0, 2))
  }
  if (mcpOffer?.tools.length) {
    const allowedIndex = args.indexOf('--allowedTools') + 1
    args[allowedIndex] = [
      args[allowedIndex],
      ...mcpOffer.tools.map((tool) => `mcp__orchestos__${tool}`),
    ].join(',')
  }
  if (resumeSessionId) args.push('--resume', resumeSessionId)
  return args
}

export function buildClaudeArgsDisplay(
  model?: string,
  effort?: string,
  blockSubagents = false,
  taskSettings = false,
  approvals?: Pick<ApprovalAdapter, 'runId' | 'mode'>,
  projectRoot = process.cwd(),
  resumeSessionId?: string,
  mcpOffer?: McpOffer,
): string[] {
  return buildClaudeArgs(
    '<contract>',
    model,
    effort,
    blockSubagents,
    taskSettings,
    approvals,
    projectRoot,
    resumeSessionId,
    mcpOffer,
  )
}

/**
 * G.3.1 — lee stdout incremental (chunk por chunk del reader, línea por
 * línea del buffer) en vez de `new Response(proc.stdout).text()` de una
 * sola vez. Trackea `resultLine` (última línea `type: "result"` vista) en
 * vez de esperar el blob completo — resiliente a líneas de ruido (hooks de
 * sesión, eventos parciales) intercaladas antes del resultado final, mismo
 * criterio de resiliencia que `parseOpencodeStream()` en opencode.ts.
 */
// CC.1 (Mes 29, 2026-08-16) — `args` ya armados por el caller en vez de reconstruirlos
// acá: el executor de tareas sigue usando `buildClaudeArgs` (Edit/Write habilitado,
// contrato de output[]); `runClaudeChat` (abajo) usa `buildClaudeChatArgs` (solo
// lectura, sin worktree) — mismo spawn/parseo de stream, permisos distintos.
async function runClaudeCode(
  cwd: string,
  args: string[],
  userPrompt: string,
  roleTimeoutMs: number | undefined,
  onStep?: (event: ExecutorStepEvent) => void,
  binary = CLAUDE_BINARY,
  audit = new ClaudeReadAudit(),
  onTextDelta?: (text: string) => void,
  approvalRunId?: string,
  signal?: AbortSignal,
  idleOptions?: AgentIdleOptions,
  env = cliChildEnv('claude'),
) {
  signal?.throwIfAborted()
  if (approvalRunId) env.MCP_TOOL_TIMEOUT = String(30 * 60 * 1000)
  const resumeAt = args.indexOf('--resume')
  const spentBefore = resumeAt < 0 ? 0 : claudeSessionCost(env, args[resumeAt + 1])
  const proc = spawnCli([binary, ...args], {
    cwd,
    env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const trace = startSpawnTrace('claude', proc.pid, args, cwd, env)
  let stderrText = ''
  const stderrDone = new Response(proc.stderr)
    .text()
    .then((t) => {
      stderrText = t
    })
    .catch(() => {})
  proc.stdin.write(userPrompt)
  proc.stdin.end()

  let termination: Promise<number> | undefined
  const terminate = () => (termination ??= terminateTree(proc))
  const abort = () => {
    void terminate()
  }
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  let timedOut = false
  let timeoutKind: TimeoutKind | undefined
  const expire = (kind?: TimeoutKind) => {
    timedOut = true
    timeoutKind = kind
    void terminate()
  }
  const roleTimers =
    roleTimeoutMs === undefined
      ? undefined
      : startRunTimers(safeTimeoutMs(roleTimeoutMs, DEFAULT_TIMEOUT_MS), expire)
  const idle = roleTimers ? undefined : watchAgentIdle(() => expire(), onStep, idleOptions)
  // The Claude permission hook runs in a separate process and shares the approval DB.
  const approvalPoll =
    idle && approvalRunId
      ? setInterval(() => {
          idle.setApprovalPending(pendingApprovals(approvalRunId).length > 0)
        }, 250)
      : undefined
  let resultTimer: ReturnType<typeof setTimeout> | undefined

  let settled = false
  const settleAfterResult = () => {
    const settle = () => {
      settled = true
      void terminate()
    }
    if (roleTimers) roleTimers.settle(RESULT_SETTLE_MS, settle)
    else {
      idle?.clear()
      clearInterval(approvalPoll)
      clearTimeout(resultTimer)
      resultTimer = setTimeout(settle, RESULT_SETTLE_MS)
    }
  }

  const reader = proc.stdout.getReader()
  const decoder = new TextDecoder()
  let lineBuffer = ''
  let resultLine: string | undefined
  let lastAssistant: LastAssistantUsage | undefined
  let apiError: string | undefined
  let sessionId: string | undefined
  const assistantUsage = new Map<string, NonNullable<ClaudeCodeJson['usage']>>()
  const consumeLine = (line: string) => {
    if (!line.trim()) return
    // Por línea, no por chunk: un 2.º turno que llega pegado al `result` debe cancelar el settle.
    roleTimers?.touch()
    audit.line(line)
    try {
      const evt = JSON.parse(line)
      if (typeof evt?.session_id === 'string' && evt.session_id && evt.parent_tool_use_id == null)
        sessionId ??= evt.session_id
      if (idle) claudeCommandActivity(evt, idle)
      if (evt?.type === 'rate_limit_event') recordClaudeRateLimitEvent(evt)
      if (evt?.type === 'result') {
        resultLine = line
        settleAfterResult()
      }
      // Solo el hilo principal decide el turno; Claude Code reintenta tras un corte, y si el hilo vuelve a
      // responder, el error quedó atrás.
      if (evt?.type === 'assistant' && evt.parent_tool_use_id == null)
        apiError = typeof evt.error === 'string' ? evt.error : undefined
      if (evt?.type === 'assistant' && evt.message?.usage && evt.parent_tool_use_id == null) {
        const u = evt.message.usage
        if (typeof evt.message.id === 'string') {
          const confirmed = check(claudeUsageSchema, u)
          if (confirmed.ok) assistantUsage.set(evt.message.id, confirmed.data)
        }
        lastAssistant = {
          used:
            (Number(u.input_tokens) || 0) +
            (Number(u.cache_read_input_tokens) || 0) +
            (Number(u.cache_creation_input_tokens) || 0),
          model: typeof evt.message.model === 'string' ? evt.message.model : undefined,
        }
      }
      const delta = claudeEventToTextDelta(evt)
      if (delta !== null) onTextDelta?.(delta)
      if (onStep)
        for (const step of claudeEventToStep(evt))
          onStep(
            step.costUsd === undefined
              ? step
              : { ...step, costUsd: claudeCostSince(step.costUsd, spentBefore) },
          )
    } catch {
      // Audit preserves malformed input; rendering must not abort the stream.
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      roleTimers?.touch()
      idle?.touch()
      trace.firstByte()
      const chunk = decoder.decode(value, { stream: true })
      lineBuffer += chunk
      let nl: number
      while ((nl = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, nl).trim()
        lineBuffer = lineBuffer.slice(nl + 1)
        consumeLine(line)
      }
    }
    consumeLine(lineBuffer + decoder.decode())
    const exitCode = await proc.exited
    await stderrDone
    await termination
    trace.end(exitCode, stderrText, timedOut)
    if (exitCode !== 0 && !settled) audit.issue('process-nonzero-exit')
    if (timedOut) audit.issue('timeout')
  } catch (error) {
    audit.issue('stream-interrupted')
    await terminate()
    throw error
  } finally {
    reader.releaseLock()
    roleTimers?.clear()
    idle?.clear()
    clearTimeout(resultTimer)
    clearInterval(approvalPoll)
    signal?.removeEventListener('abort', abort)
  }
  signal?.throwIfAborted()
  const result = resultLine ? parseJson(claudeCodeSchema, resultLine) : undefined
  const parsed = result?.ok ? result.data : undefined
  const usage = claudeUsage(
    parsed,
    assistantUsage.values(),
    parsed?.total_cost_usd === undefined
      ? claudeCostSince(claudeSessionCost(env, parsed?.session_id || sessionId), spentBefore) ||
          null
      : claudeCostSince(parsed.total_cost_usd, spentBefore),
  )
  return {
    timedOut,
    timeoutKind,
    resultLine,
    parsed,
    sessionId: parsed?.session_id || sessionId,
    usage,
    lastAssistant,
    readAudit: audit.finish(),
    apiError,
  }
}

function claudeUsage(
  parsed: ClaudeCodeJson | undefined,
  messages: Iterable<NonNullable<ClaudeCodeJson['usage']>>,
  usd: number | null,
): RecoveryUsage {
  // The terminal usage already includes the assistant messages from this process.
  const usage: RecoveryUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    usd,
    usagePartial: !parsed?.usage || parsed.total_cost_usd === undefined || undefined,
  }
  for (const entry of parsed?.usage ? [parsed.usage] : messages) {
    usage.inputTokens += entry.input_tokens ?? 0
    usage.outputTokens += entry.output_tokens ?? 0
    usage.cacheReadTokens += entry.cache_read_input_tokens ?? 0
    usage.cacheWriteTokens += entry.cache_creation_input_tokens ?? 0
  }
  return usage
}

// -- chat (CC.1, Mes 29) ----------------------------------------------------------
//
// Reporte real de User (2026-08-16): eligió "Claude" como agente en
// Settings y el chat siguió respondiendo por la API de OpenRouter — la config
// no cambiaba nada ahí. Verificado en código: `handlers/chat.ts` llamaba
// `runToolLoop('openrouter', ...)`/`openrouterChat(...)` sin mirar el agente
// en absoluto; ese campo solo se consultaba para la tarea que el chat
// auto-crea en segundo plano (D.7/E.16), nunca para la respuesta
// conversacional visible. (Campo renombrado de `executor_mode` a `agent` en
// CC.D1, 2026-08-17.)
//
// Deliberadamente SIN worktree y SIN Edit/Write: el chat no es una tarea con
// contrato de output[], es una conversación. El guard de seguridad de
// `externalEngine` ("nunca un proceso no controlado edita el repo real sin
// worktree desechable") se cumple acá por el lado de los permisos en vez del
// aislamiento de filesystem. Corrección R.2-bis: --allowedTools solo aprueba
// herramientas; la lista excluyente usa --tools.
//
// Hallazgo real de User (2026-08-16, mismo día): la primera versión de esto
// no pasaba `model` ni `effort` al binario — corría siempre con el default del
// CLI y el label devuelto era genérico ("claude (cli default)"), sin decir qué
// modelo/esfuerzo se usó de verdad. `claude --help` confirma 5 niveles reales
// de esfuerzo (`low, medium, high, xhigh, max`) — el selector de 3 niveles del
// chat (pensado para el `reasoning` de OpenRouter) le queda chico a este CLI.
export const CLAUDE_CLI_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export const CLAUDE_CHAT_TOOLS = resolveTurnPolicy({
  agent: 'claude',
  surface: 'chat',
}).claudeTools.join(',')
export const CLAUDE_GENERAL_CHAT_TOOLS = resolveTurnPolicy({
  agent: 'claude',
  surface: 'general',
}).claudeTools.join(',')

export function buildClaudeChatArgs(
  systemPrompt: string,
  model?: string,
  effort?: string,
  projectRoot = process.cwd(),
  attachmentsDir?: string,
  resumeSessionId?: string,
  mcpOffer?: McpOffer,
  generalChat = false,
  cut = false,
  devApprovalMode?: DevApprovalMode,
  policy = resolveTurnPolicy({
    agent: 'claude',
    surface: cut ? 'cut' : generalChat ? 'general' : devApprovalMode === undefined ? 'chat' : 'dev',
    devApprovalMode,
  }),
  readDirs: readonly string[] = [],
): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--append-system-prompt',
    systemPrompt,
    '--strict-mcp-config',
    ...claudeSubagentBlockArgs(),
    '--tools',
    policy.claudeTools.join(','),
    '--add-dir',
    projectRoot,
  ]
  if (policy.editFiles) args.push('--add-dir', homedir())
  const asks = policy.commandApproval
  if (policy.claudeTools.includes('Bash'))
    args.push('--settings', asks ? claudeAskingSettings('Bash') : CLAUDE_TASK_SETTINGS)
  // Allows what the mode allows; the rest waits for the chat's card, or is denied without an approval run.
  if (asks) args.push('--permission-prompt-tool', CLAUDE_PERMISSION_TOOL)
  // `-p` denies tools that need a prompt: acceptEdits covers Write/Edit, not web tools (probed 2.1.325).
  if (policy.editFiles && policy.claudeAllowedTools.includes('WebFetch'))
    args.push('--permission-mode', 'acceptEdits')
  if (policy.claudeAllowedTools.length)
    args.push('--allowedTools', policy.claudeAllowedTools.join(','))
  // UI.24.6a — directorio temporal de imágenes adjuntas del turno: lectura solamente.
  if (attachmentsDir && !generalChat) args.push('--add-dir', attachmentsDir)
  for (const dir of readDirs) args.push('--add-dir', dir)
  if (resumeSessionId) args.push('--resume', resumeSessionId)
  // AT.20/AT.21 — va en cada invocación, también al retomar con --resume.
  const offered = mcpOffer?.tools ?? []
  if (asks) {
    const server = claudeMcpArgs({
      root: projectRoot,
      ...mcpOffer,
      tools: [...offered, 'approve_action'],
      approvalMode: asks,
    })
    // The permission tool is the CLI's to call, not one more auto-approved tool for the model.
    const allowed = server.slice(3).filter((tool) => tool !== CLAUDE_PERMISSION_TOOL)
    args.push(...server.slice(0, 2), ...(allowed.length ? ['--allowedTools', ...allowed] : []))
  } else if (mcpOffer?.tools.length) args.push(...claudeMcpArgs(mcpOffer))
  const cliModel = orchestosModelToCliModel(model)
  if (cliModel) args.push('--model', cliModel)
  if (effort) args.push('--effort', effort)
  return args
}

interface ClaudeChatResult {
  usagePartial?: boolean
  sessionId?: string
  text: string
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  /** Claude Code reports this directly; null means it omitted the field. */
  usd: number | null
  /** Modelo real que corrió — el que se resolvió al CLI, o el default del binario si no se fijó ninguno. */
  model: string
  /** Esfuerzo real pasado al CLI, o `undefined` si no se fijó (el binario usa su propio default). */
  effort?: string
  filesRead: string[] | null
  readAudit: ReadAudit
  /** CX.6 — contexto real de la última llamada y ventana que reporta el CLI; null si no vinieron. */
  contextUsed: number | null
  contextWindow: number | null
}

/**
 * CC.1 — respuesta conversacional vía Claude Code CLI, para `agent: claude`.
 */
export async function runClaudeChat(
  cwd: string,
  systemPrompt: string,
  userMessage: string,
  roleTimeoutMs: number | undefined,
  model?: string,
  effort?: string,
  onChatStep?: (event: ExecutorStepEvent) => void,
  onChatTextDelta?: (text: string) => void,
  attachmentsDir?: string,
  resumeSessionId?: string,
  mcpOffer?: McpOffer,
  signal?: AbortSignal,
  generalChat = false,
  cut = false,
  devApprovalMode?: DevApprovalMode,
  policy?: TurnPolicy,
  recovery?: {
    idleOptions?: AgentIdleOptions
    resetText?: () => void
    freshPrompt?: () => string
    readDirs?: readonly string[]
  },
): Promise<ClaudeChatResult> {
  const found = findClaudeBinary()
  if (!found) {
    throw new ExecutorExternalError(claudeUnavailableMessage(process.env.PATH))
  }
  // Pin the checked executable, including symlink resolution, across async work.
  const binary = realpathSync(found)
  const audits: ReadAudit[] = []
  const readAudit = (): ReadAudit => {
    const last = audits.at(-1) ?? new ClaudeReadAudit().finish()
    return {
      ...last,
      operations: audits.flatMap((audit) => audit.operations),
      issues: [...new Set(audits.flatMap((audit) => audit.issues))],
      completeness: audits.every((audit) => audit.completeness === 'complete')
        ? 'complete'
        : 'incomplete',
    }
  }
  const cliModel = orchestosModelToCliModel(model)
  if (model && !cliModel) {
    throw new ExecutorExternalError(`Claude Code no reconoce el modelo solicitado: ${model}`)
  }
  const result = await recoverAgentTurn({
    initial: { prompt: userMessage, sessionId: resumeSessionId },
    freshPrompt: recovery?.freshPrompt ?? (() => userMessage),
    signal,
    resetText: recovery?.resetText,
    async attempt({ prompt, sessionId }) {
      let text = ''
      const audit = new ClaudeReadAudit()
      let run: Awaited<ReturnType<typeof runClaudeCode>>
      try {
        run = await runClaudeCode(
          cwd,
          buildClaudeChatArgs(
            systemPrompt,
            model,
            effort,
            cwd,
            attachmentsDir,
            sessionId,
            mcpOffer,
            generalChat,
            cut,
            devApprovalMode,
            policy,
            recovery?.readDirs,
          ),
          prompt,
          roleTimeoutMs,
          (step) => {
            if (step.type === 'text' && step.detail)
              text += text ? `\n\n${step.detail}` : step.detail
            onChatStep?.(step)
          },
          binary,
          audit,
          onChatTextDelta,
          mcpOffer?.approvalRun,
          signal,
          recovery?.idleOptions,
        )
      } catch (e) {
        signal?.throwIfAborted()
        audits.push(audit.finish())
        throw Object.assign(
          new ExecutorExternalError(
            `failed to run claude code: ${e instanceof Error ? e.message : String(e)}`,
          ),
          {
            readAudit: readAudit(),
          },
        )
      }
      audits.push(run.readAudit)
      const { parsed, apiError, resultLine, timedOut, timeoutKind, usage } = run
      if (timedOut && roleTimeoutMs === undefined)
        return { kind: 'idle', sessionId: run.sessionId, usage }
      if (!resultLine && apiError)
        throw Object.assign(claudeApiFailure(undefined, apiError, model), {
          readAudit: readAudit(),
        })
      if (!resultLine) {
        const message = timedOut
          ? timeoutKind === 'max'
            ? `the agent stopped before finishing (time limit: ${MAX_RUN_MS}ms total)`
            : `the agent stopped before finishing (time limit: no output for ${roleTimeoutMs}ms)`
          : 'the agent stopped before finishing'
        const error = Object.assign(new ExecutorExternalError(message), { readAudit: readAudit() })
        return { kind: 'failed', error, usage }
      }
      if (!parsed)
        return {
          kind: 'failed',
          error: new ExecutorExternalError('claude code result event was not valid JSON'),
          usage,
        }
      if (parsed.is_error === true || parsed.terminal_reason === 'api_error' || apiError) {
        if (sessionId && claudeSessionExpired(parsed)) {
          const error = Object.assign(new ClaudeSessionNotFoundError(parsed.errors?.join('; ')), {
            readAudit: readAudit(),
          })
          return { kind: 'expired', error, usage }
        }
        const error = Object.assign(claudeApiFailure(parsed, apiError, model), {
          readAudit: readAudit(),
        })
        return { kind: 'failed', error, usage }
      }
      return {
        kind: 'done',
        sessionId: run.sessionId,
        usage,
        value: { parsed, text, lastAssistant: run.lastAssistant },
      }
    },
  })
  const audit = readAudit()
  if (result.kind === 'idle')
    throw Object.assign(new AgentRecoveryError(result.usage), { readAudit: audit })
  const { parsed, text, lastAssistant } = result.value
  return {
    sessionId: result.sessionId,
    text,
    ...result.usage,
    // Hallazgo real de User: con un alias (`--model sonnet`) el pedido nunca
    // dice la versión real que corrió. `resolvedCliModel()` lee el nombre
    // canónico que el propio CLI reporta en `modelUsage` (ej. "claude-sonnet-5")
    // — si por lo que sea el evento no lo trae, cae al valor pedido, nunca a
    // un string inventado.
    model: resolvedCliModel(parsed, lastAssistant) ?? model ?? 'claude (cli default model)',
    effort,
    filesRead: successfulReadPaths(audit),
    readAudit: audit,
    ...claudeContextMeasure(lastAssistant, parsed.modelUsage),
  }
}

function claudeSessionExpired(parsed: ClaudeCodeJson): boolean {
  return parsed.errors?.some((error) => error.startsWith('No conversation found')) ?? false
}

function claudeApiFailure(
  parsed: ClaudeCodeJson | undefined,
  apiError: string | undefined,
  model?: string,
) {
  return new CliFailure(
    cliFailureNotice(
      parsed?.result?.trim() ||
        parsed?.errors?.join('; ') ||
        apiError ||
        'Claude Code reported an API error',
      'Claude Code CLI',
      model,
      apiError ? claudeFailureKind(apiError, parsed?.result) : undefined,
    ),
  )
}

// -- engine ------------------------------------------------------------------------

export const externalEngine: ExecutorEngine = {
  async run(ctx, opts) {
    // C.2 — detección honesta ANTES del worktree setup y del spawn. Si el
    // binario no está, fallar con mensaje accionable ("install Claude Code
    // or use --engine single-shot/agentic") en vez del críptico
    // "spawn claude ENOENT" que escupiría `Bun.spawn` por debajo. Este check
    // es independiente del worktree guard de abajo: un binario ausente no
    // merece siquiera crear el worktree.
    if (!findClaudeBinary()) {
      throw new ExecutorExternalError(claudeUnavailableMessage(process.env.PATH))
    }

    // Requisito nuevo de §5 del diseño: los otros dos engines nunca tocan
    // disco antes de que el harness decida (buffer en memoria), así que
    // toleran modo 'cwd'. El externo escribe directo al filesystem mientras
    // corre — sin worktree desechable, un proceso que no controlamos
    // editaría el repo real sin red de seguridad.
    if (!ctx.worktree) {
      throw new ExecutorExternalError(
        'external engine requires worktree sandbox mode — refusing to run an uncontrolled external process against the real project directory',
      )
    }

    const approvalMode = ctx.task.approvalMode ?? 'full'
    if (approvalMode !== 'full' && (!opts.approvals || opts.approvals.mode !== approvalMode)) {
      throw new ExecutorExternalError(
        'Claude action approvals require the harness approval adapter',
      )
    }
    const approvals = approvalMode !== 'full' ? opts.approvals : undefined
    const mcpOffer = taskMcpOffer(ctx.task, ctx.effectiveRoot)
    const env = taskCliEnv('claude', ctx.effectiveRoot)
    const freshPrompt = () => withVerifyWebLine(ctx.prompt.userContent, mcpOffer)
    const resumeSessionId = ctx.task.resume?.session_id
    const result = await recoverAgentTurn({
      initial: {
        sessionId: resumeSessionId,
        prompt: resumeSessionId
          ? withVerifyWebLine(correctionPrompt(ctx.task), mcpOffer)
          : freshPrompt(),
      },
      freshPrompt,
      signal: opts.signal,
      async attempt({ prompt, sessionId }) {
        let began = false
        let run: Awaited<ReturnType<typeof runClaudeCode>>
        try {
          run = await runClaudeCode(
            ctx.effectiveRoot,
            buildClaudeArgs(
              sessionId ? '' : buildSystemPrompt(ctx),
              ctx.model,
              ctx.cliEffort,
              false,
              true,
              approvals,
              ctx.effectiveRoot,
              sessionId,
              mcpOffer,
            ),
            prompt,
            undefined,
            (step) => {
              if (step.type === 'tool_use' || step.type === 'text' || step.type === 'reasoning')
                began = true
              opts.onStep?.(step)
            },
            CLAUDE_BINARY,
            new ClaudeReadAudit(),
            undefined,
            approvals?.runId,
            opts.signal,
            opts.idleOptions,
            env,
          )
        } catch (e) {
          opts.signal?.throwIfAborted()
          const error = new ExecutorExternalError(
            `failed to spawn claude code: ${e instanceof Error ? e.message : String(e)}`,
          )
          if (sessionId && !began) return { kind: 'expired', error }
          throw error
        }
        const { timedOut, parsed, resultLine, lastAssistant, apiError, usage } = run
        if (timedOut) return { kind: 'idle', sessionId: run.sessionId, usage }
        if (!resultLine) {
          const error = new ExecutorExternalError('the agent stopped before finishing')
          if (sessionId && !began && !lastAssistant) return { kind: 'expired', error, usage }
          return { kind: 'failed', error, usage }
        }
        if (!parsed) {
          const error = new ExecutorExternalError(
            'claude code result event was not valid JSON — cost unknown, not reported as $0',
          )
          return { kind: 'failed', error, usage }
        }
        if (parsed.is_error === true || parsed.terminal_reason === 'api_error' || apiError) {
          const error = claudeApiFailure(parsed, apiError, ctx.model)
          if (
            sessionId &&
            (claudeSessionExpired(parsed) || (!began && !lastAssistant && !parsed.num_turns))
          )
            return { kind: 'expired', error, usage }
          return { kind: 'failed', error, usage }
        }
        if (typeof parsed.total_cost_usd !== 'number') {
          const error = new ExecutorExternalError(
            'claude code JSON output is missing total_cost_usd — refusing to report cost as $0',
          )
          return { kind: 'failed', error, usage }
        }
        return {
          kind: 'done',
          sessionId: run.sessionId,
          usage,
          value: { parsed, lastAssistant, resumeSessionId: sessionId },
        }
      },
    })
    if (result.kind === 'idle')
      return pausedAfterRecovery(ctx.model, result.sessionId, result.usage)
    const { parsed, lastAssistant } = result.value
    const { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens } = result.usage
    const iterations = parsed.num_turns ?? 1
    const usd = result.usage.usd ?? 0

    const files = readWorktreeDiff(ctx.effectiveRoot, ctx.task.output)

    const outcome: ExecutorOutcome = {
      cliSessionId: result.sessionId,
      files,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      ...claudeContextMeasure(lastAssistant, parsed.modelUsage),
      finalText: typeof parsed.result === 'string' ? parsed.result : undefined,
      usd,
      iterations,
      // Una sola entrada agregada — Claude Code headless no expone costo por
      // turno individual en --output-format json (mismo argumento honesto
      // que agentic.ts: N entradas falsas es peor que 1 entrada real).
      costByIteration: [
        {
          label: recoveryCostLabel(
            `external (claude-code, ${iterations} turn${iterations === 1 ? '' : 's'})`,
            result.usage.usagePartial,
          ),
          model: ctx.model,
          inputTokens,
          outputTokens,
          costUsd: usd,
          // C.1 — "info de proceso" para el detalle del run. Se persiste el binario
          // y los args SIN el system prompt completo (placeholder `<contract>`)
          // para no inflar la DB. La UI muestra la línea de comandos reconstruida
          // a partir de estos campos — ver screens-ops.js detail().
          binary: CLAUDE_BINARY,
          args: buildClaudeArgsDisplay(
            ctx.model,
            ctx.cliEffort,
            false,
            true,
            approvals,
            ctx.effectiveRoot,
            result.value.resumeSessionId,
            mcpOffer,
          ),
        },
      ],
      log: [`claude code: ${files.length} file(s) changed in worktree`],
    }

    return outcome
  },
}
