import { expect, test } from 'bun:test'
import {
  appendChatExchange,
  appendTaskReport,
  createChatSession,
  deleteChatSession,
  getClaudeChatSession,
  getCodexChatThread,
  listChatMessages,
  rewindToUserMessage,
  setClaudeChatSession,
  setCodexChatThread,
} from '../../db/chat-sessions.ts'
import { beginTurn, commitTurnFailure, getTurn } from '../../db/chat-turns.ts'
import { db } from '../../db/sqlite.ts'
import { handleApiChatSessionRewind } from '../handlers/chat-sessions.ts'

test('rewind at the first or middle user removes the chosen suffix and turns and resets CLI state', () => {
  for (const targetIndex of [0, 1]) {
    const session = createChatSession({ agent: 'codex' })
    const turns: string[] = []
    try {
      for (let index = 0; index < 3; index++) {
        const claimed = beginTurn({
          sessionId: session.id,
          projectId: null,
          requestKey: `turn-${index}`,
          inputFingerprint: `turn-${index}`,
          owner: 'test',
        })
        if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
        turns.push(claimed.turn.id)
        commitTurnFailure({
          turnId: claimed.turn.id,
          owner: 'test',
          error: `Answer ${index}`,
          userContent: `Question ${index}`,
        })
      }
      const messages = listChatMessages(session.id)
      appendTaskReport(session.id, 'task-kept', 'Later report')
      setClaudeChatSession(session.id, 'claude-old', 'hash', 6)
      setCodexChatThread(session.id, 'codex-old', 'hash')
      expect(rewindToUserMessage(session.id, messages[targetIndex * 2]!.id)).toEqual({
        content: `Question ${targetIndex}`,
      })
      expect(listChatMessages(session.id)).toEqual(messages.slice(0, targetIndex * 2))
      for (const [index, turnId] of turns.entries()) {
        if (index < targetIndex) expect(getTurn(turnId)).not.toBeNull()
        else expect(getTurn(turnId)).toBeNull()
      }
      expect(getClaudeChatSession(session.id)).toEqual({
        sessionId: null,
        contextHash: null,
        messageCount: null,
      })
      expect(getCodexChatThread(session.id)).toEqual({ threadId: null, contextHash: null })
    } finally {
      deleteChatSession(session.id)
    }
  }
})

test('rewind rejects assistant messages, missing ids and messages from another session without changes', () => {
  const session = createChatSession({ agent: 'codex' })
  const other = createChatSession({ agent: 'codex' })
  try {
    for (const id of [session.id, other.id]) {
      appendChatExchange({ sessionId: id, userContent: 'Question', assistantContent: 'Answer' })
    }
    const messages = listChatMessages(session.id)
    for (const id of [messages[1]!.id, listChatMessages(other.id)[0]!.id, -1]) {
      expect(rewindToUserMessage(session.id, id)).toBeNull()
      expect(listChatMessages(session.id)).toEqual(messages)
    }
  } finally {
    deleteChatSession(session.id)
    deleteChatSession(other.id)
  }
})

test('rewind handler validates scope and missing sessions and rejects even expired nonterminal turns atomically', async () => {
  const call = (id: string, scope = '?project=none', messageId = 1) => {
    const req = new Request(`http://localhost/api/chat/sessions/${id}/rewind${scope}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    })
    return handleApiChatSessionRewind(req, new URL(req.url))
  }
  expect((await call('missing')).status).toBe(404)
  const session = createChatSession({ agent: 'claude' })
  try {
    appendChatExchange({ sessionId: session.id, userContent: 'Keep', assistantContent: 'Answer' })
    const messages = listChatMessages(session.id)
    expect((await call(session.id, '?project=other')).status).toBe(403)
    const claimed = beginTurn({
      sessionId: session.id,
      projectId: null,
      requestKey: 'busy',
      inputFingerprint: 'busy',
      owner: 'test',
    })
    if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
    db.run('UPDATE chat_turns SET owner_expires_at = ? WHERE id = ?', [
      '2000-01-01',
      claimed.turn.id,
    ])
    expect((await call(session.id)).status).toBe(409)
    expect(listChatMessages(session.id)).toHaveLength(2)
    expect(getTurn(claimed.turn.id)).not.toBeNull()
    db.run("UPDATE chat_turns SET status = 'interrupted' WHERE id = ?", [claimed.turn.id])
    expect((await call(session.id, '?project=none', messages[1]!.id)).status).toBe(404)
    expect((await call(session.id, '?project=none', messages[0]!.id)).status).toBe(200)
  } finally {
    deleteChatSession(session.id)
  }
})
