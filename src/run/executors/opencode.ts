import { parseJson, z } from '../../boundary/index.ts'
import { spawnCli, terminateTree } from '../process-tree.ts'
import { whichCli } from './cli-discovery.ts'
import { taskCliEnv } from './task-cli-env.ts'

/**
 * src/run/executors/opencode.ts — G.5
 *
 * Segundo executor "external": delega la tarea completa a `opencode run`
 * (headless, batch) corriendo dentro del worktree del sandbox — mismo
 * contrato `ExecutorEngine` que external.ts (`claude -p`), mismo mecanismo
 * de lectura de diff (`readWorktreeDiff`, extraído a worktree-diff.ts en
 * este bloque para no duplicarlo entre los dos).
 *
 * Contrato real verificado en vivo (2026-07-20, `opencode --help` /
 * `opencode run --help` / probes reales con `--format json`):
 *   - `opencode run "<message>" --format json --standalone --auto` —
 *     `--standalone` usa un servidor privado; `--auto` evita que opencode
 *     pida confirmación interactiva por cada tool call (escribir
 *     archivo, correr comando) y el proceso headless se cuelga esperando
 *     stdin que nunca llega. `--auto` es equivalente a lo que `--allowedTools`
 *     hace para `claude -p` en external.ts: el contrato de OUTPUT en el
 *     prompt sigue siendo la única frontera real (enforceContract() en el
 *     harness), no este flag.
 *   - Sin flag de "system prompt" separado (a diferencia de
 *     `--append-system-prompt` de claude) — todo el contrato + contexto +
 *     skill + user content va en el único argumento `message`.
 *   - `--format json` emite NDJSON incremental, no un solo blob: eventos
 *     `step_start` / `tool_use` / `text` / `step_finish`. El costo y los
 *     tokens NO vienen en un campo final único — cada `step_finish` trae su
 *     propio `part.cost` y `part.tokens`; hay que sumarlos.
 *   - `--model provider/model#variant`: el namespace de opencode NO coincide con el de
 *     OrchestOS. Los ids OpenRouter verificados en models.dev se traducen a
 *     `openrouter/<provider>/<model>`; ids ausentes en ese catálogo omiten
 *     `--model` en vez de fingir soporte.
 */

import { resolveTaskPolicy } from '../../agent-policy/turn-policy.ts'
import {
  ensureOpencodeCatalogLoaded,
  getOpencodeCatalog,
  hasNativeOpencodeModel,
  registerNativeOpencodeModels,
} from '../../router/opencode-catalog.ts'
import { cliChildEnv } from '../path-policy.ts'
import { type AgentIdleOptions, watchAgentIdle } from './agent-idle.ts'
import {
  AgentRecoveryError,
  pausedAfterRecovery,
  recoverAgentTurn,
  recoveryCostEntry,
} from './agent-recovery.ts'
import { runOpencodeServer } from './opencode-server.ts'
import { measureOpencodeUsage } from './opencode-usage.ts'
import { correctionPrompt } from './retry-prompt.ts'
import { startRunTimers } from './run-timers.ts'
import { type ExecutorStepEvent, opencodeEventToStep } from './step-event.ts'
import { buildCliTaskPrompt } from './task-prompt.ts'
import { opencodeTaskCommand } from './task-secret-paths.ts'
import type { ExecutorEngine, ExecutorOutcome } from './types.ts'
import { readWorktreeDiff } from './worktree-diff.ts'

/** UI.8.6 — flag que auto-aprueba toda herramienta en una tarea de opencode; `describePermissions` lo lee de acá. */
export const OPENCODE_TASK_AUTO_FLAG = resolveTaskPolicy({ engine: 'opencode' }).opencodeAutoFlag

export class ExecutorOpencodeError extends Error {}

const OPENCODE_BINARY = 'opencode'
let nativeVariantsCache: { loadedAt: number; models: Map<string, string[]> } | null = null

export function findOpencodeBinary(): string | null {
  return whichCli(OPENCODE_BINARY)
}

export function opencodeUnavailableMessage(pathHint?: string): string {
  const where = pathHint ? ` (PATH searched: ${pathHint})` : ''
  return [
    `opencode binary "${OPENCODE_BINARY}" not found in PATH${where}.`,
    `Install opencode (https://opencode.ai) or use --engine single-shot / --engine agentic / --engine external instead.`,
  ].join(' ')
}

/** Traduce un id OrchestOS solo si models.dev confirma su namespace OpenRouter. */
export function orchestosModelToOpencodeModel(model: string | undefined): string | undefined {
  if (!model) return undefined
  const catalog = getOpencodeCatalog()
  if (catalog?.has(model)) return `openrouter/${model}`
  if (hasNativeOpencodeModel(model)) return model
  return undefined
}

function buildOpencodeArgs(prompt: string, model?: string, variant?: string): string[] {
  const args = ['run', prompt, '--format', 'json', '--standalone', OPENCODE_TASK_AUTO_FLAG]
  if (model) args.push('--model', variant ? `${model}#${variant}` : model)
  return args
}

/** Mismo motivo que buildClaudeArgsDisplay en external.ts — placeholder en vez
 * del prompt real completo (puede tener miles de chars) para "info de proceso". */
function buildOpencodeArgsDisplay(model?: string, variant?: string, sessionId?: string): string[] {
  const args = ['run', '<contract>', '--format', 'json', '--standalone', OPENCODE_TASK_AUTO_FLAG]
  if (model) args.push('--model', variant ? `${model}#${variant}` : model)
  if (sessionId) args.push('--session', sessionId)
  return args
}

async function loadNativeModels(force = false): Promise<Map<string, string[]>> {
  if (!force && nativeVariantsCache && Date.now() - nativeVariantsCache.loadedAt <= 5 * 60_000)
    return nativeVariantsCache.models
  try {
    const { readOpencodeModelCatalog } = await import('../../dashboard/chat-cli-models.ts')
    const binary = findOpencodeBinary()
    if (!binary) return new Map()
    const models = await readOpencodeModelCatalog(undefined, binary)
    registerNativeOpencodeModels(models.map((entry) => entry.id))
    nativeVariantsCache = {
      loadedAt: Date.now(),
      models: new Map(models.map((entry) => [entry.id, entry.efforts ?? []])),
    }
    return nativeVariantsCache.models
  } catch {
    return new Map()
  }
}

/** Una tarea corre en un proceso hijo (`orchestos task run`) que no heredó los catálogos leídos por el dashboard. */
async function resolveOpencodeModel(model: string | undefined): Promise<string | undefined> {
  if (!model) return undefined
  const known = orchestosModelToOpencodeModel(model)
  if (known) return known
  await loadNativeModels(true)
  if (hasNativeOpencodeModel(model)) return model
  await ensureOpencodeCatalogLoaded()
  return orchestosModelToOpencodeModel(model)
}

async function supportedVariant(
  model: string | undefined,
  variant: string | undefined,
): Promise<string | undefined> {
  if (!model || !variant) return undefined
  return (await loadNativeModels()).get(model)?.includes(variant) ? variant : undefined
}

// -- NDJSON parsing --------------------------------------------------------

const opencodeEventSchema = z.object({
  sessionID: z.string().optional().catch(undefined),
  type: z.string().optional(),
  error: z.unknown().optional(),
  part: z
    .object({
      type: z.string().optional(),
      reason: z.string().optional().catch(undefined),
      cost: z.number().optional().catch(undefined),
      tokens: z
        .object({
          input: z.number().optional().catch(undefined),
          output: z.number().optional().catch(undefined),
          cache: z
            .object({
              read: z.number().optional().catch(undefined),
              write: z.number().optional().catch(undefined),
            })
            .optional()
            .catch(undefined),
        })
        .optional()
        .catch(undefined),
    })
    .passthrough()
    .optional()
    .catch(undefined),
})

const reportedErrorSchema = z.object({
  message: z.string().optional().catch(undefined),
  data: z.object({ message: z.string() }).optional().catch(undefined),
})

function reportedErrorText(error: unknown): string | undefined {
  if (!error) return undefined
  const parsed = reportedErrorSchema.safeParse(error)
  return (
    (parsed.success && (parsed.data.message || parsed.data.data?.message)) || JSON.stringify(error)
  )
}

// -- subprocess -------------------------------------------------------------

interface OpenCodeRunOptions {
  task?: boolean
  env?: Record<string, string>
  timeoutMs?: number
  onStep?: (event: ExecutorStepEvent) => void
  idleOptions?: AgentIdleOptions
  signal?: AbortSignal
  resetText?: () => void
  /** Sesión de una corrida anterior: se le manda solo la corrección. */
  resume?: { sessionId: string; prompt: string }
}

/** `run --session` crea la sesión si no existe, y el agente recibiría la corrección sin la tarea. */
async function opencodeSessionExists(
  cwd: string,
  sessionId: string,
  { task, signal, env = cliChildEnv('opencode') }: OpenCodeRunOptions,
): Promise<boolean> {
  const command = [OPENCODE_BINARY, 'session', 'export', sessionId, '--standalone']
  const proc = spawnCli(task ? opencodeTaskCommand(command, env) : command, {
    cwd,
    env,
    stdout: 'ignore',
    stderr: 'ignore',
  })
  let termination: Promise<number> | undefined
  const cancel = () => {
    termination ??= terminateTree(proc)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  // Sin respuesta, la tarea sigue en una sesión nueva en vez de quedarse esperando.
  const timer = setTimeout(cancel, 30_000)
  try {
    return (await proc.exited) === 0
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    await termination
  }
}

async function runOpencodeAttempt(
  cwd: string,
  args: string[],
  {
    task,
    timeoutMs,
    onStep,
    idleOptions,
    signal,
    env = cliChildEnv('opencode'),
  }: OpenCodeRunOptions,
) {
  const command = [OPENCODE_BINARY, ...args]
  const proc = spawnCli(task ? opencodeTaskCommand(command, env) : command, {
    cwd,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const stderrDone = new Response(proc.stderr).text().catch(() => '')
  let termination: Promise<number> | undefined
  const stop = () => {
    termination ??= terminateTree(proc)
    return termination
  }
  const cancel = () => {
    void stop()
  }
  signal?.addEventListener('abort', cancel, { once: true })
  if (signal?.aborted) cancel()
  let timedOut = false
  const expire = () => {
    timedOut = true
    void stop()
  }
  const roleTimers = timeoutMs === undefined ? undefined : startRunTimers(timeoutMs, expire)
  const idle = roleTimers ? undefined : watchAgentIdle(expire, onStep, idleOptions)

  const reader = proc.stdout.getReader()
  const decoder = new TextDecoder()
  const samples: NonNullable<z.infer<typeof opencodeEventSchema>['part']>[] = []
  const text: string[] = []
  let finalText = ''
  let finalMessageId: unknown
  let sessionId: string | undefined
  let reportedError: unknown
  let openStep = false
  let answered = false
  let lineBuffer = ''
  const readLine = (line: string) => {
    if (!line.trim()) return
    const parsed = parseJson(opencodeEventSchema, line)
    if (!parsed.ok) return
    const event = parsed.data
    if (event.sessionID) sessionId ??= event.sessionID
    if (event.type === 'error') {
      reportedError = event.error ?? { message: 'opencode reported an error' }
      answered = false
    }
    if (event.type === 'step_start') {
      openStep = true
      answered = false
    }
    if (event.part?.type === 'step-finish') {
      openStep = false
      answered = event.part.reason === 'stop'
      samples.push(event.part)
    }
    for (const step of opencodeEventToStep(event)) {
      if (step.type === 'text' && step.detail) {
        text.push(step.detail)
        const messageId = event.part?.messageID
        if (messageId && messageId === finalMessageId) finalText += step.detail
        else if (step.detail.trim()) {
          finalText = step.detail
          finalMessageId = messageId
        }
      }
      try {
        onStep?.(step)
      } catch {
        // Un fallo al mostrar un paso no aborta la corrida.
      }
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      roleTimers?.touch()
      idle?.touch()
      lineBuffer += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = lineBuffer.indexOf('\n')) !== -1) {
        readLine(lineBuffer.slice(0, nl))
        lineBuffer = lineBuffer.slice(nl + 1)
      }
    }
    readLine(lineBuffer + decoder.decode())
    const exitCode = await proc.exited
    const stderr = await stderrDone
    const usage = measureOpencodeUsage(samples)
    if (usage && openStep) usage.usagePartial = true
    return {
      sessionId,
      usage,
      text: text.join('\n\n'),
      finalText,
      steps: samples.length,
      idleExpired: timedOut && !!idle,
      timedOut,
      answered,
      exitCode,
      // Con la respuesta final ya dada, un error anterior quedó superado y el código de salida no la invalida.
      failure:
        answered || timedOut
          ? undefined
          : (reportedErrorText(reportedError) ??
            (exitCode === 0
              ? undefined
              : `opencode exited with code ${exitCode} before finishing${stderr.trim() ? `: ${stderr.trim().slice(-2000)}` : ''}`)),
      failureDetail: [reportedError && JSON.stringify(reportedError), stderr]
        .filter(Boolean)
        .join('\n'),
    }
  } catch (error) {
    await stop()
    throw error
  } finally {
    roleTimers?.clear()
    idle?.clear()
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
    await termination
  }
}

async function runOpencode(
  cwd: string,
  prompt: string,
  buildArgs: (text: string) => string[],
  options: OpenCodeRunOptions,
) {
  let steps = 0
  const { resume } = options
  let checked = false
  let began = false
  const onStep = (step: ExecutorStepEvent) => {
    if (step.type === 'tool_use' || step.type === 'text' || step.type === 'reasoning') began = true
    options.onStep?.(step)
  }
  const result = await recoverAgentTurn({
    initial: resume ? { ...resume } : { prompt },
    freshPrompt: () => prompt,
    signal: options.signal,
    resetText: options.resetText,
    async attempt({ prompt: text, sessionId }) {
      const args = buildArgs(text)
      if (sessionId) args.push('--session', sessionId)
      const previous = !!resume && sessionId === resume.sessionId
      let ran: Awaited<ReturnType<typeof runOpencodeAttempt>>
      try {
        if (previous && !checked) {
          if (!(await opencodeSessionExists(cwd, resume.sessionId, options)))
            return {
              kind: 'expired',
              error: new ExecutorOpencodeError(`opencode session not found: ${sessionId}`),
              usage: {
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                usd: null,
              },
            }
          checked = true
          options.signal?.throwIfAborted()
        }
        ran = await runOpencodeAttempt(cwd, args, { ...options, onStep })
      } catch (error) {
        options.signal?.throwIfAborted()
        const failure = new ExecutorOpencodeError(
          `failed to spawn opencode: ${(error as Error).message}`,
        )
        if (previous && !began) return { kind: 'expired', error: failure }
        throw failure
      }
      const { usage, idleExpired, timedOut, answered, exitCode, failure, failureDetail } = ran
      steps += ran.steps
      if (idleExpired) return { kind: 'idle', sessionId: ran.sessionId, usage }
      if (
        sessionId &&
        !ran.steps &&
        exitCode !== 0 &&
        /\bsession\b[^\n]*(?:not found|does not exist|expired)\b/i.test(failureDetail)
      ) {
        return { kind: 'expired', error: new ExecutorOpencodeError(failureDetail), usage }
      }
      if (previous && !began && !answered && (exitCode !== 0 || !ran.steps))
        return {
          kind: 'expired',
          error: new ExecutorOpencodeError(
            failureDetail || 'opencode could not resume the session',
          ),
          usage,
        }
      if (failure) return { kind: 'failed', error: new ExecutorOpencodeError(failure), usage }
      if (!ran.steps) {
        const message = timedOut
          ? `opencode timed out after ${options.timeoutMs}ms with no parseable output`
          : 'opencode produced no step-finish event'
        return {
          kind: 'failed',
          error: new ExecutorOpencodeError(`${message} — cost unknown, not reported as $0`),
        }
      }
      return { kind: 'done', sessionId: ran.sessionId, usage, value: ran }
    },
  })
  if (result.kind === 'idle')
    throw new AgentRecoveryError(result.usage, undefined, result.sessionId)
  return {
    text: result.value.text,
    finalText: result.value.finalText,
    steps,
    sessionId: result.sessionId,
    usage: result.usage,
  }
}

// -- chat (CC.1-D1, 2026-08-19) -----------------------------------------------
//
// Mismo motivo que `runCodexChat` en codex.ts: CC.1 bloqueaba `agent:
// opencode` en el chat entero por no tener, en ese momento, un control de
// solo-lectura verificado. Sí existe: `opencode agent list` muestra un
// agente built-in `plan` cuya policy tiene `{permission:"edit", pattern:"*",
// action:"deny"}` — un permiso real del propio binario, no un texto en el
// prompt. `--agent plan` en vez de `--auto` (que el comentario de arriba ya
// marca como "dangerous": auto-aprueba TODO lo no denegado explícitamente,
// lo opuesto de lo que quiere el chat).
interface OpencodeChatResult {
  finalText?: string
  text: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usagePartial?: boolean
  usd: number
  model: string
}

export function buildOpencodeChatArgs(message: string, model?: string, variant?: string): string[] {
  const args = ['run', message, '--format', 'json', '--standalone', '--agent', 'plan']
  if (model) args.push('--model', variant ? `${model}#${variant}` : model)
  return args
}

export async function runOpencodeChat(
  cwd: string,
  systemPrompt: string,
  userMessage: string,
  timeoutMs: number | undefined,
  model?: string,
  requestedVariant?: string,
  onChatStep?: (event: ExecutorStepEvent) => void,
  recovery?: Pick<OpenCodeRunOptions, 'idleOptions' | 'resetText' | 'signal'>,
): Promise<OpencodeChatResult> {
  if (!findOpencodeBinary()) {
    throw new ExecutorOpencodeError(opencodeUnavailableMessage(process.env.PATH))
  }

  const opencodeModel = await resolveOpencodeModel(model)
  if (model && !opencodeModel) {
    throw new ExecutorOpencodeError(`OpenCode no reconoce el modelo solicitado: ${model}`)
  }
  const message = [systemPrompt, userMessage].filter(Boolean).join('\n\n')
  const variant = await supportedVariant(opencodeModel, requestedVariant)

  const result = await runOpencode(
    cwd,
    message,
    (text) => buildOpencodeChatArgs(text, opencodeModel, variant),
    { ...recovery, timeoutMs, onStep: onChatStep },
  )
  return {
    ...result.usage,
    text: result.text,
    finalText: result.finalText,
    usd: result.usage.usd ?? 0,
    model: model ?? 'opencode (cli default model)',
  }
}

// -- engine -------------------------------------------------------------------

export const opencodeEngine: ExecutorEngine = {
  async run(ctx, opts) {
    if (!findOpencodeBinary()) {
      throw new ExecutorOpencodeError(opencodeUnavailableMessage(process.env.PATH))
    }

    if (!ctx.worktree) {
      throw new ExecutorOpencodeError(
        'opencode engine requires worktree sandbox mode — refusing to run an uncontrolled external process against the real project directory',
      )
    }

    const prompt = buildCliTaskPrompt(ctx, resolveTaskPolicy({ engine: 'opencode' }))
    const model = await resolveOpencodeModel(ctx.model)
    if (ctx.model && !model) {
      throw new ExecutorOpencodeError(`OpenCode no reconoce el modelo solicitado: ${ctx.model}`)
    }
    const variant = await supportedVariant(model, ctx.cliEffort)
    const resumeSessionId = ctx.task.resume?.session_id

    const options = {
      resume: resumeSessionId
        ? { sessionId: resumeSessionId, prompt: correctionPrompt(ctx.task) }
        : undefined,
      onStep: opts.onStep,
      idleOptions: opts.idleOptions,
      signal: opts.signal,
      env: taskCliEnv('opencode', ctx.effectiveRoot),
    }
    const approvals = opts.approvals?.mode === 'full' ? undefined : opts.approvals
    let completed: Omit<Awaited<ReturnType<typeof runOpencode>>, 'finalText'>
    try {
      completed = approvals
        ? await runOpencodeServer({
            ...options,
            binary: OPENCODE_BINARY,
            cwd: ctx.effectiveRoot,
            prompt,
            model,
            variant,
            approvals,
          })
        : await runOpencode(
            ctx.effectiveRoot,
            prompt,
            (text) => buildOpencodeArgs(text, model, variant),
            { ...options, task: true },
          )
    } catch (error) {
      if (error instanceof AgentRecoveryError)
        return pausedAfterRecovery(ctx.model, error.sessionId, error.usage, error.message)
      throw error
    }
    const files = readWorktreeDiff(ctx.effectiveRoot, ctx.task.output)
    const { text, steps, sessionId, usage } = completed

    const outcome: ExecutorOutcome = {
      files,
      ...usage,
      usd: usage.usd ?? 0,
      cliSessionId: sessionId,
      finalText: text || undefined,
      iterations: steps,
      costByIteration: [
        {
          ...recoveryCostEntry(
            `opencode (${steps} step${steps === 1 ? '' : 's'})`,
            ctx.model,
            usage,
          ),
          binary: OPENCODE_BINARY,
          args: approvals
            ? ['serve', '--port', '0', '--hostname', '127.0.0.1']
            : buildOpencodeArgsDisplay(
                model,
                variant,
                sessionId === resumeSessionId ? resumeSessionId : undefined,
              ),
        },
      ],
      log: [`opencode: ${files.length} file(s) changed in worktree`],
    }

    return outcome
  },
}
