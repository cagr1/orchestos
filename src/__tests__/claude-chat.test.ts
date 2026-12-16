/**
 * CC.1 (Mes 29, 2026-08-16) — `runClaudeChat()`, el camino de chat vía Claude
 * Code CLI para `executor_mode: cli-claude`. Reporte real de User: elegir
 * "Claude" en Settings no cambiaba nada en el chat (seguía yendo por la API de
 * OpenRouter) — verificado en código que `handlers/chat.ts` nunca consultaba
 * `executor_mode` para la respuesta conversacional, solo para la tarea que el
 * chat auto-crea en segundo plano.
 *
 * Mismo patrón de mock que external-engine.test.ts (Bun.spawn/Bun.which
 * overrideados, sin depender del binario real ni de red).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { realpathSync } from 'node:fs'
import { recoveryUsageFor } from '../run/executors/agent-recovery.ts'
import { _resetCliCapabilityCache } from '../run/executors/cli-registry.ts'
import {
  buildClaudeChatArgs,
  CLAUDE_CHAT_BOUNDARY_FLAGS,
  ExecutorExternalError,
  runClaudeChat,
} from '../run/executors/external.ts'
import { claudeEventToReadPaths } from '../run/executors/step-event.ts'
import {
  cliRecoveryProcess,
  idleTestClock,
  spawnRecoveryProcesses,
} from './fixtures/cli-recovery.ts'

const originalWhich = Bun.which
const originalSpawnSync = Bun.spawnSync
beforeEach(() => {
  _resetCliCapabilityCache()
  ;(Bun as any).which = (_bin: string) => process.execPath
  ;(Bun as any).spawnSync = () => ({ exitCode: 0, stdout: Buffer.from('  --restricted  mode') })
})
afterEach(() => {
  Bun.which = originalWhich
  Bun.spawn = originalSpawn
  Bun.spawnSync = originalSpawnSync
})

const originalSpawn = Bun.spawn

interface MockProc {
  stdin: { write(_s: string): void; end(): void }
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(_signal: string): void
}

function makeMockProc(stdoutText: string): MockProc {
  const encoder = new TextEncoder()
  const stdoutStream = new ReadableStream<Uint8Array>({
    start(controller) {
      queueMicrotask(() => {
        controller.enqueue(encoder.encode(stdoutText))
        controller.close()
      })
    },
  })
  const stderrStream = new ReadableStream<Uint8Array>({
    start(c) {
      c.close()
    },
  })
  let resolveExit!: (n: number) => void
  const exited = new Promise<number>((r) => {
    resolveExit = r
  })
  queueMicrotask(() => resolveExit(0))
  return {
    stdin: { write(_s) {}, end() {} },
    stdout: stdoutStream,
    stderr: stderrStream,
    exited,
    kill(_signal) {},
  }
}

interface MockSpawnCall {
  cmd: string[]
  cwd: string
}
let spawnCalls: MockSpawnCall[] = []

function overrideBunSpawn(proc: MockProc) {
  spawnCalls = []
  Bun.spawn = ((cmd: string[], opts?: { cwd?: string }) => {
    spawnCalls.push({ cmd: cmd.slice(), cwd: opts?.cwd ?? '' })
    return proc as unknown as ReturnType<typeof Bun.spawn>
  }) as typeof Bun.spawn
}

function streamOf(...events: object[]): string {
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`
}

const assistantText = (text: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text }] },
})

const resultEvent = (fields: Record<string, unknown>) => ({ type: 'result', ...fields })

describe('runClaudeChat (CC.1)', () => {
  it.each([
    'resume',
    'restart',
    'pause',
    'cancel',
    'expired',
    'expired-then-idle',
    'failed',
  ] as const)('NORTE.2.6b.1: Claude chat %s after an idle attempt', async (mode) => {
    const clock = idleTestClock()
    const controller = new AbortController()
    const first = cliRecoveryProcess(
      mode === 'restart'
        ? ''
        : streamOf(
            { type: 'system', session_id: 'native-chat' },
            {
              ...assistantText('discarded'),
              message: {
                ...assistantText('discarded').message,
                id: 'first',
                usage: { input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 5 },
              },
            },
          ),
      true,
    )
    const third =
      mode === 'expired-then-idle'
        ? cliRecoveryProcess('', true)
        : cliRecoveryProcess(
            streamOf(
              assistantText('finished'),
              resultEvent({
                session_id: 'new-chat',
                total_cost_usd: 0.4,
                usage: { input_tokens: 7, cache_read_input_tokens: 11, output_tokens: 13 },
              }),
            ),
          )
    const expired = mode.startsWith('expired')
    const second =
      mode === 'pause'
        ? cliRecoveryProcess('', true)
        : mode === 'failed'
          ? cliRecoveryProcess(
              streamOf(
                resultEvent({
                  is_error: true,
                  result: 'network disconnected',
                  total_cost_usd: 0.2,
                  usage: { input_tokens: 7, cache_read_input_tokens: 11, output_tokens: 13 },
                }),
              ),
            )
          : expired
            ? cliRecoveryProcess(
                streamOf(
                  resultEvent({
                    is_error: true,
                    errors: ['No conversation found with session ID: native-chat'],
                    total_cost_usd: 0.1,
                    usage: { input_tokens: 17, output_tokens: 19 },
                  }),
                ),
              )
            : third
    const calls = spawnRecoveryProcesses(
      first,
      ...(mode === 'cancel' ? [] : [second]),
      ...(expired ? [third] : []),
    )
    let liveText = ''
    const steps: string[] = []
    const turn = runClaudeChat(
      '/tmp/p',
      'system',
      'original message',
      undefined,
      undefined,
      undefined,
      (step) => {
        if (step.type === 'text' && step.detail) {
          liveText += step.detail
          steps.push(step.detail)
        }
      },
      undefined,
      undefined,
      undefined,
      undefined,
      controller.signal,
      false,
      false,
      [],
      undefined,
      undefined,
      {
        idleOptions: clock.idleOptions,
        freshPrompt: () => 'earlier chat\noriginal message',
        resetText: () => {
          liveText = ''
        },
      },
    ).catch((error: unknown) => error)
    await first.ready
    clock.expire()
    if (mode === 'cancel') {
      controller.abort()
      expect(await turn).toBeInstanceOf(Error)
      expect(calls).toHaveLength(1)
      expect(first.signals).toEqual(['SIGTERM'])
      return
    }
    await second.ready
    if (mode === 'pause') clock.expire()
    if (mode === 'expired-then-idle') {
      await third.ready
      clock.expire()
    }
    const value = await turn
    expect(first.signals).toEqual(['SIGTERM'])
    expect(calls).toHaveLength(expired ? 3 : 2)
    if (mode === 'restart') {
      expect(calls[1]?.args).toEqual(calls[0]?.args)
      expect(second.prompt()).toBe('original message')
    } else {
      expect(calls[1]?.args).toContain('--resume')
      expect(calls[1]?.args).toContain('native-chat')
      expect(second.prompt()).toBe('Continúa donde quedaste.')
      expect(steps).toContain('discarded')
    }
    if (expired) {
      expect(calls[2]?.args).not.toContain('--resume')
      expect(third.prompt()).toBe('earlier chat\noriginal message')
    }
    if (mode === 'pause' || mode === 'expired-then-idle') {
      expect(value).toMatchObject({
        notice: { message: 'No agent activity for 5 min (2 attempts)' },
        usage: {
          inputTokens: expired ? 19 : 2,
          outputTokens: expired ? 24 : 5,
          cacheReadTokens: 3,
          usd: expired ? 0.1 : null,
          usagePartial: true,
        },
      })
    } else if (mode === 'failed') {
      expect(value).toBeInstanceOf(Error)
      expect(recoveryUsageFor(value)).toMatchObject({
        inputTokens: 9,
        outputTokens: 18,
        cacheReadTokens: 14,
        usd: 0.2,
        usagePartial: true,
      })
    } else {
      expect(value).toMatchObject({
        text: 'finished',
        usd: expired ? 0.5 : 0.4,
        inputTokens: expired ? 26 : mode === 'resume' ? 9 : 7,
        outputTokens: expired ? 37 : mode === 'resume' ? 18 : 13,
        cacheReadTokens: mode === 'restart' ? 11 : 14,
        usagePartial: true,
      })
      expect(liveText).toBe('finished')
    }
  })

  for (const ignoresTerm of [false, true])
    it(`Stop sends SIGTERM${ignoresTerm ? ' then SIGKILL after 2s' : ''}`, async () => {
      const signals: string[] = []
      let stream!: ReadableStreamDefaultController<Uint8Array>
      let finish!: (code: number) => void
      const controller = new AbortController()
      const startedAt: number[] = []
      const proc: MockProc = {
        stdin: {
          write() {},
          end() {
            queueMicrotask(() => controller.abort())
          },
        },
        stdout: new ReadableStream({
          start(c) {
            stream = c
          },
        }),
        stderr: new ReadableStream({
          start(c) {
            c.close()
          },
        }),
        exited: new Promise((resolve) => {
          finish = resolve
        }),
        kill(signal) {
          signals.push(signal)
          startedAt.push(Date.now())
          if (signal === 'SIGKILL' || !ignoresTerm) {
            stream.close()
            finish(1)
          }
        },
      }
      overrideBunSpawn(proc)
      const rescue = setTimeout(() => {
        stream.close()
        finish(1)
      }, 3500)
      try {
        await expect(
          runClaudeChat(
            '/tmp',
            'rules',
            'question',
            10_000,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            controller.signal,
          ),
        ).rejects.toThrow()
      } finally {
        clearTimeout(rescue)
      }
      expect(signals).toEqual(ignoresTerm ? ['SIGTERM', 'SIGKILL'] : ['SIGTERM'])
      if (ignoresTerm) expect(startedAt[1]! - startedAt[0]!).toBeGreaterThanOrEqual(1900)
    })

  it('rechaza el binario viejo antes del spawn de conversación', async () => {
    ;(Bun as any).spawnSync = () => ({ exitCode: 0, stdout: Buffer.from('  --settings') })
    overrideBunSpawn(makeMockProc(''))
    await expect(runClaudeChat('/tmp/p', 'sys', 'msg', 5000)).rejects.toThrow('--restricted')
    expect(spawnCalls).toHaveLength(0)
  })

  it('ejecuta la ruta canónica comprobada aunque PATH cambie durante la sonda', async () => {
    let checked = ''
    ;(Bun as any).spawnSync = (cmd: string[]) => {
      // R.9: la provisión también llama `git rev-parse`; solo cuenta la sonda de Claude.
      if (cmd[0] === 'git') return { exitCode: 1, stdout: Buffer.from('') }
      checked = cmd[0]!
      ;(Bun as any).which = () => '/otro/claude'
      return { exitCode: 0, stdout: Buffer.from('  --restricted  mode') }
    }
    overrideBunSpawn(makeMockProc(streamOf(resultEvent({}))))
    await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)
    expect(checked).toBe(realpathSync(process.execPath))
    expect(spawnCalls[0]!.cmd[0]).toBe(checked)
  })
  it('CI.25: un result con is_error lanza el motivo del CLI en vez de devolver texto vacío', async () => {
    overrideBunSpawn(
      makeMockProc(
        streamOf(resultEvent({ is_error: true, result: 'Not logged in · Please run /login' })),
      ),
    )
    await expect(runClaudeChat('/tmp/p', 'sys', 'msg', 5000)).rejects.toThrow(
      'Not logged in · Please run /login',
    )
  })
  it('construye --settings apuntando al archivo aislado del proyecto', () => {
    const args = buildClaudeChatArgs(
      'system',
      undefined,
      undefined,
      '/repo/.orchestos/agent-home/claude/settings.json',
    )
    const idx = args.indexOf('--settings')
    expect(idx).toBeGreaterThan(-1)
    expect(args[idx + 1]).toBe('/repo/.orchestos/agent-home/claude/settings.json')
    const addDir = args.indexOf('--add-dir')
    expect(args[addDir + 1]).toBe(process.cwd())
  })

  it('AT.19.1 — --resume solo aparece con resumeSessionId', () => {
    const base = buildClaudeChatArgs('system', undefined, undefined, '/s.json', '/proj')
    expect(base).not.toContain('--resume')
    const resumed = buildClaudeChatArgs(
      'system',
      undefined,
      undefined,
      '/s.json',
      '/proj',
      undefined,
      'abc-123',
    )
    expect(resumed[resumed.indexOf('--resume') + 1]).toBe('abc-123')
  })

  it('USO.51 — adds user read directories only to project read-only chat', () => {
    for (const [generalChat, cut] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const args = buildClaudeChatArgs(
        'system',
        undefined,
        undefined,
        '/s.json',
        '/proj',
        undefined,
        undefined,
        undefined,
        generalChat,
        cut,
        ['/outside/one', '/outside/two'],
      )
      const dirs = args.flatMap((arg, index) => (arg === '--add-dir' ? [args[index + 1]] : []))
      expect(dirs).toEqual(
        generalChat || cut ? ['/proj'] : ['/proj', '/outside/one', '/outside/two'],
      )
    }
  })

  it('UI.24.6a — el directorio de adjuntos se suma con --add-dir; sin él los args no cambian', () => {
    const base = buildClaudeChatArgs('system', undefined, undefined, '/s.json', '/proj')
    expect(
      buildClaudeChatArgs('system', undefined, undefined, '/s.json', '/proj', undefined),
    ).toEqual(base)
    const withAtt = buildClaudeChatArgs(
      'system',
      undefined,
      undefined,
      '/s.json',
      '/proj',
      '/tmp/att',
    )
    expect(withAtt.slice(base.length)).toEqual(['--add-dir', '/tmp/att'])
    expect(withAtt.slice(0, base.length)).toEqual(base)
  })

  it('nunca pide permisos de escritura — --tools es solo lectura', async () => {
    const stdout = streamOf(
      assistantText('hola'),
      resultEvent({ total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 } }),
    )
    overrideBunSpawn(makeMockProc(stdout))

    await runClaudeChat('/tmp/some-project', 'system prompt', 'hola', 5000)

    expect(spawnCalls).toHaveLength(1)
    // H.9.2 (reabierto 2026-09-06) — antes se afirmaba sobre `--allowedTools`,
    // que NO limita las herramientas disponibles sino las auto-aprobadas: con
    // ese flag el modelo igual usó `Bash` (`cat`) y leyó un archivo externo
    // (sonda 2, PLAN.md § R.2-bis). El flag que sí limita es `--tools`.
    const idx = spawnCalls[0]!.cmd.indexOf('--tools')
    expect(idx).toBeGreaterThan(-1)
    expect(spawnCalls[0]!.cmd).not.toContain('--allowedTools')
    const tools = spawnCalls[0]!.cmd[idx + 1]
    expect(tools).toBe('Read,Glob,Grep')
    expect(tools).not.toContain('Edit')
    expect(tools).not.toContain('Write')
    expect(tools).not.toContain('Bash')
  })

  it('emite los deltas de texto del stream en el orden recibido', async () => {
    const deltas: string[] = []
    const stdout = streamOf(
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'uno' } },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ' dos' } },
      },
      resultEvent({}),
    )
    overrideBunSpawn(makeMockProc(stdout))

    await runClaudeChat(
      '/tmp/some-project',
      'system prompt',
      'hola',
      5000,
      undefined,
      undefined,
      undefined,
      (text) => deltas.push(text),
    )

    expect(deltas).toEqual(['uno', ' dos'])
  })

  // H.9.2 — la frontera de lectura ES este par de flags. Si alguien los quita
  // "porque no parecen hacer nada", el chat de proyecto vuelve a leer cualquier
  // archivo del filesystem en silencio — que es exactamente cómo se cerró este
  // ítem roto la primera vez. Este test existe para que ese cambio no compile
  // limpio: la regla se hace cumplir mecánicamente, no por prosa en un comentario.
  it('el spawn del chat SIEMPRE lleva los flags que constituyen la frontera', async () => {
    overrideBunSpawn(
      makeMockProc(streamOf(assistantText('ok'), resultEvent({ total_cost_usd: 0, usage: {} }))),
    )
    await runClaudeChat('/tmp/some-project', 'system prompt', 'hola', 5000)

    for (const flag of CLAUDE_CHAT_BOUNDARY_FLAGS) {
      expect(spawnCalls[0]!.cmd).toContain(flag)
    }
    // Y no debe quedar ningún `permissions.deny` implícito reintroducido por
    // costumbre: la frontera es el flag, no un patrón de permisos (sondas 1/4/7).
    expect(spawnCalls[0]!.cmd.join(' ')).not.toContain('Read(//')
  })

  it('corre en el proyecto real (cwd), sin exigir worktree', async () => {
    const stdout = streamOf(
      assistantText('ok'),
      resultEvent({ total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } }),
    )
    overrideBunSpawn(makeMockProc(stdout))

    await runClaudeChat('/tmp/real-project-root', 'sys', 'msg', 5000)

    expect(spawnCalls[0]!.cwd).toBe('/tmp/real-project-root')
    const addDir = spawnCalls[0]!.cmd.indexOf('--add-dir')
    expect(spawnCalls[0]!.cmd[addDir + 1]).toBe('/tmp/real-project-root')
  })

  it('acumula el texto de los bloques assistant/text en orden', async () => {
    const stdout = streamOf(
      assistantText('Primera parte. '),
      assistantText('Segunda parte.'),
      resultEvent({ total_cost_usd: 0.002, usage: { input_tokens: 20, output_tokens: 8 } }),
    )
    overrideBunSpawn(makeMockProc(stdout))

    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)

    expect(result.text).toBe('Primera parte. \n\nSegunda parte.')
    expect(result.inputTokens).toBe(20)
    expect(result.outputTokens).toBe(8)
    expect(result.usd).toBe(0.002)
  })

  it('solo proyecta lecturas exitosas correlacionadas; una solicitud no basta', async () => {
    const readEvent = {
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'a',
            name: 'Read',
            input: { file_path: '/tmp/project/README.md' },
          },
          {
            type: 'tool_use',
            id: 'b',
            name: 'Read',
            input: { file_path: '/tmp/project/README.md' },
          },
          { type: 'tool_use', id: 'c', name: 'Grep', input: { pattern: 'vault' } },
        ],
      },
    }
    expect(claudeEventToReadPaths(readEvent)).toEqual([
      '/tmp/project/README.md',
      '/tmp/project/README.md',
    ])

    overrideBunSpawn(
      makeMockProc(
        streamOf(
          readEvent,
          {
            type: 'user',
            message: {
              content: [
                { type: 'tool_result', tool_use_id: 'c', content: 'Found 1 file' },
                {
                  type: 'tool_result',
                  tool_use_id: 'b',
                  is_error: true,
                  content: 'File not found',
                },
                { type: 'tool_result', tool_use_id: 'a', content: 'fixture' },
              ],
            },
          },
          assistantText('ok'),
          resultEvent({ total_cost_usd: 0, usage: {} }),
        ),
      ),
    )
    const result = await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)
    expect(result.filesRead).toEqual(['/tmp/project/README.md'])
    expect(result.readAudit.operations.map((op) => op.outcome)).toEqual([
      'succeeded',
      'failed',
      'succeeded',
    ])
  })

  it('procesa el último evento sin newline y conserva corrupción como incompletitud', async () => {
    overrideBunSpawn(makeMockProc(JSON.stringify(resultEvent({ usage: {} }))))
    expect((await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)).readAudit.completeness).toBe(
      'complete',
    )
    overrideBunSpawn(makeMockProc(`broken\n${JSON.stringify(resultEvent({ usage: {} }))}`))
    const partial = await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)
    expect(partial.filesRead).toBeNull()
    expect(partial.readAudit.issues).toContain('malformed-json')
  })

  it('preserva costo desconocido como null y conserva cero reportado como cero real', async () => {
    overrideBunSpawn(makeMockProc(streamOf(resultEvent({ usage: {} }))))
    expect((await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)).usd).toBeNull()
    overrideBunSpawn(makeMockProc(streamOf(resultEvent({ total_cost_usd: 0, usage: {} }))))
    expect((await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)).usd).toBe(0)
  })

  it('adjunta la auditoría incompleta al error sin evento terminal', async () => {
    overrideBunSpawn(
      makeMockProc(
        streamOf({
          type: 'assistant',
          message: {
            content: [
              { type: 'tool_use', id: 'pending', name: 'Read', input: { file_path: 'inside.txt' } },
            ],
          },
        }),
      ),
    )
    let caught: ExecutorExternalError | undefined
    try {
      await runClaudeChat('/tmp/project', 'sys', 'msg', 5000)
    } catch (error) {
      caught = error as ExecutorExternalError
    }
    expect(caught?.readAudit?.completeness).toBe('incomplete')
    expect(caught?.readAudit?.operations[0]?.outcome).toBe('unknown')
  })

  it('lanza ExecutorExternalError cuando el binario no está instalado', async () => {
    ;(Bun as any).which = (_bin: string) => null
    await expect(runClaudeChat('/tmp/p', 'sys', 'msg', 5000)).rejects.toThrow(ExecutorExternalError)
  })

  it('lanza ExecutorExternalError si el proceso nunca emite un evento result', async () => {
    overrideBunSpawn(makeMockProc(streamOf(assistantText('respuesta sin result'))))
    await expect(runClaudeChat('/tmp/p', 'sys', 'msg', 5000)).rejects.toThrow(ExecutorExternalError)
  })

  it('pasa el modelo cuando es de Anthropic (mismo mapper que el executor de tareas); sin modelUsage en el evento, cae al valor pedido', async () => {
    const stdout = streamOf(assistantText('x'), resultEvent({ total_cost_usd: 0, usage: {} }))
    overrideBunSpawn(makeMockProc(stdout))

    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000, 'anthropic/claude-sonnet-5')

    const idx = spawnCalls[0]!.cmd.indexOf('--model')
    expect(spawnCalls[0]!.cmd[idx + 1]).toBe('claude-sonnet-5')
    expect(result.model).toBe('anthropic/claude-sonnet-5')
  })

  // CC.D2 (2026-08-17) — hallazgo real de User usando el picker de alias:
  // pedir "sonnet" (alias, resuelve a lo que sea la versión vigente) devolvía
  // el label "Sonnet" sin decir a qué versión concreta corrió — el request
  // nunca refleja la resolución real del CLI. `modelUsage` en el evento
  // `result` SÍ trae el nombre canónico real (verificado contra el binario en
  // vivo: `--model sonnet` → `modelUsage: { "claude-sonnet-5": {...} }`).
  it('con alias (ej. "sonnet"), el label usa el nombre canónico real de modelUsage, no el alias pedido', async () => {
    const stdout = streamOf(
      assistantText('x'),
      resultEvent({
        total_cost_usd: 0.009,
        usage: {},
        modelUsage: { 'claude-sonnet-5': { canonicalModel: 'claude-sonnet-5' } },
      }),
    )
    overrideBunSpawn(makeMockProc(stdout))

    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000, 'anthropic/sonnet')

    const idx = spawnCalls[0]!.cmd.indexOf('--model')
    expect(spawnCalls[0]!.cmd[idx + 1]).toBe('sonnet')
    expect(result.model).toBe('claude-sonnet-5')
  })

  // CX.6 — corrida real 2026-10-17 (haiku, 2 herramientas): el contexto es el de la ÚLTIMA llamada
  // (2+22222+482), no el acumulado del `result` (44930).
  it('CX.6 — contexto real = última llamada assistant; ventana = modelUsage del CLI', async () => {
    const call = (cr: number, cw: number, o: number) => ({
      type: 'assistant',
      message: {
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'x' }],
        usage: {
          input_tokens: 2,
          cache_read_input_tokens: cr,
          cache_creation_input_tokens: cw,
          output_tokens: o,
        },
      },
    })
    const stdout = streamOf(
      call(8867, 13355, 5),
      call(22222, 482, 4),
      resultEvent({
        total_cost_usd: 0.01,
        usage: {
          input_tokens: 4,
          cache_read_input_tokens: 31089,
          cache_creation_input_tokens: 13837,
          output_tokens: 362,
        },
        modelUsage: { 'claude-haiku-5-5': { contextWindow: 1000000, maxOutputTokens: 128000 } },
      }),
    )
    overrideBunSpawn(makeMockProc(stdout))
    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)
    expect(result.contextUsed).toBe(22706)
    expect(result.contextWindow).toBe(1000000)
    expect(result.cacheReadTokens).toBe(31089)
  })

  it('CX.6.1 — un assistant de subagente (parent_tool_use_id) no cuenta como último contexto', async () => {
    const call = (cr: number, parent: string | null) => ({
      type: 'assistant',
      parent_tool_use_id: parent,
      message: {
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'x' }],
        usage: { input_tokens: 2, cache_read_input_tokens: cr, cache_creation_input_tokens: 0 },
      },
    })
    const stdout = streamOf(
      call(1000, null),
      call(300, 'toolu_sub'),
      resultEvent({
        total_cost_usd: 0,
        usage: {},
        modelUsage: { 'claude-haiku-5-5': { contextWindow: 1000000, maxOutputTokens: 128000 } },
      }),
    )
    overrideBunSpawn(makeMockProc(stdout))
    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)
    expect(result.contextUsed).toBe(1002)
  })

  it('CX.6 — sin mensajes assistant con usage o sin ventana: null, no inventa', async () => {
    overrideBunSpawn(
      makeMockProc(streamOf(assistantText('x'), resultEvent({ total_cost_usd: 0, usage: {} }))),
    )
    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)
    expect(result.contextUsed).toBeNull()
    expect(result.contextWindow).toBeNull()
  })

  // CC.1b (2026-08-16) — hallazgo real de User el mismo día del gate de CC.1:
  // la primera versión no pasaba effort al binario, ni lo devolvía en el label —
  // "muy genérico" (sic). Claude CLI acepta 5 niveles reales (claude --help),
  // no los 3 del selector pensado para el `reasoning` de OpenRouter.
  it('pasa el effort al CLI con --effort y lo devuelve en el resultado', async () => {
    const stdout = streamOf(assistantText('x'), resultEvent({ total_cost_usd: 0, usage: {} }))
    overrideBunSpawn(makeMockProc(stdout))

    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000, undefined, 'xhigh')

    const idx = spawnCalls[0]!.cmd.indexOf('--effort')
    expect(idx).toBeGreaterThan(-1)
    expect(spawnCalls[0]!.cmd[idx + 1]).toBe('xhigh')
    expect(result.effort).toBe('xhigh')
  })

  it('sin effort explícito, no manda --effort (el binario usa su propio default)', async () => {
    const stdout = streamOf(assistantText('x'), resultEvent({ total_cost_usd: 0, usage: {} }))
    overrideBunSpawn(makeMockProc(stdout))

    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)

    expect(spawnCalls[0]!.cmd).not.toContain('--effort')
    expect(result.effort).toBeUndefined()
  })

  it('rechaza un modelo que Claude no puede recibir en vez de etiquetar el default como si fuera pedido', async () => {
    const stdout = streamOf(assistantText('x'), resultEvent({ total_cost_usd: 0, usage: {} }))
    overrideBunSpawn(makeMockProc(stdout))

    await expect(
      runClaudeChat('/tmp/p', 'sys', 'msg', 5000, 'deepseek/deepseek-v4-flash'),
    ).rejects.toThrow('no reconoce el modelo solicitado')
    expect(spawnCalls).toHaveLength(0)
  })
})

describe('CHAT.3 Claude API failure fixtures', () => {
  it('subtype success with is_error and assistant model_not_found still fails with classified detail', async () => {
    const detail =
      "There's an issue with the selected model (modelo-inexistente-xyz). It may not exist or you may not have access to it. Run --model to pick a different model."
    overrideBunSpawn(
      makeMockProc(
        streamOf(
          {
            type: 'assistant',
            error: 'model_not_found',
            api_error_status: '404',
            is_api_error_message: true,
            message: { model: '<synthetic>' },
          },
          {
            type: 'result',
            subtype: 'success',
            is_error: true,
            terminal_reason: 'api_error',
            api_error_status: '404',
            result: detail,
          },
        ),
      ),
    )
    const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
    const error = await runClaudeChat(
      '/tmp/p',
      'sys',
      'msg',
      5000,
      'modelo-inexistente-xyz',
      undefined,
      (step) => steps.push(step),
    ).catch((error) => error)
    expect(error.notice).toEqual({
      kind: 'invalid-model',
      message:
        "Model 'modelo-inexistente-xyz' is not available for Claude Code CLI; update the CLI or pick another model in Model routing.",
      detail,
    })
    expect(steps[0]?.notice?.kind).toBe('invalid-model')
  })

  const connectionLost = {
    type: 'assistant',
    error: 'server_error',
    is_api_error_message: true,
    api_error: 'connection_failed',
    message: {
      model: '<synthetic>',
      content: [{ type: 'text', text: 'API Error: Connection lost mid-response.' }],
    },
  }

  it('a connection drop that Claude Code retried and finished is not reported as a failure', async () => {
    overrideBunSpawn(
      makeMockProc(
        streamOf(
          connectionLost,
          assistantText('La demo ya está lista.'),
          resultEvent({ subtype: 'success', is_error: false, total_cost_usd: 0.01, usage: {} }),
        ),
      ),
    )
    const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000, undefined, undefined, (step) =>
      steps.push(step),
    )
    expect(result.text).toContain('La demo ya está lista.')
    expect(steps.filter((step) => step.notice).map((step) => step.notice?.kind)).toEqual([
      'retrying',
    ])
  })

  it('a connection drop in a subagent does not fail the main turn', async () => {
    overrideBunSpawn(
      makeMockProc(
        streamOf(
          assistantText('Empiezo.'),
          { ...connectionLost, parent_tool_use_id: 'toolu_child' },
          resultEvent({ subtype: 'success', is_error: false, total_cost_usd: 0.01, usage: {} }),
        ),
      ),
    )
    const result = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000)
    expect(result.text).toContain('Empiezo.')
  })

  it('a connection drop as the last assistant event still fails', async () => {
    overrideBunSpawn(
      makeMockProc(
        streamOf(
          assistantText('Empiezo.'),
          connectionLost,
          resultEvent({ subtype: 'success', is_error: false, total_cost_usd: 0.01, usage: {} }),
        ),
      ),
    )
    const error = await runClaudeChat('/tmp/p', 'sys', 'msg', 5000).catch((error) => error)
    expect(error).toBeInstanceOf(Error)
  })
})
