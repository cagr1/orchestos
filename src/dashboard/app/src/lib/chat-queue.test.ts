import { expect, test } from 'bun:test'
import { mapSessionToAgent } from '../api/projects'
import {
  cancelQueuedChatMessage,
  discardChatQueue,
  nextQueuedChatMessage,
  type QueuedMessage,
  queueDevSessionMessage,
  readChatQueue,
  retryQueuedChatMessage,
  settleQueuedChatMessage,
  takeQueuedChatMessage,
  writeChatQueue,
} from './chat-queue'

test('Dev continuation queues the source model with the routing effort (USO.44)', () => {
  const source = mapSessionToAgent(
    {
      id: 'source',
      projectId: 'project',
      title: 'Old',
      agent: 'codex',
      mode: 'code',
      lastModel: 'gpt',
      lastEffort: 'high',
      createdAt: '',
      updatedAt: '',
    },
    undefined,
    { agent: 'codex', model: 'default', effort: 'medium' },
  )
  queueDevSessionMessage('new', 'Continue.', source.agent!, source.model, source.effort)
  try {
    expect(readChatQueue('new')).toHaveLength(1)
    expect(readChatQueue('new')[0]).toMatchObject({
      content: 'Continue.',
      cli: 'codex',
      model: 'gpt',
      effort: 'medium',
    })
    expect(readChatQueue('source')).toEqual([])
  } finally {
    discardChatQueue('new')
  }
})

function visualMessage(id: string, onCancel = () => {}): QueuedMessage {
  return {
    id,
    content: `Edit ${id}`,
    attachments: [],
    cli: 'codex',
    model: 'gpt',
    isShellCmd: false,
    context: {
      preview: id,
      selectionId: id,
      attachmentCount: 1,
      prepare: async () => ({ content: id, files: [new File([id], `${id}.png`)] }),
      onQueued: () => {},
      onResult: () => {},
      onCancel,
    },
  }
}

test('a failed visual send keeps its text and capture together in its source thread', async () => {
  const source = 'visual-source'
  const other = 'visual-other'
  const x = visualMessage('x')
  const y = visualMessage('y')
  try {
    writeChatQueue(source, [y])
    settleQueuedChatMessage(source, x, false, false)

    expect(readChatQueue(other)).toEqual([])
    expect(nextQueuedChatMessage(readChatQueue(source))).toBe(y)
    retryQueuedChatMessage(other, x.id)
    expect(nextQueuedChatMessage(readChatQueue(source))).toBe(y)

    retryQueuedChatMessage(source, x.id)
    const retry = nextQueuedChatMessage(readChatQueue(source))
    expect(retry?.content).toBe('Edit x')
    expect(retry?.context).toBe(x.context)
    const prepared = await retry?.context?.prepare()
    expect(await prepared?.files[0]?.text()).toBe('x')
    expect(takeQueuedChatMessage(source, x.id)).toEqual(retry)
    expect(readChatQueue(source)).toEqual([y])
  } finally {
    discardChatQueue(source)
    discardChatQueue(other)
  }
})

test('cancel removes exactly one queued visual send from its owning thread', () => {
  const source = 'visual-cancel'
  const other = 'visual-unrelated'
  const cancelled: string[] = []
  const x = visualMessage('x', () => cancelled.push('x'))
  const y = visualMessage('y', () => cancelled.push('y'))
  try {
    writeChatQueue(source, [x, y])
    cancelQueuedChatMessage(other, x.id)
    expect(cancelled).toEqual([])
    cancelQueuedChatMessage(source, x.id)
    cancelQueuedChatMessage(source, x.id)
    expect(readChatQueue(source)).toEqual([y])
    expect(cancelled).toEqual(['x'])
  } finally {
    discardChatQueue(source)
    discardChatQueue(other)
  }
})
