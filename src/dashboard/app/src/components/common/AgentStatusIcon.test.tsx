import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentStatusIcon,
  agentIndicator,
  projectIndicators,
  updateUnseenSessions,
} from './AgentStatusIcon'

test.each([
  ['done', 'Done', 'circle'],
  ['approval', 'Needs approval', 'diamond'],
  ['failed', 'Failed', 'x'],
] as const)(
  '%s retains its accessible name and renders a distinct glyph',
  (indicator, label, glyph) => {
    const html = renderToStaticMarkup(<AgentStatusIcon indicator={indicator} icon={<span />} />)
    expect(html).toContain(`aria-label="${label}"`)
    expect(html).toContain(`lucide-${glyph}`)
  },
)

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

test('project indicators use the highest priority across loaded and background sessions', () => {
  const projects = [{ id: 'visible', agents: [{ id: 'approval', status: 'waiting_approval' }] }]
  const projectIds = new Map([
    ['failure', 'visible'],
    ['delegating', 'background'],
    ['working', 'background'],
    ['done', 'background'],
    ['other', 'other-project'],
  ])
  const sessions = {
    runningSessionIds: new Set(['delegating', 'working']),
    delegatingSessionIds: new Set(['delegating']),
    failedSessionIds: new Set(['failure']),
    unseenSessionIds: new Set(['done', 'other']),
  }
  const indicators = () => projectIndicators(projects, projectIds, sessions)
  expect(indicators().get('visible')).toBe('approval')
  projects[0].agents[0].status = 'active'
  expect(indicators().get('visible')).toBe('failed')
  expect(indicators().get('background')).toBe('delegating')
  sessions.runningSessionIds.delete('delegating')
  expect(indicators().get('background')).toBe('working')
  sessions.runningSessionIds.clear()
  expect(indicators().get('background')).toBe('done')
  expect(indicators().get('other-project')).toBe('done')
  sessions.unseenSessionIds.delete('done')
  expect(indicators().has('background')).toBe(false)
})
