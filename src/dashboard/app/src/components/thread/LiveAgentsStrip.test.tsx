import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { LiveAgentsStrip, liveAgentLabel } from './LiveAgentsStrip'
import type { PhaseEvent } from './phaseItems'
import type { TaskCardData } from './taskCards'

test('the latest phase supplies the model, label and role color key', () => {
  const executor: PhaseEvent = { phase: 'executor', agent: 'codex', model: 'gpt-6-luna' }
  const reviewer: PhaseEvent = { phase: 'reviewer', agent: 'claude', model: 'opus' }
  expect(liveAgentLabel([executor])).toEqual({ role: 'executor', label: 'Codex · Executor' })
  expect(liveAgentLabel([{ ...executor, level: 'judgment' }])).toEqual({
    role: 'executor_judgment',
    label: 'Codex · Executor',
  })
  expect(liveAgentLabel([executor, reviewer])).toEqual({
    role: 'reviewer',
    label: 'Claude · Reviewer',
  })
  expect(liveAgentLabel([executor, { ...executor, phase: 'checks' }])).toEqual({
    role: null,
    label: 'Checks',
  })
  expect(liveAgentLabel([executor, { ...reviewer, skipped: true }]).role).toBeNull()
})

test('only running tasks with a card in the current thread have a row', () => {
  const tasks = [
    { id: 'active', status: 'running' },
    { id: 'other-thread', status: 'running' },
    { id: 'done', status: 'done' },
    { id: 'paused', status: 'paused' },
    { id: 'failed', status: 'failed' },
  ] as const
  const byTask = new Map<string, TaskCardData>(
    tasks
      .filter(({ id }) => id !== 'other-thread')
      .map(({ id, status }) => [
        id,
        {
          taskId: id,
          anchorId: id,
          description: id,
          reports: [],
          state: status,
          actionKey: id,
          anchorText: '',
          showAnchorText: false,
        },
      ]),
  )
  const render = (items: typeof tasks | (typeof tasks)[number][]) =>
    renderToStaticMarkup(
      <LiveAgentsStrip byTask={byTask} tasks={items} projectId="project" onOpenTask={() => {}} />,
    )
  const html = render(tasks)
  expect(html).toContain('title="active"')
  expect(html.match(/<li>/g)).toHaveLength(1)
  expect(render(tasks.slice(1))).toBe('')
})
