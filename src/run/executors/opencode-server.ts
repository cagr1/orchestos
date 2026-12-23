import { randomBytes } from 'node:crypto'
import { continueAfterDenialPrompt } from '../../prompts/run-text.ts'
import { type ApprovalAdapter, describeRequest } from '../approvals.ts'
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

interface ConfigEntry {
  info?: { permissions?: Array<{ action: string; resource: string; effect: string }> }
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
  /** Sesión de una corrida anterior: se le manda solo la corrección. */
  resume?: { sessionId: string; prompt: string }
}

interface RunState {
  usedApprovalContinuation: boolean
  adopted: boolean
  /** La corrección ya salió hacia la sesión previa. */
  prompted: boolean
  /** El agente produjo texto, razonamiento o herramientas en esta corrida. */
  began: boolean
  /** Mensajes de corridas anteriores (`sesión:mensaje`): ni uso ni pasos. */
  foreign: Set<string>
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
  const recovery: RunState = {
    usedApprovalContinuation: false,
    adopted: false,
    prompted: false,
    began: false,
    foreign: new Set(),
  }
  try {
    const result = await recoverAgentTurn({
      initial: input.resume ? { ...input.resume } : { prompt: input.prompt },
      freshPrompt: () => input.prompt,
      signal: input.signal,
      resetText: input.resetText,
      attempt: ({ prompt, sessionId }) =>
        runServerAttempt(
          { ...input, prompt },
          probe,
          env,
          authorization,
          accounted,
          recovery,
          sessionId,
        ),
    })
    if (result.kind === 'idle')
      throw new AgentRecoveryError(result.usage, undefined, result.sessionId)
    const { pauseReason, ...value } = result.value
    if (pauseReason) throw new AgentRecoveryError(result.usage, pauseReason, result.sessionId)
    return {
      ...value,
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
  recovery: RunState,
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
  const previousRun = resuming && sessionId === input.resume?.sessionId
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
    const apiBody = async <T>(
      path: string,
      body?: unknown,
      missingOk = false,
      method = body === undefined ? 'GET' : 'POST',
    ): Promise<T> => {
      controller.signal.throwIfAborted()
      const response = await bounded(
        probe.fetch(
          `${base}${path}${path.includes('?') ? '&' : '?'}directory=${encodeURIComponent(input.cwd)}`,
          {
            method,
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: controller.signal,
          },
        ),
      )
      if (missingOk && response.status === 404) return undefined as T
      if (!response.ok) throw new Error(`OpenCode ${path}: HTTP ${response.status}`)
      return response.status === 204 ? (undefined as T) : (bounded(response.json()) as Promise<T>)
    }
    const api = async <T>(path: string, body?: unknown): Promise<T> =>
      (await apiBody<{ data: T } | undefined>(path, body))?.data as T
    const slash = input.model?.indexOf('/') ?? -1
    // Las reglas de sesión pisan la configuración: sin repetirlas aquí, el `ask` general anularía las del usuario.
    const userRules = async () =>
      ((await apiBody<ConfigEntry[]>('/api/config', undefined, true)) ?? []).flatMap(
        (entry) => entry.info?.permissions ?? [],
      )
    const permissions = async () => [
      { action: '*', resource: '*', effect: 'ask' },
      ...['read', 'glob', 'grep', 'list'].map((action) => ({
        action,
        resource: '*',
        effect: 'allow',
      })),
      ...(await userRules()),
    ]
    const model =
      input.model && slash > 0
        ? {
            providerID: input.model.slice(0, slash),
            id: input.model.slice(slash + 1),
            ...(input.variant ? { variant: input.variant } : {}),
          }
        : undefined
    const id =
      sessionId ??
      (
        await api<{ id: string }>('/api/session', {
          title: `OrchestOS ${input.approvals.runId}`,
          permissions: await permissions(),
          ...(model ? { model } : {}),
        })
      )?.id
    if (typeof id !== 'string' || !id) throw new Error('OpenCode returned no session id')
    sessionId = id
    const path = `/api/session/${encodeURIComponent(id)}`
    const sessionPath = (session: string) => `/api/session/${encodeURIComponent(session)}`
    const ownership = new Map([[id, true]])
    const descendants = new Set<string>()
    const belongsToTask = async (session: string) => {
      const chain = new Set<string>()
      let current = session
      while (!ownership.has(current) && !chain.has(current)) {
        chain.add(current)
        const response = await apiBody<{ data: { parentID?: string } } | undefined>(
          sessionPath(current),
          undefined,
          true,
        )
        const parent = response?.data?.parentID
        if (typeof parent !== 'string' || !parent) break
        current = parent
      }
      const belongs = ownership.get(current) === true
      for (const member of chain) {
        ownership.set(member, belongs)
        if (belongs) descendants.add(member)
      }
      return belongs
    }
    const discoverDescendants = async () => {
      const queue = [id]
      const visited = new Set(queue)
      for (const parent of queue) {
        const query = new URLSearchParams({ parentID: parent, limit: '200' })
        while (true) {
          const page = await apiBody<{
            data: Array<{ id: string; parentID?: string }>
            cursor?: { next?: string }
          }>(`/api/session?${query}`)
          for (const child of page.data) {
            if (child.parentID !== parent || visited.has(child.id)) continue
            visited.add(child.id)
            queue.push(child.id)
            ownership.set(child.id, true)
            descendants.add(child.id)
          }
          if (!page.cursor?.next) break
          query.set('cursor', page.cursor.next)
        }
      }
    }
    const measure = (session: string, messages: SessionMessage[]) => {
      for (const message of messages) {
        if (message.type !== 'assistant' || !message.time?.completed) continue
        const key = `${session}:${message.id}`
        if (accounted.has(key) || recovery.foreign.has(key)) continue
        accounted.add(key)
        samples.push(message)
      }
    }
    const readMessages = async (session = id, onPage = measure): Promise<SessionMessage[]> => {
      const messages = new Map<string, SessionMessage>()
      let query = 'order=asc&limit=200'
      while (true) {
        const page = await apiBody<{
          data: SessionMessage[]
          cursor?: { next?: string }
        }>(`${sessionPath(session)}/message?${query}`)
        onPage(session, page.data)
        for (const message of page.data) messages.set(message.id, message)
        if (page.data.length < 200) return [...messages.values()]
        if (!page.cursor?.next) throw new Error('OpenCode message page returned no next cursor')
        query = `cursor=${encodeURIComponent(page.cursor.next)}&limit=200`
      }
    }
    const adopting = previousRun && !recovery.adopted
    if (adopting) {
      const found = await apiBody<{ data: { id: string } } | undefined>(path, undefined, true)
      if (!found)
        return {
          kind: 'expired' as const,
          error: new Error(`OpenCode session not found: ${id}`),
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            usd: null,
          },
        }
      if (found.data?.id !== id)
        throw new Error(`OpenCode returned a different session for ${path}`)
      // La sesión guarda sus permisos: una creada con `run --auto` no trae el `ask`.
      await apiBody(path, { permissions: await permissions() }, false, 'PATCH')
      if (model) await apiBody(`${path}/model`, { model })
    } else if (resuming && (await api<{ id: string }>(path))?.id !== id)
      throw new Error(`OpenCode returned a different session for ${path}`)
    // El historial existe antes del nuevo POST. Sus mensajes pueden aportar
    // uso pendiente, pero solo el intento nuevo puede cerrar el turno.
    const disown = (session: string, messages: SessionMessage[]) => {
      for (const message of messages) recovery.foreign.add(`${session}:${message.id}`)
    }
    const history = resuming ? await readMessages(id, adopting ? disown : measure) : []
    if (adopting) {
      await discoverDescendants()
      for (const session of descendants) await readMessages(session, disown)
      recovery.adopted = true
    }
    const previous = new Set(history.map((message) => message.id))
    // Un reintento por inactividad anterior al envío todavía debe la corrección.
    const prompt = (previousRun && !recovery.prompted && input.resume?.prompt) || input.prompt
    if (previousRun) recovery.prompted = true
    await api(`${path}/prompt`, { text: prompt })
    const replied = new Set<string>()
    const emitted = new Set<string>()
    let interruptedMessages: SessionMessage[] = []
    let denial: { request: string; expired: boolean } | undefined
    let openCommands = new Set<string>()
    let lastSnapshot = ''
    while (true) {
      for (const permission of await api<OpencodePermission[]>('/api/permission/request')) {
        const key = `${permission.sessionID}:${permission.id}`
        if (replied.has(key) || !(await belongsToTask(permission.sessionID))) continue
        recovery.began = true
        const request = opencodeApprovalRequest(permission, input.cwd)
        const decision = await idle.awaitingApproval(() =>
          bounded(
            input.approvals.requestApprovalResult?.(request) ??
              input.approvals.requestApproval(request),
          ),
        )
        // Never send OpenCode's pattern-wide "always", even for an OrchestOS grant.
        await api(
          `${sessionPath(permission.sessionID)}/permission/${encodeURIComponent(permission.id)}/reply`,
          {
            decision: decision === 'approve' ? 'once' : 'reject',
          },
        )
        replied.add(key)
        if (permission.sessionID === id && (decision === 'reject' || decision === 'expired'))
          denial = { request: describeRequest(request), expired: decision === 'expired' }
      }
      const active = await api<Record<string, { type: string }>>('/api/session/active')
      const activeTaskSessions = new Set<string>()
      for (const session of Object.keys(active)) {
        if (await belongsToTask(session)) activeTaskSessions.add(session)
      }
      const busy = activeTaskSessions.size > 0
      // Read after status: an idle transition must not finalize an older snapshot.
      const history = await readMessages()
      const messages = history.filter((message) => !previous.has(message.id))
      const assistants = messages.filter((message) => message.type === 'assistant')
      const produced = (messages: SessionMessage[]) =>
        messages.some(
          (message) =>
            message.type === 'assistant' &&
            message.content?.some((part) => part.type === 'tool' || !!part.text),
        )
      // Antes de leer descendientes: si esa lectura falla, el trabajo ya empezó igual.
      recovery.began ||= produced(assistants)
      const last = assistants.at(-1)
      const ready = !busy && !!last?.time?.completed
      const knownDescendants = descendants.size
      // An already finished child might never appear in an active or permission poll.
      if (ready) await discoverDescendants()
      const taskMessages = new Map([[id, assistants]])
      for (const session of descendants)
        taskMessages.set(
          session,
          (await readMessages(session)).filter(
            (message) => !recovery.foreign.has(`${session}:${message.id}`),
          ),
        )
      recovery.began ||= [...taskMessages.values()].some(produced)
      incomplete = [...taskMessages.values()].some((messages) =>
        messages.some((message) => message.type === 'assistant' && !message.time?.completed),
      )
      const runningCommands = new Set<string>()
      const snapshot = JSON.stringify([...taskMessages])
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
      for (const [session, messages] of taskMessages) {
        if (!activeTaskSessions.has(session)) continue
        for (const message of messages) {
          for (const [index, part] of (message.content ?? []).entries()) {
            if (part.type !== 'tool' || part.name !== 'bash' || part.state?.status !== 'running')
              continue
            const key = `${session}:${message.id}:${part.id ?? index}`
            runningCommands.add(key)
            idle.commandStarted(key)
          }
        }
      }
      for (const message of assistants) {
        for (const [index, part] of (message.content ?? []).entries()) {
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
      // Poll status again if discovery found a child after the last active snapshot.
      if (ready && descendants.size === knownDescendants) {
        let pauseReason: string | undefined
        if (last.error || last.finish === 'error') {
          const aborted =
            last.error &&
            typeof last.error === 'object' &&
            'type' in last.error &&
            last.error.type === 'aborted'
          if (!aborted || !denial)
            throw new Error(`OpenCode task failed: ${JSON.stringify(last.error ?? last.finish)}`)
          if (!recovery.usedApprovalContinuation) {
            recovery.usedApprovalContinuation = true
            interruptedMessages = messages
            for (const message of messages) previous.add(message.id)
            const prompt = continueAfterDenialPrompt(denial.request)
            denial = undefined
            input.resetText?.()
            idle.touch()
            await api(`${path}/prompt`, { text: prompt })
            continue
          }
          const request = denial.request.replace(/\s+/g, ' ').trim()
          const summary = request.length > 120 ? `${request.slice(0, 119)}…` : request
          pauseReason = `Aprobación ${denial.expired ? 'expirada' : 'rechazada'}: ${summary}`
        }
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
            stdout: opencodeMessagesToStream([...interruptedMessages, ...messages]),
            text,
            timedOut: false,
            pauseReason,
          },
        }
      }
      await bounded(probe.waitForPoll?.() ?? Bun.sleep(100))
    }
  } catch (error) {
    const usage = measureOpencodeUsage(samples)
    if (usage && incomplete) usage.usagePartial = true
    if (error instanceof AgentIdleError) return { kind: 'idle' as const, sessionId, usage }
    const unusable = previousRun && !recovery.began && !input.signal?.aborted
    return {
      kind: unusable ? ('expired' as const) : ('failed' as const),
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
