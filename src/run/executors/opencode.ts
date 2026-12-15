import { check, parseJson, z } from '../../boundary/index.ts'
import { spawnCli, terminateTree } from '../process-tree.ts'
import { whichCli } from './cli-discovery.ts'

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
import { getOpencodeCatalog, hasNativeOpencodeModel } from '../../router/opencode-catalog.ts'
import { cliChildEnv } from '../path-policy.ts'
import { AgentIdleError, pausedForInactivity, watchAgentIdle } from './agent-idle.ts'
import { runOpencodeServer } from './opencode-server.ts'
import { startRunTimers } from './run-timers.ts'
import { type ExecutorStepEvent, opencodeEventToStep } from './step-event.ts'
import { buildCliTaskPrompt } from './task-prompt.ts'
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
function buildOpencodeArgsDisplay(model?: string, variant?: string): string[] {
  const args = ['run', '<contract>', '--format', 'json', '--standalone', OPENCODE_TASK_AUTO_FLAG]
  if (model) args.push('--model', variant ? `${model}#${variant}` : model)
  return args
}

async function supportedVariant(
  model: string | undefined,
  variant: string | undefined,
): Promise<string | undefined> {
  if (!model || !variant) return undefined
  if (!nativeVariantsCache || Date.now() - nativeVariantsCache.loadedAt > 5 * 60_000) {
    try {
      const { readOpencodeModelCatalog } = await import('../../dashboard/chat-cli-models.ts')
      const binary = findOpencodeBinary()
      if (!binary) return undefined
      const models = await readOpencodeModelCatalog(undefined, binary)
      nativeVariantsCache = {
        loadedAt: Date.now(),
        models: new Map(models.map((entry) => [entry.id, entry.efforts ?? []])),
      }
    } catch {
      return undefined
    }
  }
  return nativeVariantsCache.models.get(model)?.includes(variant) ? variant : undefined
}

// -- NDJSON parsing --------------------------------------------------------

const opencodeEventSchema = z.object({ part: z.unknown().optional() }).passthrough()
const opencodePartSchema = z.object({
  type: z.string(),
  cost: z.unknown().optional(),
  tokens: z.unknown().optional(),
})
const tokensSchema = z.object({ input: z.unknown().optional(), output: z.unknown().optional() })
function finiteNumber(value: unknown): number {
  const parsed = check(z.number(), value)
  return parsed.ok ? parsed.data : 0
}

function parseOpencodeStream(stdout: string): {
  usd: number
  inputTokens: number
  outputTokens: number
  steps: number
} {
  let usd = 0
  let inputTokens = 0
  let outputTokens = 0
  let steps = 0
  let sawStepFinish = false
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const evt = parseJson(opencodeEventSchema, trimmed)
    if (!evt.ok) continue
    const part = check(opencodePartSchema, evt.data.part)
    if (part.ok && part.data.type === 'step-finish') {
      sawStepFinish = true
      steps++
      usd += finiteNumber(part.data.cost)
      const tokens = check(tokensSchema, part.data.tokens)
      if (tokens.ok) {
        inputTokens += finiteNumber(tokens.data.input)
        outputTokens += finiteNumber(tokens.data.output)
      }
    }
  }
  if (!sawStepFinish) {
    throw new ExecutorOpencodeError(
      'opencode produced no step-finish event — cost unknown, not reported as $0',
    )
  }
  return { usd, inputTokens, outputTokens, steps }
}

// -- subprocess -------------------------------------------------------------

/**
 * G.3.1 — lee stdout incremental (chunk por chunk del reader, línea por
 * línea del buffer) en vez de `new Response(proc.stdout).text()` de una
 * sola vez. `parseOpencodeStream()` sigue operando sobre el `stdout`
 * acumulado — sin cambio de comportamiento, solo de cómo se lee mientras
 * el proceso corre. G.3.3 — cada línea completa se traduce con
 * `opencodeEventToStep()` y se emite vía `onStep`, mismo criterio que
 * external.ts.
 */
async function runOpencode(
  cwd: string,
  args: string[],
  timeoutMs: number | undefined,
  onStep?: (event: ExecutorStepEvent) => void,
): Promise<{ stdout: string; timedOut: boolean }> {
  const proc = spawnCli([OPENCODE_BINARY, ...args], {
    cwd,
    env: cliChildEnv('opencode'),
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const stderrDone = new Response(proc.stderr).text().catch(() => {})
  let timedOut = false
  const expire = () => {
    timedOut = true
    void terminateTree(proc)
  }
  const roleTimers = timeoutMs === undefined ? undefined : startRunTimers(timeoutMs, expire)
  const idle = roleTimers ? undefined : watchAgentIdle(expire, onStep)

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
      const chunk = decoder.decode(value, { stream: true })
      stdout += chunk
      lineBuffer += chunk
      let nl: number
      while ((nl = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, nl).trim()
        lineBuffer = lineBuffer.slice(nl + 1)
        if (!line || !onStep) continue
        try {
          const evt = JSON.parse(line)
          for (const step of opencodeEventToStep(evt)) onStep(step)
        } catch {
          // línea parcial/corrupta o fallo al mostrar un paso: no aborta la corrida
        }
      }
    }
    await proc.exited
    await stderrDone
    roleTimers?.clear()
    idle?.clear()
  } catch (error) {
    roleTimers?.clear()
    idle?.clear()
    await terminateTree(proc)
    throw error
  } finally {
    roleTimers?.clear()
    idle?.clear()
    reader.releaseLock()
  }

  if (timedOut && idle) throw new AgentIdleError()
  return { stdout, timedOut }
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
  text: string
  inputTokens: number
  outputTokens: number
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
): Promise<OpencodeChatResult> {
  if (!findOpencodeBinary()) {
    throw new ExecutorOpencodeError(opencodeUnavailableMessage(process.env.PATH))
  }

  const opencodeModel = orchestosModelToOpencodeModel(model)
  if (model && !opencodeModel) {
    throw new ExecutorOpencodeError(`OpenCode no reconoce el modelo solicitado: ${model}`)
  }
  const message = [systemPrompt, userMessage].filter(Boolean).join('\n\n')
  const variant = await supportedVariant(opencodeModel, requestedVariant)

  let text = ''
  const onStep = (step: ExecutorStepEvent) => {
    if (step.type === 'text' && step.detail) text += text ? `\n\n${step.detail}` : step.detail
    onChatStep?.(step)
  }

  let stdout: string
  let timedOut: boolean
  try {
    ;({ stdout, timedOut } = await runOpencode(
      cwd,
      buildOpencodeChatArgs(message, opencodeModel, variant),
      timeoutMs,
      onStep,
    ))
  } catch (e: any) {
    if (e instanceof AgentIdleError) throw e
    throw new ExecutorOpencodeError(`failed to spawn opencode: ${e.message}`)
  }

  let parsed: { usd: number; inputTokens: number; outputTokens: number; steps: number }
  try {
    parsed = parseOpencodeStream(stdout)
  } catch (e: any) {
    throw new ExecutorOpencodeError(
      timedOut
        ? `opencode timed out after ${timeoutMs}ms with no parseable output — cost unknown, not reported as $0`
        : e.message,
    )
  }

  return {
    text,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    usd: parsed.usd,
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
    const model = orchestosModelToOpencodeModel(ctx.model)
    if (ctx.model && !model) {
      throw new ExecutorOpencodeError(`OpenCode no reconoce el modelo solicitado: ${ctx.model}`)
    }
    const variant = await supportedVariant(model, ctx.cliEffort)

    let stdout: string
    try {
      ;({ stdout } =
        opts.approvals && opts.approvals.mode !== 'full'
          ? await runOpencodeServer({
              binary: OPENCODE_BINARY,
              cwd: ctx.effectiveRoot,
              prompt,
              model,
              variant,
              approvals: opts.approvals,
              onStep: opts.onStep,
            })
          : await runOpencode(
              ctx.effectiveRoot,
              buildOpencodeArgs(prompt, model, variant),
              undefined,
              opts.onStep,
            ))
    } catch (e: any) {
      if (e instanceof AgentIdleError) return pausedForInactivity(ctx.model)
      throw new ExecutorOpencodeError(`failed to spawn opencode: ${e.message}`)
    }

    let parsed: ReturnType<typeof parseOpencodeStream>
    try {
      parsed = parseOpencodeStream(stdout)
    } catch (error) {
      throw new ExecutorOpencodeError((error as Error).message)
    }
    const files = readWorktreeDiff(ctx.effectiveRoot, ctx.task.output)

    const outcome: ExecutorOutcome = {
      files,
      inputTokens: parsed.inputTokens,
      outputTokens: parsed.outputTokens,
      usd: parsed.usd,
      iterations: parsed.steps,
      costByIteration: [
        {
          label: `opencode (${parsed.steps} step${parsed.steps === 1 ? '' : 's'})`,
          model: ctx.model,
          inputTokens: parsed.inputTokens,
          outputTokens: parsed.outputTokens,
          costUsd: parsed.usd,
          binary: OPENCODE_BINARY,
          args:
            opts.approvals && opts.approvals.mode !== 'full'
              ? ['serve', '--port', '0', '--hostname', '127.0.0.1']
              : buildOpencodeArgsDisplay(model, variant),
        },
      ],
      log: [`opencode: ${files.length} file(s) changed in worktree`],
    }

    return outcome
  },
}
