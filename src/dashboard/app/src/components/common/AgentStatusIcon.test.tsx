import { expect, test } from 'bun:test'
import { agentIndicator, updateUnseenSessions } from './AgentStatusIcon'

test('approval, failure, delegation and work take precedence over unseen completion', () => {
  const runningSessionIds = new Set(['session'])
  const delegatingSessionIds = new Set(['session'])
  const failedSessionIds = new Set(['session'])
  const unseenSessionIds = new Set(['session'])
  const sessions = { runningSessionIds, delegatingSessionIds, failedSessionIds, unseenSessionIds }

  expect(agentIndicator('session', 'waiting_approval', sessions)).toBe('approval')
  expect(agentIndicator('session', 'active', sessions)).toBe('failed')
  failedSessionIds.clear()
  expect(agentIndicator('session', 'active', sessions)).toBe('delegating')
  delegatingSessionIds.clear()
  expect(agentIndicator('session', 'active', sessions)).toBe('working')
  runningSessionIds.clear()
  expect(agentIndicator('session', 'active', sessions)).toBe('done')
  expect(agentIndicator('other', 'completed', sessions)).toBe('idle')
})

test('a session that stops running is unseen until it is opened', () => {
  const stopped = new Set<string>()
  const running = new Set(['background', 'visible', 'still-running'])
  const stillRunning = new Set(['still-running'])
  const unseen = updateUnseenSessions(stopped, running, stillRunning, 'visible')
  expect([...unseen]).toEqual(['background'])
  expect(updateUnseenSessions(unseen, stillRunning, stillRunning, 'visible')).toBe(unseen)
  expect([...updateUnseenSessions(unseen, stillRunning, stillRunning, 'background')]).toEqual([])
})
