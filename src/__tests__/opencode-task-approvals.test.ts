import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { continueTurnPrompt } from '../prompts/run-text.ts'
import {
  type ApprovalAdapter,
  type ApprovalMode,
  approvalEvents,
  createApprovalRun,
  decideApproval,
  finishApprovalRun,
} from '../run/approvals.ts'
import { recoveryUsageFor } from '../run/executors/agent-recovery.ts'
import {
  type OpencodePermission,
  opencodeApprovalRequest,
} from '../run/executors/opencode-approval.ts'
import {
  type OpencodeServerProbe,
  opencodeMessagesToStream,
  runOpencodeServer,
} from '../run/executors/opencode-server.ts'
import { opencodeEventToStep } from '../run/executors/step-event.ts'
import { idleTestClock } from './fixtures/cli-recovery.ts'

const cwd = tmpdir()
function permission(
  action = 'bash',
  resources: string[] = ['mkdir one'],
  metadata?: Record<string, unknown>,
): OpencodePermission {
  return { id: 'per_1', sessionID: 'ses_1', action, resources, metadata }
}
const messages = [
  {
    id: 'msg_1',
    type: 'assistant',
    time: { completed: 1 },
    content: [
      { type: 'text', text: 'done' },
      {
        type: 'tool',
        name: 'bash',
        state: {
          status: 'completed',
          input: { command: 'mkdir one' },
          content: [{ type: 'text', text: 'created' }],
        },
      },
    ],
    finish: 'stop',
    cost: 0.03,
    tokens: { input: 20, output: 3 },
  },
]

function fixture(
  options: {
    permissions?: OpencodePermission[]
    config?: unknown[]
    fail?: boolean
    ignoreTerm?: boolean
    idleFirst?: boolean
    rejectAuth?: boolean
    banner?: string
  } = {},
) {
  let exit!: (code: number) => void
  const exited = new Promise<number>((resolve) => {
    exit = resolve
  })
  const calls: Array<{ path: string; body?: any }> = []
  const kills: string[] = []
  let round = 0
  let polls = 0
  let authorization = ''
  const probe: OpencodeServerProbe = {
    spawn(binary, directory, env) {
      expect(binary).toBe('fake-opencode')
      expect(directory).toBe(cwd)
      expect(env.OPENCODE_SERVER_PASSWORD).toMatch(/^[a-f0-9]{64}$/)
      authorization = `Basic ${Buffer.from(`opencode:${env.OPENCODE_SERVER_PASSWORD}`).toString('base64')}`
      return {
        stdout: new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode(
                options.banner ?? 'Server listening on http://127.0.0.1:1234\n',
              ),
            )
            c.close()
          },
        }),
        stderr: new ReadableStream({
          start(c) {
            c.close()
          },
        }),
        exited,
        kill(signal) {
          kills.push(signal)
          if (!options.ignoreTerm || signal === 'SIGKILL') exit(0)
        },
      }
    },
    fetch: (async (url: string, init: RequestInit) => {
      const parsed = new URL(url)
      expect(parsed.searchParams.get('directory')).toBe(cwd)
      const path = parsed.pathname
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ path, body })
      if (new Headers(init.headers).get('Authorization') !== authorization || options.rejectAuth)
        return new Response('Unauthorized', { status: 401 })
      if (options.fail) return new Response('error', { status: 500 })
      let value: unknown = true
      if (path === '/api/config') return Response.json(options.config ?? [])
      if (path === '/api/session')
        value = parsed.searchParams.has('parentID') ? [] : { id: 'ses_1' }
      if (path.endsWith('/prompt')) value = { id: 'msg_user', type: 'user' }
      if (path.endsWith('/reply')) return new Response(null, { status: 204 })
      if (path === '/api/permission/request')
        value = round++ === 0 ? (options.permissions ?? []) : []
      if (path.endsWith('/message')) value = options.idleFirst && polls === 1 ? [] : messages
      if (path === '/api/session/active') {
        polls++
        value = {}
      }
      return Response.json({ data: value })
    }) as typeof fetch,
  }
  const input = {
    binary: 'fake-opencode',
    cwd,
    prompt: 'contract',
    model: 'openrouter/provider/model',
    variant: 'high',
    idleOptions: { recoverMs: 3000 },
    approvals: {
      runId: 'run_1',
      mode: 'auto-edit',
      requestApproval: async () => 'approve',
    } as ApprovalAdapter,
  }
  return { probe, input, calls, kills }
}

describe('OpenCode permission mapping', () => {
  it('maps edits within/outside the project and fails closed for missing paths', () => {
    for (const tool of ['edit', 'write', 'patch']) {
      expect(
        opencodeApprovalRequest(
          permission(tool, [], { files: [{ file: join(cwd, 'note.txt'), patch: '-hi\n+bye' }] }),
          cwd,
        ),
      ).toEqual({
        kind: 'edit',
        detail: { files: [join(cwd, 'note.txt')], diff: '-hi\n+bye' },
        withinProject: true,
      })
      expect(opencodeApprovalRequest(permission(tool, ['/outside.txt']), cwd).withinProject).toBe(
        false,
      )
      expect(opencodeApprovalRequest(permission(tool, []), cwd).withinProject).toBe(false)
    }
  })
  it('su carpeta temporal no pregunta en auto-edit, ni concede permiso sobre el proyecto', () => {
    const decide = (mode: ApprovalMode, ...files: string[]) =>
      decideApproval(
        mode,
        opencodeApprovalRequest(permission('write', files), join(cwd, 'proyecto-ajeno')),
        new Set(),
      )
    const own = join(tmpdir(), 'opencode', 'verify.js')
    expect(decide('auto-edit', own)).toBe('auto-approve')
    expect(decide('supervised', own)).toBe('ask')
    expect(opencodeApprovalRequest(permission('write', [own]), join(cwd, 'x')).withinProject).toBe(
      false,
    )
    for (const file of ['otra/v.js', 'opencode/../fuera.js', 'opencode-falso/v.js'])
      expect(decide('auto-edit', `${tmpdir()}/${file}`)).toBe('ask')
    expect(decide('auto-edit', own, '/outside.txt')).toBe('ask')
  })
  it('una carpeta temporal enlazada o inválida pregunta en vez de fallar', () => {
    const temp = mkdtempSync(join(tmpdir(), 'opencode-temp-'))
    const previous = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
    const scratch = (dir: string) => {
      process.env.TMPDIR = dir
      process.env.TMP = dir
      process.env.TEMP = dir
      return opencodeApprovalRequest(permission('write', [join(dir, 'opencode/v.js')]), cwd).scratch
    }
    try {
      expect(scratch(temp)).toBe(true)
      mkdirSync(join(temp, 'hermana'))
      if (process.platform === 'win32')
        symlinkSync(join(temp, 'hermana'), join(temp, 'opencode'), 'junction')
      else symlinkSync(join(temp, 'hermana'), join(temp, 'opencode'))
      expect(scratch(temp)).toBeUndefined()
      expect(scratch('/dev/null/no-existe')).toBeUndefined()
    } finally {
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      rmSync(temp, { recursive: true, force: true })
    }
  })
  it('uses the complete bash command, including compound commands, as identity', () => {
    const command = 'git status && mkdir one'
    expect(opencodeApprovalRequest(permission('bash', [command]), cwd)).toEqual({
      kind: 'command',
      detail: { command, cwd },
      commandKey: command,
      readOnly: false,
      withinProject: true,
    })
  })
  it('unknown permissions have no reusable identity', () => {
    expect(opencodeApprovalRequest(permission('network', ['mkdir *']), cwd)).toEqual({
      kind: 'command',
      detail: { command: 'network {"resources":["mkdir *"],"metadata":{}}', cwd },
      readOnly: false,
      withinProject: false,
    })
  })
})

it('las reglas del usuario van después del ask general, así valen como en su terminal', async () => {
  const rule = { action: 'shell', resource: 'echo *', effect: 'allow' }
  const f = fixture({
    config: [
      { type: 'document', info: { permissions: [rule] } },
      { type: 'directory', path: '/x' },
    ],
  })
  await runOpencodeServer(f.input, f.probe)
  const sent = f.calls.find((call) => call.path === '/api/session')?.body.permissions
  expect(sent[0]).toEqual({ action: '*', resource: '*', effect: 'ask' })
  expect(sent.at(-1)).toEqual(rule)
})

it('converts assistant stored parts into the existing text/tool/tokens/cost parser format', () => {
  const stored = [
    {
      id: 'msg_1a37844be001J6UVhbKl7o7B8B',
      time: { created: 1793743930564 },
      text: 'Crea el archivo hola.txt con el texto hola usando tu herramienta de escritura. No hagas nada más.',
      type: 'user',
    },
    {
      id: 'msg_1a37844c8001U2VWAVww87sKH8',
      time: { created: 1793743930570, streamed: 1793743932120, completed: 1793743937859 },
      type: 'assistant',
      agent: 'build',
      model: { id: 'pulse-alpha-free', providerID: 'opencode', variant: 'low' },
      content: [
        {
          type: 'reasoning',
          text: 'The user wants me to create a file hola.txt with the text "hola" using the write tool. That\'s it.',
          native: { reasoningField: 'reasoning_content' },
          time: { created: 1793743931223, completed: 1793743932110 },
        },
        {
          type: 'tool',
          id: 'functions.write:0',
          name: 'write',
          executed: false,
          state: {
            status: 'completed',
            input: { content: 'hola', path: 'hola.txt' },
            content: [{ type: 'text', text: 'Created file successfully: hola.txt' }],
            metadata: { truncated: false },
          },
          time: { created: 1793743931540, ran: 1793743932117, completed: 1793743937804 },
        },
      ],
      finish: 'tool-calls',
      rawFinish: 'tool_calls',
      cost: 0,
      tokens: { input: 10119, output: 38, reasoning: 31, cache: { read: 0, write: 0 } },
    },
    {
      id: 'msg_1a3786149001QfFphFTLT3ddTl',
      time: { created: 1793743937867, streamed: 1793743939064, completed: 1793743939083 },
      type: 'assistant',
      agent: 'build',
      model: { id: 'pulse-alpha-free', providerID: 'opencode', variant: 'low' },
      content: [
        {
          type: 'reasoning',
          text: 'The file was created. The user said "No hagas nada más" (don\'t do anything else). So just confirm briefly in Spanish.',
          native: { reasoningField: 'reasoning_content' },
          time: { created: 1793743938523, completed: 1793743939058 },
        },
        { type: 'text', text: 'Hecho. Se creó `hola.txt` con el texto "hola".' },
      ],
      finish: 'stop',
      rawFinish: 'stop',
      cost: 0,
      tokens: { input: 87, output: 22, reasoning: 34, cache: { read: 10112, write: 0 } },
    },
    {
      id: 'msg_1a378660f001rPQqjs3ePgMSuQ',
      time: { created: 1793743939087 },
      type: 'idle',
      outcome: 'succeeded',
    },
  ]
  const stream = opencodeMessagesToStream(stored)
  expect(stream).not.toContain('Crea el archivo')
  const steps = stream.split('\n').flatMap((line) => opencodeEventToStep(JSON.parse(line)))
  expect(steps.map((step) => step.type)).toEqual([
    'reasoning',
    'tool_use',
    'step_finish',
    'reasoning',
    'text',
    'step_finish',
  ])
  expect(steps[1]).toMatchObject({ ok: true, output: 'Created file successfully: hola.txt' })
  expect(steps[4]?.detail).toBe('Hecho. Se creó `hola.txt` con el texto "hola".')
  const finishes = steps.filter((step) => step.type === 'step_finish')
  expect(finishes).toHaveLength(2)
  expect(finishes.reduce((sum, step) => sum + (step.costUsd ?? 0), 0)).toBe(0)
  expect(finishes.reduce((sum, step) => sum + (step.tokens?.input ?? 0), 0)).toBe(10206)
  expect(finishes.reduce((sum, step) => sum + (step.tokens?.output ?? 0), 0)).toBe(60)
})

it('keeps exact approve-always grants local, never sends always, ignores other sessions', async () => {
  const first = permission()
  const same = { ...first, id: 'per_2' }
  const other = { ...permission('bash', ['mkdir two']), id: 'per_3' }
  const f = fixture({
    permissions: [first, same, other, { ...first, id: 'foreign', sessionID: 'ses_other' }],
  })
  const grants = new Set<string>()
  let asked = 0
  f.input.approvals.requestApproval = async (request) => {
    if (decideApproval('supervised', request, grants) === 'auto-approve') return 'approve'
    asked++
    if (asked === 1) {
      grants.add(`command:${request.commandKey}`)
      return 'approve'
    }
    return 'reject'
  }
  await runOpencodeServer(f.input, f.probe)
  expect(asked).toBe(2)
  expect(
    f.calls.filter((call) => call.path.endsWith('/reply')).map((call) => call.body.decision),
  ).toEqual(['once', 'once', 'reject'])
  expect(f.calls.find((call) => call.path === '/api/session')?.body.permissions).toEqual([
    { action: '*', resource: '*', effect: 'ask' },
    ...['read', 'glob', 'grep', 'list'].map((action) => ({
      action,
      resource: '*',
      effect: 'allow',
    })),
  ])
  expect(f.calls.find((call) => call.path.endsWith('/prompt'))?.body).toEqual({
    text: 'contract',
  })
  expect(f.calls.find((call) => call.path === '/api/session')?.body.model).toEqual({
    providerID: 'openrouter',
    id: 'provider/model',
    variant: 'high',
  })
  expect(
    f.calls
      .filter((call) => call.path.endsWith('/reply'))
      .every((call) => call.body.decision !== 'always'),
  ).toBe(true)
  expect(f.kills).toEqual(['SIGTERM'])
})

it('does not finish at initial idle before a completed assistant message', async () => {
  const f = fixture({ idleFirst: true })
  await runOpencodeServer(f.input, f.probe)
  expect(f.calls.filter((call) => call.path === '/api/session/active')).toHaveLength(2)
})

it('authenticates every request with a fresh password for each server', async () => {
  const passwords: string[] = []
  for (let i = 0; i < 2; i++) {
    const f = fixture({ permissions: [permission()] })
    const spawn = f.probe.spawn
    f.probe.spawn = (binary, directory, env) => {
      passwords.push(env.OPENCODE_SERVER_PASSWORD!)
      return spawn(binary, directory, env)
    }
    const fetch = f.probe.fetch
    f.probe.fetch = async (url, init) => {
      const unauthenticated = await fetch(url, { ...init, headers: {} })
      expect(unauthenticated.status).toBe(401)
      const authenticated = await fetch(url, init)
      expect(authenticated.ok).toBe(true)
      return authenticated
    }
    await runOpencodeServer(f.input, f.probe)
  }
  expect(passwords[0]).not.toBe(passwords[1])
})

it('reports authentication failure clearly and stops the server', async () => {
  const f = fixture({ rejectAuth: true })
  await expect(runOpencodeServer(f.input, f.probe)).rejects.toThrow(
    'OpenCode /api/config: HTTP 401',
  )
  expect(f.kills).toEqual(['SIGTERM'])
})

it('reads final history after idle and includes the final text and both costs', async () => {
  const f = fixture()
  const fetch = f.probe.fetch
  let statusPolls = 0
  f.probe.fetch = async (url, init) => {
    const response = await fetch(url, init)
    const path = new URL(String(url)).pathname
    if (path === '/api/session/active') {
      statusPolls++
      return Response.json({ data: statusPolls < 2 ? { ses_1: { type: 'running' } } : {} })
    }
    if (path.endsWith('/message')) {
      const early = {
        id: 'early',
        type: 'assistant',
        time: { completed: 1 },
        content: [],
        cost: 0.1,
      }
      return Response.json({
        data:
          statusPolls < 2
            ? [early]
            : [
                early,
                {
                  id: 'final',
                  type: 'assistant',
                  time: { completed: statusPolls >= 3 ? 2 : 0 },
                  content: [{ type: 'text', text: 'final answer' }],
                  cost: 0.2,
                },
              ],
      })
    }
    return response
  }
  const steps: Array<{ type: string; costUsd?: number }> = []
  const result = await runOpencodeServer(
    { ...f.input, onStep: (step) => steps.push(step) },
    f.probe,
  )
  expect(statusPolls).toBe(3)
  expect(
    result.stdout
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((event) => event.type === 'text')
      .map((event) => event.part.text)
      .join(''),
  ).toBe('final answer')
  const costs = result.stdout
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((event) => event.type === 'step_finish')
    .reduce((total, event) => total + event.part.cost, 0)
  expect(costs).toBeCloseTo(0.3)
  expect(steps.filter((step) => step.type === 'step_finish')).toHaveLength(2)
})

it('emits a completed step while busy before the next approval without duplicate part ids', async () => {
  const f = fixture()
  const fetch = f.probe.fetch
  const steps: string[] = []
  let statusPolls = 0
  f.input.approvals.requestApproval = async () => {
    expect(statusPolls).toBe(1)
    expect(steps).toEqual(['tool_use'])
    return 'approve'
  }
  f.probe.fetch = async (url, init) => {
    const response = await fetch(url, init)
    const path = new URL(String(url)).pathname
    if (path === '/api/permission/request')
      return Response.json({ data: statusPolls === 1 ? [permission()] : [] })
    if (path === '/api/session/active') {
      statusPolls++
      return Response.json({ data: statusPolls < 3 ? { ses_1: { type: 'running' } } : {} })
    }
    if (path.endsWith('/message')) {
      return Response.json({
        data: [
          {
            id: 'msg_tool',
            type: 'assistant',
            time: { completed: statusPolls >= 3 ? 1 : 0 },
            content: [messages[0]!.content[1]],
          },
        ],
      })
    }
    return response
  }
  await runOpencodeServer({ ...f.input, onStep: (step) => steps.push(step.type) }, f.probe)
  expect(steps).toEqual(['tool_use', 'step_finish'])
  expect(f.calls.filter((call) => call.path.endsWith('/reply'))).toHaveLength(1)
})

for (const scenario of ['http error', 'cancel', 'kill escalation'] as const) {
  it(`cleans up server on ${scenario}`, async () => {
    const f = fixture({
      fail: scenario === 'http error' || scenario === 'kill escalation',
      ignoreTerm: scenario === 'kill escalation',
    })
    const keepAlive = setInterval(() => {}, 1000)
    try {
      const controller = new AbortController()
      const promise = runOpencodeServer({ ...f.input, signal: controller.signal }, f.probe)
      if (scenario === 'cancel') controller.abort()
      const failure = await promise.catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toContain(scenario === 'cancel' ? 'cancelled' : 'HTTP 500')
      expect(f.kills).toEqual(scenario === 'kill escalation' ? ['SIGTERM', 'SIGKILL'] : ['SIGTERM'])
    } finally {
      clearInterval(keepAlive)
    }
  })
}

it.each(['resume', 'restart', 'pause', 'cancel', 'rejected ID'] as const)(
  'NORTE.2.6b.3: OpenCode server %s',
  async (scenario) => {
    const attempts = [fixture(), fixture()]
    const clock = idleTestClock()
    const controller = new AbortController()
    const requests: string[] = []
    const passwords: string[] = []
    const old = {
      ...messages[0]!,
      tokens: { input: 20, output: 3, cache: { read: 7, write: 11 } },
      content: [{ type: 'text', text: 'old text' }, messages[0]!.content[1]!],
    }
    const fresh = {
      ...old,
      id: 'msg_fresh',
      cost: 0.05,
      tokens: { input: 40, output: 6, cache: { read: 13, write: 17 } },
      content: [{ type: 'text', text: 'fresh text' }],
    }
    let attempt = -1
    let polls = 0
    let resets = 0
    const steps: string[] = []
    const resumed = scenario !== 'restart'
    const probe: OpencodeServerProbe = {
      spawn(binary, directory, env) {
        attempt++
        requests.push(`spawn ${attempt}`)
        if (attempt > 0) expect(attempts[0]!.kills).toEqual(['SIGTERM'])
        passwords.push(env.OPENCODE_SERVER_PASSWORD!)
        return attempts[attempt]!.probe.spawn(binary, directory, env)
      },
      async fetch(url, init) {
        const path = new URL(String(url)).pathname
        const index = attempt
        requests.push(`${index} ${init?.method} ${path}`)
        const response = await attempts[index]!.probe.fetch(url, init)
        expect(response.ok).toBe(true)
        if (path === '/api/session' && index === 0 && scenario === 'restart') {
          clock.expire()
          expect(init?.signal?.aborted).toBe(true)
          return new Promise<Response>(() => {})
        }
        if (path.endsWith('/prompt')) {
          const text = index === 1 && resumed ? continueTurnPrompt() : 'contract'
          expect(JSON.parse(String(init?.body))).toEqual({ text })
        }
        if (path === '/api/session/ses_1')
          return scenario === 'rejected ID'
            ? new Response('missing', { status: 404 })
            : Response.json({ data: { id: 'ses_1' } })
        if (path === '/api/session/active') {
          if (index === 1) polls++
          const busy = index === 0 || scenario === 'pause'
          return Response.json({ data: busy ? { ses_1: { type: 'running' } } : {} })
        }
        if (path.endsWith('/message')) {
          const prior = resumed ? [old, old] : []
          const newMessage = index === 1 && (polls >= 2 || !resumed) ? [fresh] : []
          return Response.json({ data: [...prior, ...newMessage] })
        }
        return response
      },
      async waitForPoll() {
        if (attempt === 0 && scenario === 'cancel') controller.abort()
        else if (attempt === 0 || (scenario === 'pause' && polls === 2)) clock.expire()
      },
    }
    const run = runOpencodeServer(
      {
        ...attempts[0]!.input,
        idleOptions: clock.idleOptions,
        signal: controller.signal,
        resetText: () => {
          resets++
        },
        onStep: (step) => {
          if (step.type === 'text' || step.type === 'tool_use') steps.push(step.detail ?? step.type)
        },
      },
      probe,
    )
    if (scenario === 'cancel') {
      await expect(run).rejects.toThrow('cancelled')
      expect(attempt).toBe(0)
      expect(attempts[0]!.kills).toEqual(['SIGTERM'])
      expect(resets).toBe(0)
      return
    }
    if (scenario === 'pause' || scenario === 'rejected ID') {
      const failure = await run.catch((error: Error) => error)
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toContain(
        scenario === 'pause'
          ? 'No agent activity for 5 min (2 attempts)'
          : 'OpenCode /api/session/ses_1: HTTP 404',
      )
      const usage = recoveryUsageFor(failure)
      expect(usage?.inputTokens).toBe(scenario === 'pause' ? 60 : 20)
      expect(usage?.usd).toBeCloseTo(scenario === 'pause' ? 0.08 : 0.03)
    } else {
      const result = await run
      expect(result.text).toBe('fresh text')
      expect(result.stdout).not.toContain('old text')
      expect(result.usage.inputTokens).toBe(resumed ? 60 : 40)
      expect(result.usage.outputTokens).toBe(resumed ? 9 : 6)
      expect(result.usage.cacheReadTokens).toBe(resumed ? 20 : 13)
      expect(result.usage.cacheWriteTokens).toBe(resumed ? 28 : 17)
      expect(result.usage.usd).toBeCloseTo(resumed ? 0.08 : 0.05)
      expect(result.usage.usagePartial).toBe(resumed ? undefined : true)
    }
    expect(attempt).toBe(1)
    expect(attempts[1]!.kills).toEqual(['SIGTERM'])
    expect(resets).toBe(1)
    expect(passwords[1]).toBe(passwords[0])
    expect(requests.includes('1 POST /api/session')).toBe(!resumed)
    if (scenario === 'rejected ID') {
      expect(requests).not.toContain('1 POST /api/session/ses_1/prompt')
      return
    }
    if (resumed) {
      expect(requests.indexOf('1 GET /api/session/ses_1/message')).toBeLessThan(
        requests.indexOf('1 POST /api/session/ses_1/prompt'),
      )
      expect(polls).toBe(2)
    }
    expect(steps).toEqual(resumed ? ['old text', 'tool_use', 'fresh text'] : ['fresh text'])
  },
)

it('NORTE.2.6: OpenCode server survives a pending approval longer than its idle threshold', async () => {
  const f = fixture({ permissions: [permission()] })
  f.input.idleOptions.recoverMs = 50
  f.input.approvals.requestApproval = async () => {
    await Bun.sleep(100)
    return 'approve'
  }
  const result = await runOpencodeServer(f.input, f.probe)
  expect(result.stdout).toContain('done')
  expect(f.calls.some((call) => call.path.endsWith('/reply'))).toBe(true)
})

it('OpenCode edits warn when the CLI omits or sends an empty diff', () => {
  for (const tool of ['edit', 'write', 'patch']) {
    for (const diff of [undefined, null, '', '  \n']) {
      const request = opencodeApprovalRequest(
        permission(tool, [], { files: [{ file: 'a', patch: diff }] }),
        cwd,
      )
      expect(request.detail.diff).toBe('OpenCode did not provide the content of this change.')
      expect(request.detail.files).toEqual(['a'])
      expect(request.withinProject).toBe(true)
    }
  }
})

for (const banner of [
  'opencode server listening on http://127.0.0.1:1234\n',
  'Server listening on http://127.0.0.1:1234\r\n',
]) {
  it(`accepts server banner ${JSON.stringify(banner)}`, async () => {
    const f = fixture({ banner })
    const result = await runOpencodeServer(f.input, f.probe)
    expect(
      result.stdout
        .split('\n')
        .map((line) => JSON.parse(line))
        .filter((event) => event.type === 'step_finish'),
    ).toHaveLength(1)
  })
}

function approvalTurns(
  second: 'success' | 'abort' | 'stop' | 'no-abort' | 'unrelated' | 'unrelated-second',
) {
  const f = fixture()
  const controller = new AbortController()
  const fetch = f.probe.fetch
  let turn = 0
  let polls = 0
  let spawns = 0
  const spawn = f.probe.spawn
  f.probe.spawn = (...args) => {
    spawns++
    return spawn(...args)
  }
  f.probe.waitForPoll = async () => {}
  const aborted = {
    ...messages[0]!,
    content: [{ type: 'text', text: 'Interrupted text' }],
    finish: 'error',
    error: { type: 'aborted', message: 'Step interrupted' },
  }
  f.probe.fetch = async (url, init) => {
    const response = await fetch(url, init)
    const path = new URL(String(url)).pathname
    if (path.endsWith('/prompt')) {
      turn++
      polls = 0
      if (turn === 2 && second === 'stop') controller.abort()
    }
    if (path === '/api/permission/request') {
      const ask = second !== 'unrelated' && (turn === 1 || second === 'abort')
      return Response.json({ data: ask ? [{ ...permission(), id: `per_${turn}` }] : [] })
    }
    if (path.endsWith('/message')) {
      const done = second === 'no-abort' ? messages : [aborted]
      const next =
        second === 'success' ? { ...messages[0]!, id: 'msg_2' } : { ...aborted, id: 'msg_2' }
      return Response.json({ data: turn === 2 && ++polls >= 2 ? [...done, next] : done })
    }
    return response
  }
  f.input.approvals.requestApproval = async () => 'reject'
  return {
    ...f,
    run: (
      approvals = f.input.approvals,
      onStep?: Parameters<typeof runOpencodeServer>[0]['onStep'],
    ) => runOpencodeServer({ ...f.input, approvals, signal: controller.signal, onStep }, f.probe),
    prompts: () => f.calls.filter((call) => call.path.endsWith('/prompt')),
    spawns: () => spawns,
  }
}

it('continues after a rejected root permission in the same session and counts each turn once', async () => {
  const f = approvalTurns('success')
  const textSteps: string[] = []
  const result = await f.run(undefined, (step) => {
    if (step.type === 'text') textSteps.push(step.detail ?? '')
  })
  expect(f.prompts().map((call) => call.path)).toEqual(Array(2).fill('/api/session/ses_1/prompt'))
  expect(f.prompts()[1]?.body.text).toContain('mkdir one')
  expect(f.calls.find((call) => call.path.endsWith('/reply'))).toEqual({
    path: '/api/session/ses_1/permission/per_1/reply',
    body: { decision: 'reject' },
  })
  expect(f.spawns()).toBe(1)
  expect(f.kills).toEqual(['SIGTERM'])
  expect(result.sessionId).toBe('ses_1')
  expect(result.text).toBe('done')
  expect(textSteps).toEqual(['Interrupted text', 'done'])
  expect(result.steps).toBe(2)
  expect(result.usage).toMatchObject({ inputTokens: 40, outputTokens: 6, usd: 0.06 })
  expect(result.stdout.split('Interrupted text')).toHaveLength(2)
})

it('pauses after a second rejected root permission aborts the task', async () => {
  const f = approvalTurns('abort')
  const error = await f.run().catch((error: unknown) => error)
  expect(error).toMatchObject({ message: 'Aprobación rechazada: mkdir one', sessionId: 'ses_1' })
  expect(recoveryUsageFor(error)).toMatchObject({ inputTokens: 40, outputTokens: 6, usd: 0.06 })
  expect(f.prompts()).toHaveLength(2)
  expect(f.kills).toEqual(['SIGTERM'])
})

it('reports expiration when unanswered approvals abort both turns', async () => {
  const runId = crypto.randomUUID()
  const adapter = createApprovalRun(runId, 'opencode-expiration', null, 'supervised', 0)
  try {
    const f = approvalTurns('abort')
    await expect(f.run(adapter)).rejects.toThrow('Aprobación expirada: mkdir one')
    expect(f.prompts()).toHaveLength(2)
    expect(
      approvalEvents(runId).filter(
        (event) => (event as { type: string }).type === 'approval_expired',
      ),
    ).toHaveLength(2)
  } finally {
    finishApprovalRun(runId)
  }
})

it('fails an unrelated abort without continuing', async () => {
  const f = approvalTurns('unrelated')
  await expect(f.run()).rejects.toThrow('OpenCode task failed')
  expect(f.prompts()).toHaveLength(1)
})

it('does not attribute a later abort to an earlier denial', async () => {
  const f = approvalTurns('unrelated-second')
  await expect(f.run()).rejects.toThrow('OpenCode task failed')
  expect(f.prompts()).toHaveLength(2)
})

it('does not continue after a denial when OpenCode finishes normally', async () => {
  const f = approvalTurns('no-abort')
  expect((await f.run()).text).toBe('done')
  expect(f.prompts()).toHaveLength(1)
})

it('stops the same server when cancelled during the continuation', async () => {
  const f = approvalTurns('stop')
  await expect(f.run()).rejects.toThrow('OpenCode task cancelled')
  expect(f.prompts()).toHaveLength(2)
  expect(f.spawns()).toBe(1)
  expect(f.kills).toEqual(['SIGTERM'])
})

it('reads 200-message pages in order using the next cursor without order', async () => {
  const f = fixture()
  const fetch = f.probe.fetch
  const pages: string[] = []
  const firstPage = Array.from({ length: 200 }, (_, index) => ({
    id: `msg_${index}`,
    type: 'assistant',
    time: { completed: index + 1 },
    content: [{ type: 'text', text: `part ${index}` }],
    cost: 0.01,
  }))
  f.probe.fetch = async (url, init) => {
    const response = await fetch(url, init)
    const parsed = new URL(String(url))
    if (!parsed.pathname.endsWith('/message')) return response
    expect(parsed.searchParams.get('limit')).toBe('200')
    pages.push(parsed.search)
    if (!parsed.searchParams.has('cursor')) {
      expect(parsed.searchParams.get('order')).toBe('asc')
      return Response.json({ data: firstPage, cursor: { next: 'next/+?&' } })
    }
    expect(parsed.searchParams.has('order')).toBe(false)
    expect(parsed.searchParams.get('cursor')).toBe('next/+?&')
    return Response.json({ data: [{ ...messages[0], id: 'final' }] })
  }
  const steps: string[] = []
  const result = await runOpencodeServer(
    {
      ...f.input,
      onStep: (step) => {
        if (step.type === 'text') steps.push(step.detail ?? '')
      },
    },
    f.probe,
  )
  expect(pages).toHaveLength(2)
  expect(steps).toEqual([...firstPage.map((message) => message.content[0]!.text), 'done'])
  const finishes = result.stdout
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((event) => event.type === 'step_finish')
  expect(finishes).toHaveLength(201)
  expect(finishes.reduce((sum, event) => sum + event.part.cost, 0)).toBeCloseTo(2.03)
})

it('omits model and variant without a provider/model and nests optional variant in model', async () => {
  for (const model of [undefined, 'plain-model', '/model', 'provider/model']) {
    const f = fixture()
    await runOpencodeServer({ ...f.input, model, variant: undefined }, f.probe)
    const body = f.calls.find((call) => call.path === '/api/session')?.body
    expect(body).not.toHaveProperty('variant')
    if (model === 'provider/model')
      expect(body.model).toEqual({ providerID: 'provider', id: 'model' })
    else expect(body).not.toHaveProperty('model')
  }
})

it('maps multiple file patches and only reuses a single shell resource', () => {
  const request = opencodeApprovalRequest(
    permission('edit', ['fallback'], {
      files: [
        { file: 'a', patch: '+a' },
        { file: '', patch: '' },
        { file: 'b', patch: '+b' },
      ],
    }),
    cwd,
  )
  expect(request.detail).toEqual({ files: ['a', 'b'], diff: '+a\n+b' })
  expect(request.withinProject).toBe(false)
  expect(
    opencodeApprovalRequest(permission('edit', ['fallback'], { files: [{ file: '' }] }), cwd).detail
      .files,
  ).toEqual(['fallback'])
  expect(
    opencodeApprovalRequest(permission('shell', ['git status && mkdir one']), cwd).commandKey,
  ).toBe('git status && mkdir one')
  expect(
    opencodeApprovalRequest(permission('shell', ['one', 'two']), cwd).commandKey,
  ).toBeUndefined()
})

it.each(['completed', 'error', 'disappeared'])(
  'suspends inactivity for a running bash command until %s',
  async (end) => {
    const f = fixture()
    const controller = new AbortController()
    const fetch = f.probe.fetch
    const spawn = f.probe.spawn
    f.probe.spawn = (...args) => {
      const proc = spawn(...args)
      const kill = proc.kill
      proc.kill = (signal) => {
        kill(signal)
        controller.abort()
      }
      return proc
    }
    let now = 0
    const timers = new Map<() => void, number>()
    let polls = 0
    const activity: Array<number | undefined> = []
    f.probe.fetch = async (url, init) => {
      const response = await fetch(url, init)
      const path = new URL(String(url)).pathname
      if (path === '/api/session/active') {
        polls++
        if (polls === 3 || polls === 4) {
          now += 300_001
          for (const [callback, deadline] of timers) {
            if (deadline <= now && timers.delete(callback)) callback()
          }
        }
        // Keep the session busy even after the command has ended.
        if (polls > 4) throw new Error('The idle watcher never resumed')
        return Response.json({ data: { ses_1: { type: 'running' } } })
      }
      if (!path.endsWith('/message')) return response
      const part = {
        type: 'tool',
        id: 'bash:0',
        name: 'bash',
        state: { status: polls < 3 ? 'running' : end },
      }
      return Response.json({
        data: [
          {
            id: 'msg_bash',
            type: 'assistant',
            content: polls >= 3 && end === 'disappeared' ? [] : [part],
          },
        ],
      })
    }
    await expect(
      runOpencodeServer(
        {
          ...f.input,
          signal: controller.signal,
          idleOptions: {
            warnMs: 90_000,
            recoverMs: 300_000,
            clock: {
              now: () => now,
              schedule(callback, delay) {
                timers.set(callback, now + delay)
                return () => timers.delete(callback)
              },
            },
          },
          onStep(step) {
            if (step.type === 'agent_activity')
              activity.push(step.detail ? JSON.parse(step.detail).openCommands : undefined)
          },
        },
        { ...f.probe, waitForPoll: async () => {} },
      ),
    ).rejects.toThrow('cancelled')
    expect(polls).toBe(4)
    expect(f.kills).toEqual(['SIGTERM'])
    expect(activity).toEqual([1, undefined, 0, undefined])
  },
)

it('converts failed tool output and completed part timing without duplicate emissions', async () => {
  const f = fixture()
  const fetch = f.probe.fetch
  let polls = 0
  f.probe.fetch = async (url, init) => {
    const response = await fetch(url, init)
    const path = new URL(String(url)).pathname
    if (path === '/api/session/active') {
      polls++
      return Response.json({ data: polls < 3 ? { ses_1: { type: 'running' } } : {} })
    }
    if (!path.endsWith('/message')) return response
    return Response.json({
      data: [
        {
          id: 'msg_parts',
          type: 'assistant',
          time: { completed: polls >= 3 ? 1 : undefined },
          content: [
            { type: 'text', text: 'ready', time: { completed: 1 } },
            { type: 'reasoning', text: 'thinking' },
            {
              type: 'tool',
              name: 'write',
              state: { status: polls >= 2 ? 'error' : 'running', error: { message: 'denied' } },
            },
          ],
        },
      ],
    })
  }
  const steps: Array<{ type: string; output?: string; ok?: boolean }> = []
  const result = await runOpencodeServer(
    { ...f.input, onStep: (step) => steps.push(step) },
    f.probe,
  )
  expect(steps.map((step) => step.type)).toEqual(['text', 'tool_use', 'reasoning', 'step_finish'])
  expect(steps[1]).toMatchObject({ output: 'denied', ok: false })
  expect(result.stdout).toContain('denied')
})

it.each(['approve', 'reject'] as const)(
  'routes a child approval (%s), waits for it and accounts for usage once',
  async (decision) => {
    const child = 'ses_child'
    const other = 'ses_other'
    const f = fixture({
      permissions: [
        { ...permission(), sessionID: child },
        { ...permission(), sessionID: other, id: 'per_other' },
      ],
    })
    const fetch = f.probe.fetch
    let polls = 0
    const childMessages = [{ ...messages[0]!, cost: 0.2, tokens: { input: 10, output: 4 } }]
    f.probe.fetch = async (url, init) => {
      const response = await fetch(url, init)
      const path = new URL(String(url)).pathname
      if (path === '/api/session/active') {
        polls++
        return Response.json({
          data: polls < 3 ? { [child]: { type: 'running' }, [other]: { type: 'running' } } : {},
        })
      }
      if (path === `/api/session/${child}`)
        return Response.json({ data: { id: child, parentID: 'ses_1' } })
      if (path === `/api/session/${other}`) return Response.json({ data: { id: other } })
      if (path === `/api/session/${child}/message`) return Response.json({ data: childMessages })
      return response
    }
    f.input.approvals.requestApproval = async () => decision
    const result = await runOpencodeServer(f.input, f.probe)
    expect(polls).toBe(3)
    expect(f.calls.filter(({ path }) => path.endsWith('/reply'))).toEqual([
      {
        path: `/api/session/${child}/permission/per_1/reply`,
        body: { decision: decision === 'approve' ? 'once' : 'reject' },
      },
    ])
    expect(f.calls.filter(({ path }) => path === `/api/session/${child}`)).toHaveLength(1)
    expect(result.usage).toMatchObject({ inputTokens: 30, outputTokens: 7 })
    expect(result.usage.usd).toBeCloseTo(0.23)
  },
)

it('OpenCode MCP asks in auto-edit and includes permission metadata', () => {
  const request = opencodeApprovalRequest(
    permission('sample_send', ['hello'], {
      server: 'sample',
      tool: 'send',
      arguments: { message: 'hello' },
    }),
    cwd,
  )
  expect(request.detail.command).toContain('"arguments":{"message":"hello"}')
  expect(decideApproval('auto-edit', request, new Set())).toBe('ask')
})

it('accounts for a nested child that finished between active polls', async () => {
  const f = fixture()
  const fetch = f.probe.fetch
  f.probe.fetch = async (url, init) => {
    const parsed = new URL(String(url))
    if (parsed.pathname === '/api/session' && parsed.searchParams.has('parentID')) {
      const parentID = parsed.searchParams.get('parentID')
      const id = parentID === 'ses_1' ? 'child' : parentID === 'child' ? 'grandchild' : undefined
      return Response.json({ data: id ? [{ id, parentID }] : [] })
    }
    if (parsed.pathname === '/api/session/grandchild/message') {
      return Response.json({ data: [{ ...messages[0]!, cost: 0.15 }] })
    }
    if (parsed.pathname === '/api/session/child/message') return Response.json({ data: [] })
    return fetch(url, init)
  }
  const result = await runOpencodeServer(f.input, f.probe)
  expect(result.usage.usd).toBeCloseTo(0.18)
  expect(result.usage.inputTokens).toBe(40)
  expect(result.text).toBe('done')
})

describe('VER.5.4 — el servidor reanuda la sesión anterior', () => {
  const old = (id: string) => ({ ...messages[0]!, id, cost: 5, tokens: { input: 900, output: 90 } })

  /** `ses_old` con un mensaje previo en la raíz y otro en un descendiente. */
  function resumed(
    options: {
      missing?: boolean
      patchFails?: boolean
      idleOnce?: boolean
      childFails?: boolean
    } = {},
  ) {
    const f = fixture()
    // Cada intento arranca su propio servidor, con su contraseña.
    let server = fixture()
    f.probe.spawn = (...args) => {
      server = fixture()
      return server.probe.spawn(...args)
    }
    const requests: Array<{ method: string; path: string; body?: any }> = []
    let prompted = false
    let idle = options.idleOnce
    const clock = idleTestClock()
    f.probe.waitForPoll = async () => {
      if (idle) clock.expire()
    }
    f.probe.fetch = async (url, init) => {
      const { pathname: path, searchParams } = new URL(String(url))
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      requests.push({ method, path, body })
      if (path === '/api/session/ses_old')
        return options.missing
          ? new Response('SessionNotFoundError', { status: 404 })
          : method === 'PATCH'
            ? new Response(null, { status: options.patchFails ? 500 : 204 })
            : Response.json({ data: { id: 'ses_old' } })
      if (path === '/api/session/ses_old/model') return new Response(null, { status: 204 })
      if (path === '/api/session' && searchParams.get('parentID') === 'ses_old')
        return Response.json({ data: [{ id: 'ses_child', parentID: 'ses_old' }] })
      if (path === '/api/session/ses_child/message' && prompted && options.childFails)
        return new Response(null, { status: 500 })
      if (path === '/api/session/ses_child/message')
        return Response.json({ data: [old('msg_child')] })
      if (path === '/api/session/ses_old/prompt') prompted = true
      if (path === '/api/session/ses_old/message') {
        if (!prompted) return Response.json({ data: [old('msg_old')] })
        if (idle) {
          // El turno queda a medias hasta que vence la inactividad y llega la continuación.
          if (requests.filter((r) => r.path.endsWith('/prompt')).length < 2)
            return Response.json({
              data: [old('msg_old'), { ...messages[0]!, id: 'msg_half', time: {} }],
            })
          idle = false
        }
        return Response.json({
          data: [
            old('msg_old'),
            ...(options.idleOnce ? [{ ...messages[0]!, id: 'msg_half' }] : []),
            messages[0]!,
          ],
        })
      }
      return server.probe.fetch(url, init)
    }
    const input = {
      ...f.input,
      prompt: 'contract',
      idleOptions: clock.idleOptions,
      resume: { sessionId: 'ses_old', prompt: 'correction' },
    }
    const sent = () => requests.filter((r) => r.path.endsWith('/prompt'))
    const created = () => requests.filter((r) => r.path === '/api/session' && r.method === 'POST')
    return { probe: f.probe, input, requests, sent, created }
  }

  it('no crea sesión, fija permisos y modelo antes del prompt y no cobra lo anterior', async () => {
    const f = resumed()
    const result = await runOpencodeServer(f.input, f.probe)
    expect(f.created()).toHaveLength(0)
    const index = (method: string, suffix: string) =>
      f.requests.findIndex((r) => r.method === method && r.path.endsWith(suffix))
    const patch = index('PATCH', '/ses_old')
    expect(f.requests[patch]!.body.permissions[0]).toEqual({
      action: '*',
      resource: '*',
      effect: 'ask',
    })
    expect(f.requests[index('POST', '/model')]!.body).toEqual({
      model: { providerID: 'openrouter', id: 'provider/model', variant: 'high' },
    })
    expect(patch).toBeLessThan(index('POST', '/prompt'))
    expect(index('POST', '/model')).toBeLessThan(index('POST', '/prompt'))
    expect(f.sent().map((r) => r.body.text)).toEqual(['correction'])
    expect(result.sessionId).toBe('ses_old')
    expect(result.steps).toBe(1)
    expect(result.usage).toMatchObject({ inputTokens: 20, outputTokens: 3, usd: 0.03 })
    expect(result.usage.usagePartial).toBeUndefined()
    expect(result.stdout.split('\n').filter((line) => line.includes('step_finish'))).toHaveLength(1)
  })

  it.each([
    ['404', { missing: true }],
    ['PATCH fallido', { patchFails: true }],
  ])('%s: la sesión previa no recibe prompt y se abre una nueva', async (_, options) => {
    const f = resumed(options)
    const result = await runOpencodeServer(f.input, f.probe)
    expect(f.created()).toHaveLength(1)
    expect(f.sent().map((r) => [r.path, r.body.text])).toEqual([
      ['/api/session/ses_1/prompt', 'contract'],
    ])
    expect(result.sessionId).toBe('ses_1')
  })

  it('un fallo después de que el agente respondió no repite la tarea en otra sesión', async () => {
    const f = resumed({ childFails: true })
    await expect(runOpencodeServer(f.input, f.probe)).rejects.toThrow('HTTP 500')
    expect(f.created()).toHaveLength(0)
    expect(f.sent().map((r) => r.body.text)).toEqual(['correction'])
  })

  it('tras inactividad continúa sin re-adoptar y sin perder uso', async () => {
    const f = resumed({ idleOnce: true })
    const result = await runOpencodeServer(f.input, f.probe)
    expect(f.requests.filter((r) => r.method === 'PATCH')).toHaveLength(1)
    expect(f.sent().map((r) => r.body.text)).toEqual(['correction', continueTurnPrompt()])
    expect(result.steps).toBe(2)
    expect(result.usage).toMatchObject({ inputTokens: 40, outputTokens: 6 })
  })
})
