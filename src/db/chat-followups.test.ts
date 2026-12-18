import { expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { insertChatFollowup, listPendingChatFollowups, markChatFollowup } from './chat-followups.ts'
import { createChatSession, deleteChatSession } from './chat-sessions.ts'

it('persists one event per launch and removes delivered events from the pending queue', () => {
  const session = createChatSession({ agent: 'api' })
  try {
    const event = {
      session_id: session.id,
      project_id: null,
      root: '/tasks',
      task_id: 'task',
      launch_id: randomUUID(),
      outcome: 'completed' as const,
      reason: null,
      task_status: 'done',
      evidence: '',
    }
    insertChatFollowup(event)
    insertChatFollowup({ ...event, reason: 'duplicate' })
    const pending = () => listPendingChatFollowups().filter((row) => row.session_id === session.id)
    expect(pending()).toMatchObject([event])
    expect(markChatFollowup(pending()[0]!.id, 'delivered')).toBe(true)
    expect(pending()).toHaveLength(0)
  } finally {
    deleteChatSession(session.id)
  }
})
