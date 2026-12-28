/**
 * G.3.2 — traductores CLI → ExecutorStepEvent. Fixtures tomados de probes en
 * vivo reales (2026-07-27, ver comentarios de step-event.ts), no inventados.
 */

import { describe, expect, it } from 'bun:test'
import {
  claudeEventToStep,
  claudeEventToTextDelta,
  codexEventToStep,
  opencodeEventToStep,
  stepCommand,
} from '../run/executors/step-event.ts'

describe('stepCommand', () => {
  const call = (name: string, input: unknown) => {
    const [step] = claudeEventToStep({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'a', name, input }] },
    })
    if (!step) throw new Error('sin paso')
    return stepCommand(step)
  }
  it('conserva el comando de cualquier lenguaje y oculta secretos', () => {
    for (const command of ['mvn -q test', 'python3 -m pytest', 'cargo test', 'go test ./...'])
      expect(call('Bash', { command })).toBe(command)
    expect(call('Bash', { command: 'API_TOKEN=abcdefghijklmnop1234 make test' })).not.toContain(
      'abcdefghijklmnop1234',
    )
  })
  it('una llamada sin comando no inventa uno', () => {
    expect(call('Read', { file_path: '/a' })).toBeUndefined()
    expect(call('Bash', undefined)).toBeUndefined()
  })
})

describe('claudeEventToTextDelta', () => {
  it('returns the text delta', () => {
    expect(
      claudeEventToTextDelta({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hola' } },
      }),
    ).toBe('hola')
  })
  it.each([
    {
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '' } },
    },
    {
      type: 'stream_event',
      event: { type: 'content_block_start', content_block: { type: 'text' } },
    },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'complete' }] } },
    'garbage',
  ])('ignores non text-delta events', (event) => {
    expect(claudeEventToTextDelta(event)).toBeNull()
  })
})

describe('claudeEventToStep', () => {
  it('USO.105 run_in_terminal keeps the command as its target', () => {
    const [step] = claudeEventToStep({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 't1',
            name: 'mcp__orchestos__run_in_terminal',
            input: { command: 'npx http-server -p 5173' },
          },
        ],
      },
    })
    expect(step?.target).toBe('npx http-server -p 5173')
  })
  it('assistant con bloque thinking → step reasoning', () => {
    expect(
      claudeEventToStep({
        type: 'assistant',
        message: { content: [{ type: 'thinking', thinking: 'plan' }] },
      }),
    ).toEqual([{ type: 'reasoning', label: 'reasoning', detail: 'plan' }])
  })
  it('assistant con bloque de texto → step "text"', () => {
    const steps = claudeEventToStep({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'hola' }] },
    })
    expect(steps).toEqual([{ type: 'text', label: 'text', detail: 'hola' }])
  })

  it('assistant con bloque tool_use → step "tool_use" con input serializado', () => {
    const steps = claudeEventToStep({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] },
    })
    expect(steps).toEqual([{ type: 'tool_use', label: 'Bash', detail: '{"command":"ls"}' }])
  })

  it('user con tool_result → estado y salida del tool, sin inventar exit code', () => {
    const steps = claudeEventToStep({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool-1', is_error: true, content: 'denied' },
        ],
      },
    })
    expect(steps).toEqual([
      { type: 'tool_use', label: 'tool_result', toolUseId: 'tool-1', ok: false, output: 'denied' },
    ])
  })

  it('USO.21 — tool_result MCP con imagen guarda solo el texto, sin base64', () => {
    const image = { type: 'image', source: { type: 'base64', data: 'A'.repeat(9000) } }
    const [withText, onlyImage] = claudeEventToStep({
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: [image, { type: 'text', text: 'preview-shot:a.png' }],
          },
          { type: 'tool_result', tool_use_id: 't2', content: [image] },
        ],
      },
    })
    expect(withText?.output).toBe('preview-shot:a.png')
    expect(onlyImage?.output).toBe('[]')
  })

  it('Edit cuenta líneas añadidas y eliminadas desde old_string/new_string', () => {
    const [step] = claudeEventToStep({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Edit',
            input: { file_path: 'src/a.ts', old_string: 'one\ntwo', new_string: 'one\ntwo\nthree' },
          },
        ],
      },
    })
    expect(step).toMatchObject({ target: 'src/a.ts', added: 3, removed: 2 })
  })

  it('assistant con texto + tool_use en el mismo mensaje → 2 steps', () => {
    const steps = claudeEventToStep({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'voy a listar' },
          { type: 'tool_use', name: 'Bash', input: { command: 'ls' } },
        ],
      },
    })
    expect(steps).toHaveLength(2)
    expect(steps[0]!.type).toBe('text')
    expect(steps[1]!.type).toBe('tool_use')
  })

  it('result → step "step_finish" con costo y tokens', () => {
    const steps = claudeEventToStep({
      type: 'result',
      total_cost_usd: 0.0123,
      usage: { input_tokens: 1234, output_tokens: 567 },
    })
    expect(steps).toEqual([
      {
        type: 'step_finish',
        label: 'step_finish',
        costUsd: 0.0123,
        tokens: { input: 1234, output: 567 },
      },
    ])
  })

  it('evento system/hook_started (ruido de sesión real) → [] sin romper', () => {
    expect(claudeEventToStep({ type: 'system', subtype: 'hook_started' })).toEqual([])
  })

  it('línea no-objeto o null → [] sin throw', () => {
    expect(claudeEventToStep(null)).toEqual([])
    expect(claudeEventToStep('not an object')).toEqual([])
  })
})

describe('opencodeEventToStep', () => {
  it('part reasoning → step reasoning', () => {
    expect(
      opencodeEventToStep({ type: 'reasoning', part: { type: 'reasoning', text: 'plan' } }),
    ).toEqual([{ type: 'reasoning', label: 'reasoning', detail: 'plan' }])
  })
  it('tool_use (bash real) → step "tool_use" con título', () => {
    const steps = opencodeEventToStep({
      type: 'tool_use',
      part: { type: 'tool', tool: 'bash', state: { title: 'ls' } },
    })
    expect(steps).toEqual([{ type: 'tool_use', label: 'bash', detail: 'ls' }])
  })

  it('tool_use conserva target, exit code, resultado y líneas de edición', () => {
    const [step] = opencodeEventToStep({
      type: 'tool_use',
      part: {
        type: 'tool',
        tool: 'edit',
        input: { path: 'src/a.ts', old_string: 'a\nb', new_string: 'a\nb\nc' },
        state: { title: 'edit src/a.ts', status: 'completed', exit_code: 0, output: 'ok' },
      },
    })
    expect(step).toMatchObject({
      target: 'src/a.ts',
      added: 3,
      removed: 2,
      exitCode: 0,
      ok: true,
      output: 'ok',
    })
  })

  it('text → step "text"', () => {
    const steps = opencodeEventToStep({
      type: 'text',
      part: { type: 'text', text: 'I am done.' },
    })
    expect(steps).toEqual([{ type: 'text', label: 'text', detail: 'I am done.' }])
  })

  it('step_finish → step "step_finish" con costo y tokens', () => {
    const steps = opencodeEventToStep({
      type: 'step_finish',
      part: { type: 'step-finish', cost: 0.0041, tokens: { input: 9865, output: 43 } },
    })
    expect(steps).toEqual([
      {
        type: 'step_finish',
        label: 'step_finish',
        costUsd: 0.0041,
        tokens: { input: 9865, output: 43 },
      },
    ])
  })

  it('step_start (sin info mapeable) → []', () => {
    expect(opencodeEventToStep({ type: 'step_start', part: { type: 'step-start' } })).toEqual([])
  })

  it('línea no-objeto o null → [] sin throw', () => {
    expect(opencodeEventToStep(null)).toEqual([])
    expect(opencodeEventToStep(undefined)).toEqual([])
  })
})

describe('codexEventToStep', () => {
  it.each([
    { content: [{ type: 'text', text: 'preview-shot:x.png' }], expected: 'preview-shot:x.png' },
    {
      content: [
        { type: 'image', data: 'image-base64', mimeType: 'image/png' },
        { type: 'text', text: 'preview-shot:x.png' },
        { type: 'text', text: 'captured' },
      ],
      expected: 'preview-shot:x.png\ncaptured',
    },
    {
      content: [{ type: 'image', data: 'image-base64', mimeType: 'image/png' }],
      expected: undefined,
    },
  ])('USO.21: preserves only MCP result text in output (%j)', ({ content, expected }) => {
    const [step] = codexEventToStep({
      type: 'item.completed',
      item: {
        type: 'mcp_tool_call',
        server: 'orchestos',
        tool: 'preview_screenshot',
        status: 'completed',
        result: { content },
      },
    })
    expect(step?.output).toBe(expected)
    if (expected === undefined) expect(step).not.toHaveProperty('output')
  })

  it('item.completed reasoning → step reasoning', () => {
    expect(
      codexEventToStep({ type: 'item.completed', item: { type: 'reasoning', text: 'plan' } }),
    ).toEqual([{ type: 'reasoning', label: 'reasoning', detail: 'plan' }])
  })
  it('item.completed agent_message → step "text"', () => {
    const steps = codexEventToStep({
      type: 'item.completed',
      item: { id: 'item_9', type: 'agent_message', text: 'Creé hello.txt con el contenido `hi`.' },
    })
    expect(steps).toEqual([
      { type: 'text', label: 'text', detail: 'Creé hello.txt con el contenido `hi`.' },
    ])
  })

  it('item.completed command_execution → step "tool_use" con el comando', () => {
    const steps = codexEventToStep({
      type: 'item.completed',
      item: {
        id: 'item_6',
        type: 'command_execution',
        command: "/bin/zsh -lc 'ls -la /private/tmp/codex-probe'",
      },
    })
    expect(steps).toEqual([
      {
        type: 'tool_use',
        label: 'command',
        detail: "/bin/zsh -lc 'ls -la /private/tmp/codex-probe'",
      },
    ])
  })

  it('command_execution conserva exit code y salida para Bash ✓/✕', () => {
    const [step] = codexEventToStep({
      type: 'item.completed',
      item: { type: 'command_execution', command: 'ls', exit_code: 2, aggregated_output: 'nope' },
    })
    expect(step).toMatchObject({ label: 'command', exitCode: 2, ok: false, output: 'nope' })
  })

  it('item.completed file_change → step "tool_use" con los paths', () => {
    const steps = codexEventToStep({
      type: 'item.completed',
      item: {
        id: 'item_8',
        type: 'file_change',
        changes: [{ path: '/private/tmp/codex-probe/hello.txt', kind: 'add' }],
      },
    })
    expect(steps).toEqual([
      {
        type: 'tool_use',
        label: 'file_change',
        detail: '/private/tmp/codex-probe/hello.txt',
        target: '/private/tmp/codex-probe/hello.txt',
      },
    ])
  })

  it('item.completed error → [] (informational, no se muestra como fallo)', () => {
    const steps = codexEventToStep({
      type: 'item.completed',
      item: { id: 'item_0', type: 'error', text: 'Skill descriptions were shortened...' },
    })
    expect(steps).toEqual([])
  })

  it('item.started (no item.completed) → [] — evita filas duplicadas a medio terminar', () => {
    const steps = codexEventToStep({
      type: 'item.started',
      item: { id: 'item_2', type: 'command_execution', command: 'pwd' },
    })
    expect(steps).toEqual([])
  })

  it('turn.completed → step "step_finish" con tokens, sin costo (codex no lo expone)', () => {
    const steps = codexEventToStep({
      type: 'turn.completed',
      usage: { input_tokens: 71345, output_tokens: 533 },
    })
    expect(steps).toEqual([
      { type: 'step_finish', label: 'step_finish', tokens: { input: 71345, output: 533 } },
    ])
  })

  it('thread.started / turn.started (ruido de sesión real) → [] sin romper', () => {
    expect(codexEventToStep({ type: 'thread.started', thread_id: 'abc' })).toEqual([])
    expect(codexEventToStep({ type: 'turn.started' })).toEqual([])
  })

  it('línea no-objeto o null → [] sin throw', () => {
    expect(codexEventToStep(null)).toEqual([])
    expect(codexEventToStep(undefined)).toEqual([])
  })
})
