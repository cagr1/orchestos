import type { ReactNode } from 'react'
import type { ApprovalMode, ChatAttachment } from '../types/orchestos'

export type ComposerMessageContext = {
  selectionId: string
  preview: ReactNode
  attachmentCount: number
  prepare: () => Promise<{ content: string; files: File[] }>
  onQueued: () => void
  onResult: (accepted: boolean, emptyDraft: boolean) => void
  onCancel: () => void
}

export type QueuedMessage = {
  failed?: boolean
  id: string
  content: string
  skillPrompt?: string
  context?: ComposerMessageContext
  attachments: ChatAttachment[]
  cli: string
  model: string
  effort?: string
  isShellCmd: boolean
  approvalMode?: ApprovalMode
}
const queues = new Map<string, QueuedMessage[]>()
const listeners = new Set<() => void>()
const empty: QueuedMessage[] = []
export const readChatQueue = (threadId: string) => queues.get(threadId) ?? empty
export function subscribeChatQueue(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function writeChatQueue(threadId: string, messages: QueuedMessage[]) {
  if (messages.length) queues.set(threadId, messages)
  else queues.delete(threadId)
  for (const listener of listeners) listener()
}
export function nextQueuedChatMessage(messages: QueuedMessage[]) {
  return messages.find((message) => !message.failed || !message.context)
}

export function takeQueuedChatMessage(threadId: string, id: string) {
  const messages = readChatQueue(threadId)
  const message = messages.find((item) => item.id === id)
  if (message)
    writeChatQueue(
      threadId,
      messages.filter((item) => item.id !== id),
    )
  return message
}

export function cancelQueuedChatMessage(threadId: string, id: string) {
  takeQueuedChatMessage(threadId, id)?.context?.onCancel()
}

export function retryQueuedChatMessage(threadId: string, id: string) {
  writeChatQueue(
    threadId,
    readChatQueue(threadId).map((item) =>
      item.id === id && item.failed && item.context ? { ...item, failed: false } : item,
    ),
  )
}

export function settleQueuedChatMessage(
  threadId: string,
  message: QueuedMessage,
  accepted: boolean,
  emptyDraft: boolean,
) {
  const deleted = chatQueueDeleted(threadId)
  const queued = readChatQueue(threadId)
  message.context?.onResult(accepted && !deleted, emptyDraft && !queued.length)
  if (!accepted && !deleted) writeChatQueue(threadId, [{ ...message, failed: true }, ...queued])
}

export function discardChatQueue(threadId: string) {
  deleted.add(threadId)
  for (const item of readChatQueue(threadId)) item.context?.onResult(false, false)
  writeChatQueue(threadId, [])
}

const sending = new Set<string>()
const deleted = new Set<string>()
export const chatQueueSending = (threadId: string) => sending.has(threadId)
export const chatQueueDeleted = (threadId: string) => deleted.has(threadId)
export function lockChatQueue(threadId: string) {
  sending.add(threadId)
}
export function unlockChatQueue(threadId: string) {
  sending.delete(threadId)
}

export function queueDevSessionMessage(
  threadId: string,
  content: string,
  cli: string,
  model: string,
  effort?: string,
) {
  writeChatQueue(threadId, [
    { id: crypto.randomUUID(), content, attachments: [], cli, model, effort, isShellCmd: false },
  ])
}
