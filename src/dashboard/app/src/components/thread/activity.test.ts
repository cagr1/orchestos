import { describe, expect, test } from 'bun:test'
import type { TimelineStep } from '../../api/chat'
import {
  answerCopyText,
  answerText,
  buildTurnActivity,
  classifyTurnActivity,
  previewShotName,
  summarizeTools,
  toolCategory,
  toolLabel,
  turnOffersOpenDev,
} from './activity'

function step(
  seq: number,
  type: TimelineStep['type'],
  extra: Partial<TimelineStep> = {},
): TimelineStep {
  return {
    seq,
    type,
    tool: null,
    target: null,
    detail: null,
    output: null,
    ok: null,
    exitCode: null,
    added: null,
    removed: null,
    durationMs: null,
    createdAt: '2026-11-13T12:00:00Z',
    ...extra,
  }
}

describe('classifyTurnActivity', () => {
  const live = { pending: true, projectPath: '/repo' }
  const tool = (seq: number, name: string, fields?: Partial<TimelineStep>) =>
    step(seq, 'tool_use', { tool: name, ...fields })

  test.each([
    ['Reading', tool(1, 'Read', { target: '/repo/src/factura.ts' }), 'src/factura.ts'],
    ['Editing', tool(1, 'Edit', { target: './src/factura.ts' }), 'src/factura.ts'],
    ['Running', tool(1, 'Bash', { detail: "/bin/zsh -lc 'bun test'" }), 'bun test'],
    ['Searching', tool(1, 'Grep', { target: 'factura' }), undefined],
    ['Fetching', tool(1, 'WebFetch'), undefined],
    ['Browsing', tool(1, 'mcp__orchestos__preview_navigate'), undefined],
    ['Writing', step(1, 'text', { detail: 'Respuesta' }), undefined],
    ['Working', tool(1, 'Unrecognized'), undefined],
    ['Thinking', step(1, 'text', { detail: ' ' }), undefined],
  ] as const)('%s follows the current step', (verb, event, target) => {
    expect(classifyTurnActivity([event], live)).toEqual({
      verb,
      ...(target === undefined ? {} : { target }),
      extra: 0,
      state: 'active',
    })
  })

  test('uses the latest pending tool by sequence and counts the rest', () => {
    const steps = [
      tool(3, 'Edit', { target: 'src/factura.ts' }),
      tool(1, 'Read', { target: 'src/other.ts' }),
      tool(4, 'Bash', { detail: 'bun test', exitCode: 0, ok: true }),
    ]
    expect(classifyTurnActivity(steps, { ...live, hasLiveText: true })).toEqual({
      verb: 'Editing',
      target: 'src/factura.ts',
      extra: 1,
      state: 'active',
    })
  })

  test('an active failure wins and clears when a later action arrives', () => {
    const steps = [tool(1, 'Read'), tool(2, 'Bash', { detail: 'bun test', exitCode: 1, ok: false })]
    expect(classifyTurnActivity(steps, { ...live, hasLiveText: true })).toEqual({
      verb: 'Failed',
      extra: 0,
      state: 'blocked',
    })
    expect(classifyTurnActivity([...steps, tool(3, 'Edit')], live).verb).toBe('Editing')
  })

  test('a retry notice pauses until a later action arrives', () => {
    const retry = step(2, 'notice', { notice: { kind: 'retrying', message: 'Retrying' } })
    expect(classifyTurnActivity([tool(1, 'Read'), retry], live).verb).toBe('Paused')
    expect(classifyTurnActivity([retry, step(3, 'reasoning')], live).verb).toBe('Thinking')
  })

  test('knowing that another chat edits the project does not look like a failure', () => {
    const steps = [
      tool(1, 'Edit', { ok: true, target: '/repo/a.ts' }),
      step(2, 'notice', { notice: { kind: 'shared-project', message: 'Also editing' } }),
    ]
    expect(classifyTurnActivity(steps, live)).toEqual(classifyTurnActivity(steps.slice(0, 1), live))
  })

  test('a finished turn overrides even pending tools', () => {
    expect(classifyTurnActivity([tool(1, 'Read')], { pending: false })).toEqual({
      verb: 'Worked for',
      extra: 0,
      state: 'finished',
    })
  })

  test('real streamed text replaces the waiting state before a text step is stored', () => {
    const steps = [step(1, 'reasoning')]
    expect(classifyTurnActivity(steps, live).verb).toBe('Thinking')
    expect(classifyTurnActivity(steps, { ...live, hasLiveText: true }).verb).toBe('Writing')
  })

  test('CHAT.3 silence reports only known facts until a response or an error arrives', () => {
    const waiting = step(0, 'notice', {
      notice: {
        kind: 'no-response',
        message: 'Request sent to gpt-test',
        detail: 'no response yet, no error reported by Codex',
      },
    })
    const beat = step(1, 'agent_activity', { detail: '{"openCommands":0,"lastActivity":1}' })
    expect(classifyTurnActivity([waiting, beat], live)).toEqual({
      verb: 'Thinking',
      waiting: 'Request sent to gpt-test — no response yet, no error reported by Codex',
      extra: 0,
      state: 'active',
    })
    expect(classifyTurnActivity([waiting, step(2, 'reasoning')], live).waiting).toBeUndefined()
    expect(classifyTurnActivity([waiting], { ...live, hasLiveText: true }).waiting).toBeUndefined()
    const quota = step(3, 'notice', { notice: { kind: 'quota', message: 'Usage limit reached' } })
    expect(classifyTurnActivity([waiting, quota], live).waiting).toBeUndefined()
  })

  test('heartbeat supplies a running command count and clears it when the adapter does', () => {
    const commands = step(1, 'agent_activity', { detail: '{"openCommands":2,"lastActivity":1}' })
    expect(classifyTurnActivity([commands], live)).toEqual({
      verb: 'Running',
      extra: 1,
      state: 'active',
    })
    expect(classifyTurnActivity([commands, step(2, 'agent_activity')], live).verb).toBe('Thinking')
  })
})

describe('turn activity', () => {
  test('empty reasoning is hidden and does not split a tool group', () => {
    const segments = buildTurnActivity(
      [
        step(1, 'reasoning', { detail: '' }),
        step(2, 'tool_use'),
        step(3, 'reasoning', { detail: null }),
        step(4, 'tool_use'),
        step(5, 'reasoning', { detail: 'Plan' }),
      ],
      { pending: false },
    )
    expect(segments.map((segment) => segment.kind)).toEqual(['tools', 'reasoning'])
    expect(segments[0]?.kind === 'tools' && segments[0].items.length).toBe(2)
  })

  test('copies the full markdown turn when its visible closing follows tool use', () => {
    const report = [
      '# Informe de cierre',
      '',
      '1. Leer el plan',
      '2. Escribir el test',
      '',
      '```ts',
      'const answer = 42',
      '```',
    ].join('\n')
    const closing = 'Dejé la lección propuesta.'
    const content = `${report}\n\n${closing}`
    const steps = [
      step(1, 'text', { detail: report }),
      step(2, 'tool_use'),
      step(3, 'text', { detail: closing }),
    ]
    expect(answerCopyText(content, answerText(content, steps))).toBe(content.trim())
    expect(answerCopyText(content, '')).toBe('')
    expect(answerCopyText('short persisted text', 'longer visible answer')).toBe(
      'longer visible answer',
    )
  })
  test('classifies run_readonly as a command', () => {
    expect(toolCategory('mcp__orchestos__run_readonly')).toBe('commands')
    const [segment] = buildTurnActivity(
      [step(1, 'tool_use', { tool: 'mcp__orchestos__run_readonly' })],
      { pending: false },
    )
    expect(segment?.kind === 'tools' && summarizeTools(segment.summary)).toBe('Ran 1 command')
  })
  test('labels commands from shell wrappers, argv JSON and plain details instead of cwd', () => {
    for (const shell of ['sh', 'zsh', 'bash']) {
      for (const quote of ["'", '"']) {
        expect(
          toolLabel(
            step(1, 'tool_use', {
              tool: 'command',
              target: '/repo',
              detail: `/bin/${shell} -lc ${quote}cat package.json${quote}`,
            }),
          ),
        ).toBe('cat package.json')
      }
    }
    expect(
      toolLabel(
        step(1, 'tool_use', {
          tool: 'mcp__orchestos__run_readonly',
          target: '/repo',
          detail: JSON.stringify({ argv: ['ls', '-1p', 'scripts/'] }),
        }),
      ),
    ).toBe('ls -1p scripts/')
    for (const detail of ['bun test', '{invalid', '{"argv":[1]}']) {
      expect(toolLabel(step(1, 'tool_use', { tool: 'bash', target: '/repo', detail }))).toBe(detail)
    }
  })
  test('labels other tools and commands without details using the fallback order', () => {
    expect(
      toolLabel(step(1, 'tool_use', { tool: 'read', target: 'src/x.ts', detail: 'detail' })),
    ).toBe('src/x.ts')
    expect(toolLabel(step(1, 'tool_use', { tool: 'read', detail: 'detail' }))).toBe('detail')
    expect(toolLabel(step(1, 'tool_use', { tool: 'command', target: '/repo' }))).toBe('/repo')
    expect(toolLabel(step(1, 'tool_use', { tool: 'read' }))).toBe('read')
    expect(toolLabel(step(1, 'tool_use'))).toBe('tool')
  })
  test('removes intermediate texts once in seq order and preserves final text', () => {
    const steps = [
      step(5, 'text', { detail: 'Final answer' }),
      step(3, 'text', { detail: ' Checking… ' }),
      step(1, 'text', { detail: ' Reading… ' }),
      step(4, 'tool_use'),
      step(2, 'tool_use'),
    ]
    expect(answerText('Reading…\nChecking…\nFinal answer\nReading…', steps)).toBe(
      'Final answer\nReading…',
    )
    expect(steps[0]?.seq).toBe(5)
    expect(answerText(' Final answer ', [step(1, 'text'), step(2, 'tool_use')])).toBe(
      'Final answer',
    )
    expect(answerText('Absent intermediate text', steps)).toBe('Absent intermediate text')
  })
  test('only strips an intermediate text that leads the content (qa ACT.1)', () => {
    const steps = [
      step(1, 'text', { detail: 'OK' }),
      step(2, 'tool_use'),
      step(3, 'text', { detail: 'OK: verificado' }),
    ]
    expect(answerText('OK: verificado', steps)).toBe('OK: verificado')
    expect(
      answerText('Voy a leer…\nResultado final', [
        step(1, 'text', { detail: 'Voy a leer…' }),
        step(2, 'tool_use'),
        step(3, 'text', { detail: 'Resultado final' }),
      ]),
    ).toBe('Resultado final')
  })
  test('preserves content intact when there are no tools', () => {
    expect(answerText(' Answer \n', [step(1, 'text', { detail: 'Answer' })])).toBe(' Answer \n')
    expect(answerText(' Answer \n', [])).toBe(' Answer \n')
  })
  test('sorts without mutating, groups consecutive reasoning and tools, interleaves text', () => {
    const steps = [
      step(7, 'text', { detail: 'final' }),
      step(1, 'reasoning', { detail: '**First**', durationMs: 1000 }),
      step(2, 'reasoning', { detail: 'Second', durationMs: 2000 }),
      step(3, 'tool_use', { tool: 'Read' }),
      step(4, 'tool_use', { tool: 'Edit' }),
      step(5, 'text', { detail: 'Checking now' }),
      step(6, 'tool_use', { tool: 'Bash' }),
    ]
    const segments = buildTurnActivity(steps, { pending: false })
    expect(steps[0]?.seq).toBe(7)
    expect(segments.map((segment) => segment.kind)).toEqual(['reasoning', 'tools', 'text', 'tools'])
    expect(segments[0]).toEqual({
      kind: 'reasoning',
      seq: 1,
      text: 'First\n\nSecond',
      durationMs: 3000,
    })
    expect(segments[2]).toEqual({ kind: 'text', seq: 5, text: 'Checking now' })
    expect(segments[1]?.kind === 'tools' && segments[1].items.map((item) => item.seq)).toEqual([
      3, 4,
    ])
  })
  test('omits every text after the last tool, and all text without tools', () => {
    expect(
      buildTurnActivity([step(1, 'text', { detail: 'response' })], { pending: false }),
    ).toEqual([])
    expect(
      buildTurnActivity([step(1, 'tool_use'), step(2, 'text'), step(3, 'text')], {
        pending: false,
      }),
    ).toHaveLength(1)
  })
  test('notice and step_finish produce no segment and do not split groups', () => {
    const segments = buildTurnActivity(
      [
        step(1, 'reasoning', { detail: 'a' }),
        step(2, 'notice'),
        step(3, 'reasoning', { detail: 'b' }),
        step(4, 'tool_use'),
        step(5, 'step_finish'),
        step(6, 'tool_use'),
      ],
      { pending: false },
    )
    expect(segments.map((segment) => segment.kind)).toEqual(['reasoning', 'tools'])
  })
  test('classifies tools ignoring case, sums changes, failures and pending tools', () => {
    const names = [
      'BASH',
      'shell',
      'exec_command',
      'command_run',
      'Edit',
      'WRITE',
      'apply_patch',
      'MultiEdit',
      'Read',
      'FileSearch',
      'grep',
      'glob',
      'web_search',
      'web',
      'fetch',
      'custom',
    ]
    expect(names.map(toolCategory)).toEqual([
      'commands',
      'commands',
      'commands',
      'commands',
      'edits',
      'edits',
      'edits',
      'edits',
      'reads',
      'searches',
      'searches',
      'searches',
      'searches',
      'web',
      'web',
      'other',
    ])
    const steps = names.map((tool, index) =>
      step(index, 'tool_use', {
        tool,
        ok: index === 0 ? false : index === 2 ? null : true,
        exitCode: index === 1 ? 2 : null,
        added: index === 4 ? 9 : null,
        removed: index === 5 ? 2 : null,
      }),
    )
    const [segment] = buildTurnActivity(steps, { pending: true })
    expect(segment?.kind === 'tools' && segment.summary).toEqual({
      commands: 4,
      edits: 4,
      reads: 1,
      searches: 4,
      web: 2,
      other: 1,
      added: 9,
      removed: 2,
      failed: 2,
      running: 1,
    })
    const [finished] = buildTurnActivity(steps, { pending: false })
    expect(finished?.kind === 'tools' && finished.summary.running).toBe(0)
  })
  test('summarizes singulars, plurals and only nonempty categories in order', () => {
    const [segment] = buildTurnActivity([step(1, 'tool_use')], { pending: false })
    if (segment?.kind !== 'tools') throw new Error('Missing tools')
    expect(summarizeTools(segment.summary)).toBe('Used 1 tool')
    expect(
      summarizeTools({ ...segment.summary, commands: 3, edits: 2, reads: 4, searches: 2, web: 1 }),
    ).toBe(
      'Ran 3 commands, edited 2 files, read 4 files, searched 2 times, fetched 1 page, used 1 tool',
    )
    expect(
      summarizeTools({
        ...segment.summary,
        commands: 1,
        edits: 1,
        reads: 1,
        searches: 1,
        web: 2,
        other: 2,
      }),
    ).toBe(
      'Ran 1 command, edited 1 file, read 1 file, searched 1 time, fetched 2 pages, used 2 tools',
    )
  })
})

test('Open in Dev button is offered only by a tool step, for CLI and API turns', () => {
  expect(turnOffersOpenDev()).toBe(false)
  expect(turnOffersOpenDev([step(1, 'text', { detail: 'open_in_dev' })])).toBe(false)
  expect(turnOffersOpenDev([step(1, 'tool_use', { tool: 'create_task' })])).toBe(false)
  for (const tool of ['open_in_dev', 'mcp__orchestos__open_in_dev'])
    expect(turnOffersOpenDev([step(1, 'tool_use', { tool })])).toBe(true)
})

test('Preview tool labels and safe screenshot markers', () => {
  for (const name of [
    'screenshot',
    'console',
    'click',
    'navigate',
    'scroll',
    'evaluate',
    'hover',
    'type',
  ]) {
    for (const prefix of ['', 'mcp__orchestos__']) {
      expect(
        toolLabel(step(1, 'tool_use', { tool: `${prefix}preview_${name}`, detail: '{}' })),
      ).toBe(`Preview ${name}`)
      expect(toolCategory(`${prefix}preview_${name}`)).toBe('web')
    }
  }
  expect(
    toolLabel(step(1, 'tool_use', { tool: 'mcp__other__preview_export', target: 'Report' })),
  ).toBe('Report')
  expect(previewShotName('preview-shot:20261119-143000-001.png')).toBe('20261119-143000-001.png')
  expect(previewShotName('preview-shot:20261119-143000-001.jpg')).toBe('20261119-143000-001.jpg')
  expect(
    previewShotName(JSON.stringify({ content: [{ type: 'text', text: 'preview-shot:shot.png' }] })),
  ).toBe('shot.png')
  for (const output of [
    null,
    '',
    'preview-shot:../secret.png',
    'preview-shot:x.png/secret',
    'preview-shot:x.png.html',
  ])
    expect(previewShotName(output)).toBeNull()
})

test('a block keeps its key when an earlier text block appears', () => {
  const at = '2026-12-13T10:00:00Z'
  const base = {
    tool: null,
    target: null,
    added: null,
    removed: null,
    exitCode: null,
    ok: null,
    output: null,
    durationMs: null,
    createdAt: at,
  }
  const text = { ...base, seq: 1, type: 'text' as const, detail: 'Miro el repo' }
  const reasoning = { ...base, seq: 2, type: 'reasoning' as const, detail: 'Pienso' }
  const tool = { ...base, seq: 3, type: 'tool_use' as const, tool: 'Glob', detail: null }
  const before = buildTurnActivity([text, reasoning], { pending: true })
  const after = buildTurnActivity([text, reasoning, tool], { pending: true })
  expect(before.map((segment) => segment.seq)).toEqual([2])
  expect(after.map((segment) => segment.seq)).toEqual([1, 2, 3])
})
