import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatMessage, ChatThread, ProjectItem, RunItem, TaskItem } from '../../types/orchestos'
import { LiveAgentsStrip } from './LiveAgentsStrip'
import { TaskCard, TaskRunDiff } from './TaskCard'
import {
  approvalBlocks,
  approvalModeNotice,
  buildTaskCards,
  interleaveReportCards,
  orderedReportCards,
  projectsWithApprovals,
  taskCopyText,
  taskDetail,
  taskName,
  taskWorktreeRelativePath,
  threadsWithApprovals,
} from './taskCards'

function msg(id: string, over: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: 'assistant', content: '', timestamp: '', ...over }
}
const held = (id: string, taskId: string, description = 'Fix lint') =>
  msg(id, {
    taskId,
    taskHeld: true,
    content: 'Plan',
    proposedTask: { id: taskId, description, output: [] },
  })
const report = (id: string, taskId: string, taskReport: ChatMessage['taskReport'], content = 'r') =>
  msg(id, { taskId, taskReport, content })

describe('buildTaskCards', () => {
  const chainedTask = (
    id: string,
    depends_on: string[],
    status: TaskItem['status'] = 'pending',
  ) => ({ id, depends_on, status, description: 'Publish the report' })

  test('una dependencia fallida o retenida bloquea; en marcha solo se espera', () => {
    const messages = [msg('1', { taskId: 't', taskDescription: 'Draft the report' })]
    const render = (status: TaskItem['status']) => {
      const tasks = [
        { ...chainedTask('t', [], status), title: 'Draft the report' },
        chainedTask('t-2', ['t']),
      ]
      const card = buildTaskCards(messages, {}, tasks).byTask.get('t-2')!
      return renderToStaticMarkup(createElement(TaskCard, { card }))
    }
    expect(render('running')).toContain('>Waiting for Draft the report<')
    for (const status of ['failed', 'failed_permanent', 'paused'] as const) {
      expect(render(status)).toContain('>Blocked by Draft the report<')
      expect(render(status)).toContain('text-app-warning')
    }
    const behindHeld = buildTaskCards([held('1', 't')], {}, [
      chainedTask('t', []),
      chainedTask('t-2', ['t']),
    ])
    expect(behindHeld.byTask.get('t-2')?.waitingFor).toEqual({
      name: 'the previous task',
      blocked: true,
    })
  })

  test('el fallo de Git cerrado no muestra la causa cruda; copiar sí la lleva', () => {
    const cause = 'Cannot snapshot working tree: fatal: bad\nhint: run git gc'
    const card = buildTaskCards([
      held('1', 't'),
      report('2', 't', {
        outcome: 'failed',
        provider: 'unknown',
        model: 'unknown',
        diagnosis: { kind: 'unexpected', cause },
      }),
    ]).byTask.get('t')!
    const html = renderToStaticMarkup(createElement(TaskCard, { card }))
    const closed = html.replace(/<details[\s\S]*<\/details>/, '')
    expect(closed).toContain('save a copy of your project.')
    expect(closed).toContain('>Retry<')
    expect(closed).not.toContain('hint:')
    expect(html).not.toContain('unknown/unknown')
    expect(taskCopyText(card)).toBe(`Couldn't save a copy of your project.\n${cause}`)
    const done = { ...card, state: 'done' as const }
    expect(taskCopyText({ ...done, description: 'Do it\nwell' })).toBe('Do it\nwell')
    expect(taskCopyText({ ...done, description: '', title: 'Named' })).toBe('Named')
  })

  test('una tarea encadenada pasa de la cola a la franja y recibe su reporte en el ancla original', () => {
    const messages = [msg('1', { taskId: 't', taskDescription: 'Draft the report' })]
    const second = chainedTask('t-2', ['t'])
    const unrelated = chainedTask('t-3', ['other'])
    const queued = buildTaskCards(messages, {}, [unrelated, second])
    expect([...queued.byTask.keys()]).toEqual(['t', 't-2'])
    expect(queued.byTask.get('t-2')).toMatchObject({
      anchorId: '1',
      description: second.description,
      showAnchorText: false,
      state: 'queued',
    })
    expect(
      orderedReportCards(messages, queued).map(
        (entry) => entry.kind === 'task' && entry.card.taskId,
      ),
    ).toEqual(['t', 't-2'])

    const tasks = [chainedTask('t', [], 'done'), chainedTask('t-2', ['t'], 'running')]
    const running = buildTaskCards(messages, {}, tasks)
    expect(running.byTask.get('t-2')?.state).toBe('running')
    const strip = renderToStaticMarkup(
      createElement(LiveAgentsStrip, {
        byTask: running.byTask,
        tasks,
        projectId: 'project',
        onOpenTask: () => {},
      }),
    )
    expect(strip).toContain('title="Publish the report"')
    expect(strip).not.toContain('title="Draft the report"')

    const reported = [...messages, report('2', 't-2', { outcome: 'done' })]
    const done = buildTaskCards(reported, {}, [chainedTask('t-2', ['t'], 'done')])
    expect(done.byTask.get('t-2')).toMatchObject({
      anchorId: '1',
      actionKey: '2',
      state: 'done',
      reports: [{ messageId: '2' }],
    })
    expect([...done.hidden]).toEqual(['2'])
    expect(orderedReportCards(reported, done)).toHaveLength(2)
  })

  test('solo la primera tarjeta pide aprobación y su acción no cambia el estado de la cola', () => {
    const cards = buildTaskCards([held('1', 't')], {}, [chainedTask('t-2', ['t'])])
    expect(cards.byTask.get('t')?.state).toBe('held')
    const card = cards.byTask.get('t-2')!
    expect(card.state).toBe('queued')
    expect(card.actionKey).not.toBe('1')
    const html = renderToStaticMarkup(createElement(TaskCard, { card }))
    expect(html).toContain('>Queued<')
    expect(html).not.toMatch(/>(?:Approve &amp; Run|Reject|Stop|Resume|Run)</)
    const busy = buildTaskCards([held('1', 't')], { '1': true }, [chainedTask('t-2', ['t'])])
    expect(busy.byTask.get('t-2')?.state).toBe('queued')
  })

  test('held', () => {
    const cards = buildTaskCards([held('1', 't')])
    expect(cards.byTask.get('t')?.state).toBe('held')
    expect(cards.hidden.size).toBe(0)
  })

  test('lanzado sin reporte: el estado sale de la tarea; sin ella, unknown', () => {
    const launched = msg('1', { taskId: 't', taskHeld: false, content: 'Plan' })
    const card = buildTaskCards([launched]).byTask.get('t')!
    expect(card.state).toBe('unknown')
    const html = renderToStaticMarkup(createElement(TaskCard, { card }))
    expect(html).toContain('>Checking…<')
    expect(html).not.toContain('>Stop<')
    expect(html).not.toContain('shimmer')
    const running = buildTaskCards([launched], {}, [chainedTask('t', [], 'running')])
    expect(running.byTask.get('t')?.state).toBe('running')
  })

  test('failed → retry → done: una tarjeta, reportes ocultos', () => {
    const cards = buildTaskCards([
      held('1', 't'),
      report('2', 't', { outcome: 'pending', attempt: 1, maxAttempts: 3 }),
      report('3', 't', { outcome: 'done', provider: 'codex', model: 'luna' }),
    ])
    const card = cards.byTask.get('t')
    expect(card?.anchorId).toBe('1')
    expect(card?.state).toBe('done')
    expect(card?.reports.map((item) => item.state)).toEqual(['failed', 'done'])
    expect(card?.reports[1]?.model).toBe('codex/luna')
    expect([...cards.hidden]).toEqual(['2', '3'])
  })

  test('Retry en curso muestra running', () => {
    const cards = buildTaskCards([held('1', 't'), report('2', 't', { outcome: 'failed' })], {
      '2': true,
    })
    expect(cards.byTask.get('t')?.state).toBe('running')
  })

  test('pending con árbol sucio sigue pending y conserva los archivos', () => {
    const cards = buildTaskCards([
      held('1', 't'),
      report('2', 't', { outcome: 'pending', dirtyFiles: ['a.ts'] }),
    ])
    expect(cards.byTask.get('t')?.state).toBe('pending')
    expect(cards.byTask.get('t')?.reports[0]?.dirtyFiles).toEqual(['a.ts'])
  })

  test('el reporte terminado conserva runId para cargar la evidencia', () => {
    const card = buildTaskCards([
      held('1', 't'),
      report('2', 't', { outcome: 'done', runId: 'run-123' }),
    ]).byTask.get('t')
    expect(card?.reports.at(-1)?.runId).toBe('run-123')
  })

  test('mensaje viejo sin campos nuevos deriva del outcome y del content', () => {
    const failed = buildTaskCards([
      held('1', 't'),
      report('2', 't', { outcome: 'pending' }, '✗ Task `t` failed · attempt 1/3'),
    ])
    expect(failed.byTask.get('t')?.state).toBe('failed')
    const pending = buildTaskCards([held('1', 't'), report('2', 't', { outcome: 'pending' })])
    expect(pending.byTask.get('t')?.state).toBe('pending')
  })

  test('dos tareas intercaladas', () => {
    const cards = buildTaskCards([
      held('1', 'a'),
      held('2', 'b'),
      report('3', 'a', { outcome: 'done' }),
      report('4', 'b', { outcome: 'failed' }),
    ])
    expect(cards.byTask.get('a')?.state).toBe('done')
    expect(cards.byTask.get('b')?.state).toBe('failed')
    expect(cards.byTask.get('a')?.anchorId).toBe('1')
    expect(cards.byTask.get('b')?.anchorId).toBe('2')
    expect([...cards.hidden]).toEqual(['3', '4'])
  })

  test('el texto del ancla no se repite si es la descripción', () => {
    const same = msg('1', {
      taskId: 't',
      taskHeld: true,
      content: ' Fix lint ',
      proposedTask: { id: 't', description: 'Fix lint', output: [] },
    })
    expect(buildTaskCards([same]).byTask.get('t')?.showAnchorText).toBe(false)
    expect(buildTaskCards([held('1', 't')]).byTask.get('t')?.showAnchorText).toBe(true)
  })
})

describe('taskName', () => {
  test('primera línea, sin markdown, cortada con …', () => {
    expect(taskName('## **Fix** the `lint`\nmore')).toBe('Fix the lint')
    const long = taskName('a'.repeat(100))
    expect(long.length).toBe(60)
    expect(long.endsWith('…')).toBe(true)
    expect(taskName('')).toBe('Task')
  })
})

describe('taskDetail', () => {
  test('omite la primera línea cuando es el nombre', () => {
    expect(taskDetail('Fix lint')).toBe('')
    expect(taskDetail('Fix lint\n\nDetails here')).toBe('Details here')
  })

  test('conserva la descripción completa cuando el nombre se trunca', () => {
    const description = `${'a'.repeat(61)}\nmore details`
    expect(taskDetail(description)).toBe(description)
  })
})

describe('taskWorktreeRelativePath', () => {
  test('removes the worktree root and leaves other paths unchanged', () => {
    expect(taskWorktreeRelativePath('/repo/.orchestos/worktrees/erp-7/src/task.ts')).toBe(
      'src/task.ts',
    )
    expect(taskWorktreeRelativePath('src/task.ts')).toBe('src/task.ts')
  })
})

describe('buildTaskCards sin proposedTask (lanzada)', () => {
  const content = 'Plan.\n\n⏸ Created task `u-9`, waiting for your confirmation before it runs.'
  const launched = msg('1', {
    taskId: 'u-9',
    taskHeld: false,
    content,
    heldTask: { taskId: 'u-9', taskDescription: content, actionRequired: '' },
  })
  test('sin descripción conocida: vacía y el texto del orquestador se dibuja sin el id', () => {
    const card = buildTaskCards([launched]).byTask.get('u-9')
    expect(card?.description).toBe('')
    expect(card?.anchorText).toBe('Plan.')
    expect(card?.showAnchorText).toBe(true)
  })
  test('taskDescription da el nombre sin proposedTask', () => {
    const card = buildTaskCards([{ ...launched, taskDescription: 'Add the gate line' }]).byTask.get(
      'u-9',
    )
    expect(card?.description).toBe('Add the gate line')
    expect(card?.showAnchorText).toBe(true)
  })
  test('ancla taskDeleted sin reportes: sin tarjeta y mensaje visible', () => {
    const cards = buildTaskCards([{ ...launched, taskDeleted: true }])
    expect(cards.byTask.has('u-9')).toBe(false)
    expect(cards.hidden.has('1')).toBe(false)
  })
  test('taskDeleted con reportes: la tarjeta sigue', () => {
    const cards = buildTaskCards([
      { ...launched, taskDeleted: true },
      report('2', 'u-9', { outcome: 'failed' }),
    ])
    expect(cards.byTask.get('u-9')?.state).toBe('failed')
    expect(cards.hidden.has('2')).toBe(true)
  })
})

describe('action approvals (ERP.7.1b)', () => {
  test('Chat approval badges combine selected and thread project tasks using sessionId', () => {
    const threads = [
      { id: 'a-chat', projectId: 'a', status: 'active' },
      { id: 'b-chat', projectId: 'b', status: 'active' },
      { id: 'untouched', projectId: 'c', status: 'completed' },
    ] as ChatThread[]
    const task = (sessionId: string, changes: Partial<TaskItem> = {}) =>
      ({ id: 'task', status: 'running', pendingApprovals: 1, sessionId, ...changes }) as TaskItem
    const result = threadsWithApprovals(threads, [
      { projectId: 'a', tasks: [task('a-chat'), task('untouched')] },
      { projectId: 'b', tasks: [task('b-chat')] },
    ])
    expect(result.map((thread) => thread.status)).toEqual([
      'waiting_approval',
      'waiting_approval',
      'completed',
    ])
    expect(threads[0]?.status).toBe('active')
    expect(result[2]).toBe(threads[2])
    for (const changes of [
      { status: 'done' as const },
      { pendingApprovals: 0 },
      { sessionId: null },
    ]) {
      expect(
        threadsWithApprovals(threads, [{ projectId: 'b', tasks: [task('b-chat', changes)] }])[1]
          ?.status,
      ).toBe('active')
    }
    expect(threadsWithApprovals(threads, [])[0]?.status).toBe('active')
  })
  test('keeps request order and full command/cwd/diff, including multiline input', () => {
    const requests = [
      {
        runId: 'r',
        approvalId: 'c',
        kind: 'command' as const,
        detail: { command: 'mkdir a\necho done', cwd: '/project' },
      },
      {
        runId: 'r',
        approvalId: 'e',
        kind: 'edit' as const,
        detail: { files: ['a', 'b'], diff: '-before\n+after' },
      },
    ]
    const blocks = approvalBlocks(requests)
    expect(blocks.map((block) => [block.approvalId, block.label])).toEqual([
      ['c', 'Command'],
      ['e', 'Edit'],
    ])
    expect(blocks[0]?.detail).toEqual(requests[0]!.detail)
    expect(blocks[1]?.detail.diff).toBe('-before\n+after')
    expect(blocks[1]?.files).toEqual(['a', 'b'])
    expect(approvalBlocks([])).toEqual([])
    expect(
      approvalBlocks([{ runId: 'r', approvalId: 'e', kind: 'edit', detail: {} }])[0]?.files,
    ).toEqual([])
  })
  test('marks only matching running sessions in the current project and restores their original status', () => {
    const projects: ProjectItem[] = ['current', 'other'].map((id) => ({
      id,
      name: id,
      filesCount: 0,
      agents: [
        {
          id: 'session',
          name: 'Agent',
          status: 'active',
          duration: '',
          model: 'codex',
          shellCommandsCount: 0,
          filesCount: 0,
        },
        {
          id: 'idle',
          name: 'Idle',
          status: 'idle',
          duration: '',
          model: 'codex',
          shellCommandsCount: 0,
          filesCount: 0,
        },
      ],
    }))
    const task = {
      id: 't',
      status: 'running',
      sessionId: 'session',
      pendingApprovals: 2,
    } as TaskItem
    const waiting = projectsWithApprovals(projects, 'current', [task])
    expect(waiting[0]?.agents[0]?.status).toBe('waiting_approval')
    expect(waiting[0]?.agents[1]?.status).toBe('idle')
    expect(waiting[1]).toBe(projects[1])
    expect(projects[0]?.agents[0]?.status).toBe('active')
    for (const change of [
      { pendingApprovals: 0 },
      { status: 'done' as const },
      { sessionId: null },
    ]) {
      expect(
        projectsWithApprovals(projects, 'current', [{ ...task, ...change }])[0]?.agents[0]?.status,
      ).toBe('active')
    }
  })
})

test('unsupported action approval names the recorded CLI only for a degraded mode', () => {
  expect(
    approvalModeNotice({
      approvalMode: 'full',
      requestedApprovalMode: 'supervised',
      approvalCli: 'Claude Code',
    }),
  ).toBe("Full access: Claude Code can't ask per action yet")
  expect(
    approvalModeNotice({
      approvalMode: 'full',
      requestedApprovalMode: 'auto-edit',
      approvalCli: 'opencode',
    }),
  ).toBe("Full access: opencode can't ask per action yet")
  expect(
    approvalModeNotice({
      approvalMode: 'full',
      requestedApprovalMode: 'full',
      approvalCli: 'Claude Code',
    }),
  ).toBeNull()
  expect(
    approvalModeNotice({
      approvalMode: 'auto-edit',
      requestedApprovalMode: 'auto-edit',
      approvalCli: 'Codex',
    }),
  ).toBeNull()
  expect(approvalModeNotice()).toBeNull()
})

test('task cards absorb system notices and keep the model text', () => {
  const claim = 'Done, the file has been updated.'
  for (const notice of [
    '⏸ Created task `t`, waiting for your approval before it runs (Manual permissions).',
    '⏸ Created task `t`, waiting for your confirmation before it runs.',
    '▶ Run requested for task `t`.',
    '▶ Started task `t`.',
  ]) {
    const card = buildTaskCards([
      msg('1', { taskId: 't', content: `${claim}\n\n${notice}` }),
    ]).byTask.get('t')
    expect(card?.anchorText).toBe(claim)
    expect(card?.showAnchorText).toBe(true)
  }
})

test('task and cut report cards preserve the message order', () => {
  const cutReport = {
    baseHead: null,
    dirty: [],
    dirtyTotal: 0,
    branch: 'main',
    upstream: null,
    ahead: 0,
    behind: 0,
    lock: 'none' as const,
    handoff: null,
  }
  const messages = [
    held('1', 'first'),
    msg('2', { cutReport }),
    held('3', 'second'),
    msg('4', { cutReport }),
  ]
  const cards = orderedReportCards(messages, buildTaskCards(messages))
  expect(cards.map((entry) => (entry.kind === 'cut' ? entry.id : entry.card.anchorId))).toEqual([
    '1',
    '2',
    '3',
    '4',
  ])
  expect(cards.map((entry) => entry.kind)).toEqual(['task', 'cut', 'task', 'cut'])
})

test('cut and task cards stay between their exchange and the next user turn', () => {
  const cutReport = {
    baseHead: null,
    dirty: [],
    dirtyTotal: 0,
    branch: 'main',
    upstream: null,
    ahead: 0,
    behind: 0,
    lock: 'none' as const,
    handoff: null,
  }
  const messages = [
    msg('1', { role: 'user', content: '/cut' }),
    msg('2', { content: 'Wrapped up' }),
    msg('3', { cutReport }),
    msg('4', { role: 'user', content: 'New request' }),
    held('5', 'task'),
    msg('6', { role: 'user', content: 'Another request' }),
    msg('7', { content: 'Another answer' }),
  ]
  const entries = interleaveReportCards(
    [
      { value: 'cut exchange', messageId: '2' },
      { value: 'new exchange', messageId: '5' },
      { value: 'last exchange', messageId: '7' },
      { value: 'live exchange' },
    ],
    messages,
    buildTaskCards(messages),
  )
  expect(entries.map((entry) => (entry.kind === 'exchange' ? entry.value : entry.kind))).toEqual([
    'cut exchange',
    'cut',
    'new exchange',
    'task',
    'last exchange',
    'live exchange',
  ])
})

test('task diff visibility follows codes and keeps the run intact', () => {
  const run = {
    fileDiffs: [{ filePath: 'a.ts', patch: '-old\n+new', additions: 1, deletions: 1 }],
  } as RunItem
  const before = structuredClone(run)
  for (const codes of [false, true, null]) {
    const html = renderToStaticMarkup(createElement(TaskRunDiff, { codes, run }))
    expect(html.includes('data-task-diff')).toBe(codes !== false)
    expect(html.includes('View diff')).toBe(codes !== false)
    expect(html.includes('-old')).toBe(codes !== false)
    expect(run).toEqual(before)
  }
  expect(
    renderToStaticMarkup(
      createElement(TaskRunDiff, { codes: true, run: { fileDiffs: [] } as unknown as RunItem }),
    ),
  ).toBe('')
})
