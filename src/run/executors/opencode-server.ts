import { randomBytes } from 'node:crypto'
import type { ApprovalAdapter } from '../approvals.ts'
import { cliChildEnv } from '../path-policy.ts'
import { spawnTree, terminateTree } from '../process-tree.ts'
import { AgentIdleError, type AgentIdleOptions, watchAgentIdle } from './agent-idle.ts'
import { AgentRecoveryError, recoverAgentTurn } from './agent-recovery.ts'
import { type OpencodePermission, opencodeApprovalRequest } from './opencode-approval.ts'
import { measureOpencodeUsage } from './opencode-usage.ts'
import { type ExecutorStepEvent, opencodeEventToStep } from './step-event.ts'
import { opencodeTaskCommand } from './task-secret-paths.ts'

interface Part {
  id?: string
  type: string
  text?: string
  name?: string
  time?: { completed?: number }
  state?: {
    status?: string
    input?: Record<string, unknown>
    content?: Array<{ type: string; text?: string }>
    error?: { message?: string }
  }
}

interface SessionMessage {
  id: string
  type: string
  time?: { created?: number; completed?: number }
  content?: Part[]
  finish?: string
  error?: unknown
  cost?: number
  tokens?: { input?: number; output?: number; cache?: { read?: number; write?: number } }
}

function partEvent(part: Part) {
  if (part.type === 'text' || part.type === 'reasoning')
    return { type: part.type, part: { type: part.type, text: part.text } }
  if (part.type === 'tool')
    return {
      type: 'tool_use',
      part: {
        type: 'tool',
        tool: part.name,
        state: {
          status: part.state?.status,
          input: part.state?.input,
          output:
            part.state?.status === 'error'
              ? part.state.error?.message
              : (part.state?.content ?? [])
                  .filter((item) => item.type === 'text')
                  .map((item) => item.text ?? '')
                  .join('\n'),
        },
      },
    }
  return undefined
}

function finishEvent(message: SessionMessage) {
  return {
    type: 'step_finish',
    part: {
      type: 'step-finish',
      reason: message.finish,
      cost: message.cost ?? 0,
      tokens: message.tokens,
    },
  }
}

/** Translate v2 stored messages into the existing NDJSON executor contract. */
export function opencodeMessagesToStream(messages: SessionMessage[]): string {
  return messages
    .filter((message) => message.type === 'assistant')
    .flatMap((message) => [
      ...(message.content ?? []).map(partEvent).filter((event) => event !== undefined),
      ...(message.time?.completed ? [finishEvent(message)] : []),
    ])
    .map((event) => JSON.stringify(event))
    .join('\n')
}

interface ServerProcess {
  pid?: number
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(signal: 'SIGTERM' | 'SIGKILL'): void
}

interface ServerInput {
  env?: Record<string, string>
  binary: string
  cwd: string
  prompt: string
  model?: string
  variant?: string
  idleOptions?: AgentIdleOptions
  approvals: ApprovalAdapter
  onStep?: (event: ExecutorStepEvent) => void
  signal?: AbortSignal
  resetText?: () => void
}

/** Injectable process and HTTP probes: tests never start the real CLI. */
export interface OpencodeServerProbe {
  spawn(binary: string, cwd: string, env: Record<string, string>): ServerProcess
  fetch: (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Promise<Response>
  waitForPoll?(): Promise<void>
}

const defaultProbe: OpencodeServerProbe = {
  spawn: (binary, cwd, env) =>
    spawnTree(
      opencodeTaskCommand([binary, 'serve', '--port', '0', '--hostname', '127.0.0.1'], env),
      {
        cwd,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      },
    ),
  fetch: (...args) => fetch(...args),
}

export async function runOpencodeServer(input: ServerInput, probe = defaultProbe) {
  const password = randomBytes(32).toString('hex')
  const env = { ...(input.env ?? cliChildEnv('opencode')), OPENCODE_SERVER_PASSWORD: password }
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
  const accounted = new Set<string>()
  try {
    const result = await recoverAgentTurn({
      initial: { prompt: input.prompt },
      freshPrompt: () => input.prompt,
      signal: input.signal,
      resetText: input.resetText,
      attempt: ({ prompt, sessionId }) =>
        runServerAttempt({ ...input, prompt }, probe, env, authorization, accounted, sessionId),
    })
    if (result.kind === 'idle')
      throw new AgentRecoveryError(result.usage, undefined, result.sessionId)
    return {
      ...result.value,
      steps: accounted.size,
      sessionId: result.sessionId,
      usage: result.usage,
    }
  } catch (error) {
    if (input.signal?.aborted) throw new Error('OpenCode task cancelled', { cause: error })
    throw error
  }
}

async function runServerAttempt(
  input: ServerInput,
  probe: OpencodeServerProbe,
  env: Record<string, string>,
  authorization: string,
  accounted: Set<string>,
  sessionId?: string,
) {
  const controller = new AbortController()
  const cancel = () => controller.abort(new Error('OpenCode task cancelled'))
  input.signal?.addEventListener('abort', cancel, { once: true })
  if (input.signal?.aborted) cancel()
  const idle = watchAgentIdle(
    () => controller.abort(new AgentIdleError()),
    input.onStep,
    input.idleOptions,
  )
  let proc: ServerProcess | undefined
  let stopped = false
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(controller.signal.reason)
    controller.signal.addEventListener('abort', fail, { once: true })
    if (controller.signal.aborted) fail()
  })
  void aborted.catch(() => {})
  const bounded = <T>(promise: Promise<T>) => Promise.race([promise, aborted])
  const samples: SessionMessage[] = []
  let incomplete = false
  const resuming = sessionId !== undefined
  try {
    controller.signal.throwIfAborted()
    proc = probe.spawn(input.binary, input.cwd, { ...env })
    const exited = proc.exited.then((code) => {
      stopped = true
      if (!controller.signal.aborted)
        controller.abort(new Error(`OpenCode server exited (${code})`))
    })
    void exited.catch((error) => controller.abort(error))
    let resolveAddress!: (address: string) => void
    const address = new Promise<string>((resolve) => {
      resolveAddress = resolve
    })
    const consume = async (stream: ReadableStream<Uint8Array>) => {
      const reader = stream.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer = (buffer + decoder.decode(value, { stream: true })).slice(-8192)
          const match = buffer.match(
            /(?:opencode )?server listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/i,
          )
          if (match) resolveAddress(match[1]!)
          if (stream === proc?.stdout) idle.touch()
        }
      } finally {
        reader.releaseLock()
      }
    }
    void consume(proc.stdout).catch((error) => controller.abort(error))
    void consume(proc.stderr).catch((error) => controller.abort(error))
    const base = await bounded(address)
    const apiBody = async <T>(path: string, body?: unknown): Promise<T> => {
      controller.signal.throwIfAborted()
      const response = await bounded(
        probe.fetch(
          `${base}${path}${path.includes('?') ? '&' : '?'}directory=${encodeURIComponent(input.cwd)}`,
          {
            method: body === undefined ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: controller.signal,
          },
        ),
      )
      if (!response.ok) throw new Error(`OpenCode ${path}: HTTP ${response.status}`)
      return response.status === 204 ? (undefined as T) : (bounded(response.json()) as Promise<T>)
    }
    const api = async <T>(path: string, body?: unknown): Promise<T> =>
      (await apiBody<{ data: T } | undefined>(path, body))?.data as T
    const slash = input.model?.indexOf('/') ?? -1
    const id =
      sessionId ??
      (
        await api<{ id: string }>('/api/session', {
          title: `OrchestOS ${input.approvals.runId}`,
          permissions: [
            { action: '*', resource: '*', effect: 'ask' },
            ...['read', 'glob', 'grep', 'list'].map((action) => ({
              action,
              resource: '*',
              effect: 'allow',
            })),
          ],
          ...(input.model && slash > 0
            ? {
                model: {
                  providerID: input.model.slice(0, slash),
                  id: input.model.slice(slash + 1),
                  ...(input.variant ? { variant: input.variant } : {}),
                },
              }
            : {}),
        })
      )?.id
    if (typeof id !== 'string' || !id) throw new Error('OpenCode returned no session id')
    sessionId = id
    const path = `/api/session/${encodeURIComponent(id)}`
    const measure = (messages: SessionMessage[]) => {
      for (const message of messages) {
        if (message.type !== 'assistant' || !message.time?.completed) continue
        const key = `${id}:${message.id}`
        if (accounted.has(key)) continue
        accounted.add(key)
        samples.push(message)
      }
    }
    const readMessages = async (): Promise<SessionMessage[]> => {
      const messages = new Map<string, SessionMessage>()
      let query = 'order=asc&limit=200'
      while (true) {
        const page = await apiBody<{
          data: SessionMessage[]
          cursor?: { next?: string }
        }>(`${path}/message?${query}`)
        measure(page.data)
        for (const message of page.data) messages.set(message.id, message)
        if (page.data.length < 200) return [...messages.values()]
        if (!page.cursor?.next) throw new Error('OpenCode message page returned no next cursor')
        query = `cursor=${encodeURIComponent(page.cursor.next)}&limit=200`
      }
    }
    // El historial existe antes del nuevo POST. Sus mensajes pueden aportar
    // uso pendiente, pero solo el intento nuevo puede cerrar el turno.
    if (resuming && (await api<{ id: string }>(path))?.id !== id)
      throw new Error(`OpenCode returned a different session for ${path}`)
    const history = resuming ? await readMessages() : []
    const previous = new Set(history.map((message) => message.id))
    await api(`${path}/prompt`, { text: input.prompt })
    const replied = new Set<string>()
    const emitted = new Set<string>()
    let openCommands = new Set<string>()
    let lastSnapshot = ''
    while (true) {
      for (const permission of await api<OpencodePermission[]>('/api/permission/request')) {
        if (permission.sessionID !== id || replied.has(permission.id)) continue
        const decision = await idle.awaitingApproval(() =>
          bounded(input.approvals.requestApproval(opencodeApprovalRequest(permission, input.cwd))),
        )
        // Never send OpenCode's pattern-wide "always", even for an OrchestOS grant.
        await api(`${path}/permission/${encodeURIComponent(permission.id)}/reply`, {
          decision: decision === 'approve' ? 'once' : 'reject',
        })
        replied.add(permission.id)
      }
      const active = await api<Record<string, { type: string }>>('/api/session/active')
      const busy = id in active
      // Read after status: an idle transition must not finalize an older snapshot.
      const history = await readMessages()
      const messages = history.filter((message) => !previous.has(message.id))
      const assistants = messages.filter((message) => message.type === 'assistant')
      incomplete = assistants.some((message) => !message.time?.completed)
      const runningCommands = new Set<string>()
      const snapshot = JSON.stringify(assistants)
      if (lastSnapshot !== snapshot) {
        lastSnapshot = snapshot
        idle.touch()
      }
      const emit = (
        id: string,
        event: ReturnType<typeof partEvent> | ReturnType<typeof finishEvent>,
      ) => {
        if (!event || emitted.has(id)) return
        for (const step of opencodeEventToStep(event)) input.onStep?.(step)
        emitted.add(id)
      }
      for (const message of assistants) {
        for (const [index, part] of (message.content ?? []).entries()) {
          if (
            busy &&
            part.type === 'tool' &&
            part.name === 'bash' &&
            part.state?.status === 'running'
          ) {
            const id = `${message.id}:${part.id ?? index}`
            runningCommands.add(id)
            idle.commandStarted(id)
          }
          if (
            part.type === 'tool' &&
            part.state?.status !== 'completed' &&
            part.state?.status !== 'error'
          )
            continue
          if (
            (part.type === 'text' || part.type === 'reasoning') &&
            !part.time?.completed &&
            !message.time?.completed
          )
            continue
          emit(`${message.id}:${index}`, partEvent(part))
        }
        if (message.time?.completed) emit(`${message.id}:finish`, finishEvent(message))
      }
      for (const id of openCommands) {
        if (!runningCommands.has(id)) idle.commandEnded(id)
      }
      openCommands = runningCommands
      const last = assistants.at(-1)
      // A fresh session is also idle: require a completed assistant message before accepting idle.
      if (!busy && last?.time?.completed) {
        if (last.error || last.finish === 'error')
          throw new Error(`OpenCode task failed: ${JSON.stringify(last.error ?? last.finish)}`)
        const text = assistants
          .flatMap((message) =>
            (message.content ?? [])
              .filter((part) => part.type === 'text' && part.text)
              .map((part) => part.text),
          )
          .join('\n\n')
        return {
          kind: 'done' as const,
          sessionId,
          usage: measureOpencodeUsage(samples),
          value: {
            stdout: opencodeMessagesToStream(messages),
            text,
            timedOut: false,
          },
        }
      }
      await bounded(probe.waitForPoll?.() ?? Bun.sleep(100))
    }
  } catch (error) {
    const usage = measureOpencodeUsage(samples)
    if (usage && incomplete) usage.usagePartial = true
    if (error instanceof AgentIdleError) return { kind: 'idle' as const, sessionId, usage }
    return {
      kind: 'failed' as const,
      error: error instanceof Error ? error : new Error(String(error)),
      usage,
    }
  } finally {
    idle.clear()
    input.signal?.removeEventListener('abort', cancel)
    if (!controller.signal.aborted) controller.abort(new Error('OpenCode task finished'))
    if (proc && !stopped) {
      await terminateTree(proc)
    }
  }
}
