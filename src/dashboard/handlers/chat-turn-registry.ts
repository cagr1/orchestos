import { getChatSession } from '../../db/chat-sessions.ts'
import { interruptChatTurn } from '../../db/chat-turns.ts'
import type { ExecutorStepEvent } from '../../run/executors/step-event.ts'

interface ActiveChatTurn {
  turnId: string
  agent?: string
  controller: AbortController
  stopping: boolean
  pendingSubagentIds: Set<string>
}

const activeTurns = new Map<string, ActiveChatTurn>()

export function hasActiveChatTurns(): boolean {
  return activeTurns.size > 0
}

export function interruptActiveChatTurns(): void {
  for (const [sessionId, turn] of activeTurns) {
    interruptChatTurn(turn.turnId)
    turn.controller.abort()
    console.log(`[dashboard] Stopped chat turn: ${getChatSession(sessionId)?.title ?? sessionId}`)
  }
}

export function registerChatTurn(sessionId: string, turnId: string, agent?: string): AbortSignal {
  if (activeTurns.has(sessionId)) throw new Error('Chat session already registered')
  const controller = new AbortController()
  activeTurns.set(sessionId, {
    turnId,
    agent,
    controller,
    stopping: false,
    pendingSubagentIds: new Set(),
  })
  return controller.signal
}

export function isSubagentTool(name: string): boolean {
  return name === 'Agent' || name === 'Task'
}

export function trackChatTurnSubagent(
  sessionId: string,
  turnId: string,
  step: Pick<ExecutorStepEvent, 'type' | 'toolUseId' | 'label'>,
): void {
  if (step.type !== 'tool_use' || !step.toolUseId) return
  const turn = activeTurns.get(sessionId)
  if (turn?.turnId !== turnId || turn.agent !== 'claude') return
  if (step.label === 'tool_result') turn.pendingSubagentIds.delete(step.toolUseId)
  else if (isSubagentTool(step.label)) turn.pendingSubagentIds.add(step.toolUseId)
}

export function isChatTurnDelegating(sessionId: string, turnId: string): boolean {
  const turn = activeTurns.get(sessionId)
  return (
    turn?.turnId === turnId && !turn.controller.signal.aborted && turn.pendingSubagentIds.size > 0
  )
}

export function stopChatTurn(sessionId: string, turnId: string): boolean {
  const turn = activeTurns.get(sessionId)
  if (!turn || turn.turnId !== turnId) return false
  turn.stopping = true
  turn.controller.abort()
  return true
}

/** SES.1 — detiene el turno vivo de la sesión, sea cual sea su id (archivar nunca deja un CLI corriendo). */
export function stopActiveChatTurn(sessionId: string): boolean {
  const turn = activeTurns.get(sessionId)
  return turn ? stopChatTurn(sessionId, turn.turnId) : false
}

/** Deleting a project takes its sessions: their agents stop first, or they keep writing to nothing. */
export function stopProjectChatTurns(projectId: string): void {
  for (const [sessionId, turn] of activeTurns)
    if (getChatSession(sessionId)?.project_id === projectId) stopChatTurn(sessionId, turn.turnId)
}

export function unregisterChatTurn(sessionId: string, turnId: string): void {
  if (activeTurns.get(sessionId)?.turnId === turnId) activeTurns.delete(sessionId)
}

/** Waits for work without abort support (context loading/OCR), without retaining an abort listener. */
export function waitForChatWork<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function activeChatTurnAgents(): Array<string | undefined> {
  return Array.from(activeTurns.values(), (turn) => turn.agent)
}

export function activeChatTurnActivity() {
  return Array.from(activeTurns, ([id, turn]) => ({
    id,
    running: true,
    delegating: isChatTurnDelegating(id, turn.turnId),
  }))
}
