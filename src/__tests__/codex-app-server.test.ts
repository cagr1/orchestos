import { Database } from 'bun:sqlite'
import { describe, expect, spyOn, test } from 'bun:test'
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ContextSnapshot, WorktreeEntries } from '../chat/context-delta.ts'
import type { TimelineTurn } from '../dashboard/app/src/api/chat.ts'
import { classifyTurnActivity } from '../dashboard/app/src/components/thread/activity.ts'
import {
  appendLiveText,
  clearLiveText,
  getLiveText,
  replaceLiveText,
} from '../dashboard/chat-live.ts'
import { codexMcpThreadConfig, taskProposalFromStep } from '../mcp/adapters.ts'
import { continueTurnPrompt } from '../prompts/run-text.ts'
import { type ApprovalRequest, decideApproval } from '../run/approvals.ts'
import { AgentIdleError } from '../run/executors/agent-idle.ts'
import {
  CodexAppServer,
  type CodexAppServerThreadStore,
  codexContextHash,
  getCodexAppServer,
  releaseProjectFolders,
  stopCodexAppServers,
} from '../run/executors/codex-app-server.ts'
import { codexHomeRoots, codexTaskPermissionArgs } from '../run/executors/task-secret-paths.ts'

function fakeProcess(onRequest: (request: any, stdout: PassThrough) => void) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const child = new EventEmitter() as any
  child.stdin = stdin
  child.stdout = stdout
  child.stderr = new PassThrough()
  child.kill = () => {
    child.emit('exit', 0, null)
    return true
  }
  let pending = ''
  stdin.on('data', (chunk) => {
    pending += String(chunk)
    for (;;) {
      const end = pending.indexOf('\n')
      if (end < 0) break
      const line = pending.slice(0, end)
      pending = pending.slice(end + 1)
      if (!line) continue
      const request = JSON.parse(line)
      if (request.id !== undefined) onRequest(request, stdout)
    }
  })
  return child
}

function reply(stdout: PassThrough, request: any, result: unknown) {
  stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result })}\n`)
}

function store() {
  const rows = new Map<string, { threadId: string | null; contextHash: string | null }>()
  const api: CodexAppServerThreadStore = {
    get: (id) => rows.get(id) ?? { threadId: null, contextHash: null },
    set: (id, threadId, contextHash) => rows.set(id, { threadId, contextHash }),
  }
  return { api, rows }
}

describe('Codex app-server', () => {
  test('WIN.23 removing a project releases only idle servers, and only on Windows', async () => {
    const spawned: string[] = []
    const open = (home: string, answers: boolean) =>
      getCodexAppServer(home, 'fake', {}, store().api, {
        spawnProcess: () => {
          spawned.push(home)
          return fakeProcess((request, stdout) => {
            if (request.method === 'initialize') reply(stdout, request, {})
            if (request.method === 'skills/list' && answers) reply(stdout, request, { data: [] })
          })
        },
      })
    const idle = open('win23-idle', true)
    const busy = open('win23-busy', false)
    await idle.listSkills('/project')
    const waiting = busy.listSkills('/project').catch((error) => error)
    await Bun.sleep(20)
    expect([idle.isIdle(), busy.isIdle()]).toEqual([true, false])

    await releaseProjectFolders('darwin')
    await idle.listSkills('/project')
    expect(spawned).toEqual(['win23-idle', 'win23-busy'])

    await releaseProjectFolders('win32', 100)
    expect(busy.isIdle()).toBe(false)
    await idle.listSkills('/project')
    expect(spawned).toEqual(['win23-idle', 'win23-busy', 'win23-idle'])

    await stopCodexAppServers()
    expect(await waiting).toBeInstanceOf(Error)
  })

  test('WIN.23 a server opening a chat thread is not idle', async () => {
    let idleWhileOpening: boolean | undefined
    const server: CodexAppServer = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') {
            idleWhileOpening = server.isIdle()
            reply(stdout, request, {})
          }
          if (request.method === 'thread/start') {
            reply(stdout, request, { thread: { id: 't' } })
            queueMicrotask(() => {
              idleWhileOpening ||= server.isIdle()
              void server.kill()
            })
          }
        }),
    })
    await server
      .turn({ sessionId: 's', cwd: process.cwd(), systemPrompt: '', message: 'hi' })
      .catch(() => {})
    expect(idleWhileOpening).toBe(false)
    expect(server.isIdle()).toBe(true)
  })

  test('VER.1.2 taskTurn sends the web MCP config to its task thread', async () => {
    const calls: any[] = []
    const config = codexMcpThreadConfig({
      tools: ['verify_web'],
      root: '/web',
      previewDir: '/previews/task',
    })
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            stdout.write(
              `${JSON.stringify({ method: 'thread/tokenUsage/updated', params: { threadId: 't', turnId: 'u', tokenUsage: { last: { inputTokens: 1, outputTokens: 1 } } } })}\n`,
            )
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } })}\n`,
            )
          })
        }),
    })
    try {
      await server.taskTurn({
        cwd: '/web',
        prompt: 'verify',
        model: 'test',
        idleOptions: { recoverMs: 1000 },
        approvals: { runId: 'ver12', mode: 'auto-edit', requestApproval: async () => 'approve' },
        threadConfig: config,
      })
      expect(calls.find((call) => call.method === 'thread/start').params.config).toEqual(config)
      // Harness nativo 1: an ephemeral thread hides saved artifact paths (generated images) from the model.
      expect(calls.find((call) => call.method === 'thread/start').params.ephemeral).not.toBe(true)
    } finally {
      await server.kill()
    }
  })

  test('USO.60: tasks have network while ordinary chat does not', async () => {
    const policies: unknown[] = []
    let serverArgs: string[] = []
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      permissionArgs: codexTaskPermissionArgs(true),
      spawnProcess: (_binary, args) => {
        serverArgs = args
        return fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method !== 'turn/start') return
          policies.push(request.params.sandboxPolicy)
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            stdout.write(
              `${JSON.stringify({ method: 'thread/tokenUsage/updated', params: { threadId: 't', turnId: 'u', tokenUsage: { last: { inputTokens: 1, outputTokens: 1 } } } })}\n`,
            )
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } })}\n`,
            )
          })
        })
      },
    })
    try {
      await server.taskTurn({
        cwd: '/project',
        prompt: 'install dependencies',
        model: 'test',
        idleOptions: { recoverMs: 1000 },
        approvals: { runId: 'uso60', mode: 'auto-edit', requestApproval: async () => 'approve' },
      })
      await server.turn({
        sessionId: 'chat',
        cwd: '/project',
        systemPrompt: '',
        message: 'hello',
        idleOptions: { recoverMs: 1000 },
      })
      expect(serverArgs.find((arg) => arg.startsWith('permissions.orchestos='))).toContain(
        'network={enabled=true}',
      )
      expect(policies).toEqual([undefined, { type: 'readOnly', networkAccess: false }])
      expect(serverArgs).toContain('features.plugins=false')
      expect(serverArgs).toContain('features.remote_plugin=false')
    } finally {
      await server.kill()
    }
  })

  test('USO.38 r3: kill resolves when the app-server binary never started', async () => {
    const server = new CodexAppServer({
      binary: '/nonexistent/uso38-codex',
      env: {},
      store: store().api,
    })
    await expect(server.listSkills(process.cwd())).rejects.toThrow()
    const settled = await Promise.race([
      server.kill().then(() => 'resolved'),
      Bun.sleep(1000).then(() => 'pending'),
    ])
    expect(settled).toBe('resolved')
  })

  for (const hasGrandchild of [true, false]) {
    test(`USO.38 r2: ${hasGrandchild ? 'A kills a grandchild ignoring SIGTERM after its leader exits' : 'B a second kill waits for the pending termination'}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'uso38-r2-'))
      const pidFile = join(dir, 'grandchild.pid')
      let child: ChildProcessWithoutNullStreams | undefined
      const grandchildCode = `
        process.on('SIGTERM', () => {});
        require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
        setInterval(() => {}, 1000);
      `
      const server = new CodexAppServer({
        binary: 'fake',
        env: {},
        store: store().api,
        spawnProcess: () => {
          child = spawn(
            process.execPath,
            [
              '-e',
              `
              const { createInterface } = require('node:readline');
              ${hasGrandchild ? `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchildCode)}], { stdio: 'ignore' });` : "process.on('SIGTERM', () => {});"}
              setInterval(() => {}, 1000);
              createInterface({ input: process.stdin }).on('line', (line) => {
                const request = JSON.parse(line);
                if (request.id === undefined) return;
                const result = request.method === 'skills/list' ? { data: [] } : {};
                process.stdout.write(JSON.stringify({ id: request.id, result }) + '\\n');
              });
              `,
            ],
            { stdio: 'pipe', detached: process.platform !== 'win32' },
          )
          return child
        },
      })
      try {
        await server.listSkills(process.cwd())
        const pid = child!.pid!
        if (hasGrandchild) {
          const readyDeadline = performance.now() + 1000
          while (!Bun.file(pidFile).size && performance.now() < readyDeadline) await Bun.sleep(10)
          const grandchildPid = Number(readFileSync(pidFile, 'utf8'))
          expect(grandchildPid).toBeGreaterThan(0)
          const started = performance.now()
          await server.kill()
          while (performance.now() - started < 3000) {
            try {
              process.kill(grandchildPid, 0)
            } catch {
              break
            }
            await Bun.sleep(10)
          }
          expect(() => process.kill(grandchildPid, 0)).toThrow()
          expect(performance.now() - started).toBeLessThanOrEqual(3000)
        } else {
          const first = server.kill()
          await server.kill()
          expect(() => process.kill(pid, 0)).toThrow()
          await first
        }
      } finally {
        const exited =
          child && child.exitCode === null && child.signalCode === null
            ? once(child, 'exit')
            : Promise.resolve()
        if (child?.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {
            child.kill('SIGKILL')
          }
        }
        await exited
        await server.kill()
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  for (const ignoresSigterm of [true, false]) {
    // Windows no ofrece la espera POSIX de SIGKILL para hijos que ignoran SIGTERM.
    test.skipIf(process.platform === 'win32' && ignoresSigterm)(
      `USO.38: kill waits for ${ignoresSigterm ? 'SIGKILL when the child ignores SIGTERM' : 'a normal child to exit quickly'}`,
      async () => {
        let child: ChildProcessWithoutNullStreams | undefined
        const server = new CodexAppServer({
          binary: 'fake',
          env: {},
          store: store().api,
          spawnProcess: () => {
            child = spawn(
              process.execPath,
              [
                '-e',
                `
            const { createInterface } = require('node:readline');
            ${ignoresSigterm ? "process.on('SIGTERM', () => {});" : ''}
            setInterval(() => {}, 1000);
            createInterface({ input: process.stdin }).on('line', (line) => {
              const request = JSON.parse(line);
              if (request.id === undefined) return;
              const result = request.method === 'skills/list' ? { data: [] } : {};
              process.stdout.write(JSON.stringify({ id: request.id, result }) + '\\n');
            });
          `,
              ],
              { stdio: 'pipe', detached: process.platform !== 'win32' },
            )
            return child
          },
        })
        let deadline: ReturnType<typeof setTimeout> | undefined
        try {
          await server.listSkills(process.cwd())
          const pid = child!.pid!
          const started = performance.now()
          await Promise.race([
            server.kill(),
            new Promise<never>((_, reject) => {
              deadline = setTimeout(
                () => reject(new Error('kill did not resolve within 3500ms')),
                3500,
              )
            }),
          ])
          const elapsed = performance.now() - started
          if (ignoresSigterm) expect(elapsed).toBeGreaterThanOrEqual(1500)
          else expect(elapsed).toBeLessThan(1500)
          expect(elapsed).toBeLessThan(3500)
          expect(() => process.kill(pid, 0)).toThrow()
        } finally {
          clearTimeout(deadline)
          if (child && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit')
            child.kill('SIGKILL')
            await exited
          }
          await server.kill()
        }
      },
    )
  }

  test('CMD.3: cut grants the absolute gitdir only for that turn and preserves thread rules', async () => {
    const calls: any[] = []
    const gitDir = (cwd: string) => {
      expect(cwd).toBe('/project')
      return '/git-metadata/worktrees/project'
    }
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      gitDir,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 'cut' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'turn' } })
          queueMicrotask(() =>
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'cut', turn: { id: 'turn', status: 'completed' } } })}\n`,
            ),
          )
        }),
    })
    const turn = { sessionId: 's', cwd: '/project', idleOptions: { recoverMs: 1000 } }
    try {
      await server.turn({ ...turn, systemPrompt: 'Create tasks', message: 'hello' })
      await server.turn({ ...turn, systemPrompt: 'Close directly', message: '/cut', cut: true })
      await server.turn({ ...turn, systemPrompt: 'Create tasks', message: 'hello again' })
      const threads = calls.filter((call) => call.method === 'thread/start')
      expect(threads).toHaveLength(1)
      expect(threads[0].params.sandbox).toBe('read-only')
      expect(threads[0].params.developerInstructions).toBe('Create tasks')
      const turns = calls.filter((call) => call.method === 'turn/start')
      expect(turns[0].params.sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false })
      expect(turns[1].params.sandboxPolicy).toEqual({
        type: 'workspaceWrite',
        writableRoots: ['/project', '/git-metadata/worktrees/project', ...codexHomeRoots()],
        networkAccess: true,
      })
      expect(turns[1].params.input[0].text).toContain(
        '<orchestos-context-update>\nClose directly\n</orchestos-context-update>',
      )
      expect(turns[2].params.sandboxPolicy).toEqual({ type: 'readOnly', networkAccess: false })
    } finally {
      server.kill()
    }
  })

  test('USO.96: a resumed turn resends only the changed sections and new commits', async () => {
    const calls: any[] = []
    const saved = new Map<string, ContextSnapshot>()
    let head = 'h1'
    let worktree: WorktreeEntries = {}
    let stop: AbortController | undefined
    let thread = 0
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      context: { get: (id) => saved.get(id) ?? null, set: (id, state) => saved.set(id, state) },
      git: {
        head: () => head,
        commitsSince: (cwd, from) => (cwd === '/project' && from === 'h1' ? ['h2 fix: tasks'] : []),
        worktree: () => worktree,
        recentCommits: () => [],
      },
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: `th-${++thread}` } })
          if (request.method === 'turn/interrupt') reply(stdout, request, {})
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'turn' } })
          queueMicrotask(() => {
            stop?.abort()
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: request.params.threadId, turn: { id: 'turn', status: stop ? 'interrupted' : 'completed' } } })}\n`,
            )
          })
        }),
    })
    const system = (status: string) =>
      [
        'Assistant.',
        '',
        'Important: read files.',
        '',
        'Project state:',
        'Tasks (1 total):',
        `  - T1 [${status}]: a`,
      ].join('\n')
    const turn = {
      sessionId: 's',
      cwd: '/project',
      idleOptions: { recoverMs: 1000 },
      message: 'hello',
    }
    try {
      const first = await server.turn({ ...turn, systemPrompt: system('pending') })
      expect(saved.has('s')).toBe(false)
      first.commitContext?.()
      head = 'h2'
      worktree = { 'one.txt': '.M\0\x001:1' }
      const second = await server.turn({ ...turn, systemPrompt: system('done') })
      expect(saved.get('s')).toMatchObject({ head: 'h1', worktree: {} })
      second.commitContext?.()
      const text = calls.filter((call) => call.method === 'turn/start')[1].params.input[0].text
      expect(text).toStartWith('<orchestos-context-update>\nLast turn: under 1 min ago\n')
      expect(text).toContain('Git since last turn:\n  h2 fix: tasks')
      expect(text).toContain('Uncommitted changes since last turn:\n  modified: one.txt')
      expect(text).toContain('Tasks (1 total):\n  - T1 [done]: a')
      expect(text).not.toContain('Important: read files.')
      expect(saved.get('s')).toMatchObject({ system: system('done'), head: 'h2', worktree })

      const beforeStop = saved.get('s')
      worktree = { 'one.txt': '.M\0\x002:2' }
      stop = new AbortController()
      const cancelled = await server.turn({
        ...turn,
        systemPrompt: system('done'),
        signal: stop.signal,
      })
      cancelled.commitContext?.()
      expect(saved.get('s')).toEqual(beforeStop)
      stop = undefined

      const newThread = {
        ...turn,
        systemPrompt: system('done'),
        threadConfig: { web_search: 'live' } as const,
      }
      const retry = await server.turn({ ...newThread, transcript: 'Earlier turns\n' })
      retry.commitContext?.()
      const identical = await server.turn(newThread)
      identical.commitContext?.()
      const texts = calls
        .filter((call) => call.method === 'turn/start')
        .map((call) => call.params.input[0].text)
      expect(texts[0]).toBe('hello')
      expect(texts[2]).toContain(
        'Last turn: under 1 min ago\nUncommitted changes since last turn:\n  changed again: one.txt',
      )
      expect(texts[3]).toBe(
        '<orchestos-context-update>\nUncommitted changes since last turn:\n  changed again: one.txt\n</orchestos-context-update>\n\nEarlier turns\nhello',
      )
      expect(texts[4]).toBe('hello')
    } finally {
      server.kill()
    }
  })

  test('USO.96: a failed turn does not mark its context as delivered', async () => {
    const calls: any[] = []
    const saved = new Map<string, { system: string; head: string | null; at: string }>()
    let status = 'completed'
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      context: { get: (id) => saved.get(id) ?? null, set: (id, state) => saved.set(id, state) },
      git: {
        head: () => 'h1',
        commitsSince: () => [],
        worktree: () => ({}),
        recentCommits: () => [],
      },
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize' || request.method === 'turn/interrupt')
            reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 'th' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'turn' } })
          queueMicrotask(() =>
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'th', turn: { id: 'turn', status, error: status === 'failed' ? { message: 'boom' } : undefined } } })}\n`,
            ),
          )
        }),
    })
    const system = (task: string) =>
      ['Assistant.', '', 'Tasks (1 total):', `  - T1 [${task}]: a`].join('\n')
    const turn = {
      sessionId: 's',
      cwd: '/project',
      idleOptions: { recoverMs: 1000 },
      message: 'hello',
    }
    try {
      const first = await server.turn({ ...turn, systemPrompt: system('pending') })
      first.commitContext?.()
      status = 'failed'
      await server.turn({ ...turn, systemPrompt: system('done') }).catch(() => {})
      expect(saved.get('s')?.system).toBe(system('pending'))
      status = 'completed'
      await server.turn({ ...turn, systemPrompt: system('done') })
      const retry = calls.filter((call) => call.method === 'turn/start')[2].params.input[0].text
      expect(retry).toContain('T1 [done]')
    } finally {
      server.kill()
    }
  })

  test('NORTE.2.3: existing read-only thread gains and loses write access per turn', async () => {
    const calls: any[] = []
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 'dev' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'turn' } })
          queueMicrotask(() =>
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'dev', turn: { id: 'turn', status: 'completed' } } })}\n`,
            ),
          )
        }),
    })
    const turn = {
      sessionId: 's',
      cwd: '/project',
      idleOptions: { recoverMs: 1000 },
      systemPrompt: 'system',
      message: 'hello',
    }
    try {
      for (const canEdit of [false, true, false]) await server.turn({ ...turn, canEdit })
      expect(calls.filter((call) => call.method === 'thread/start')).toHaveLength(1)
      expect(calls.find((call) => call.method === 'thread/start').params.sandbox).toBe('read-only')
      expect(
        calls
          .filter((call) => call.method === 'turn/start')
          .map((call) => call.params.sandboxPolicy),
      ).toEqual([
        { type: 'readOnly', networkAccess: false },
        {
          type: 'workspaceWrite',
          writableRoots: ['/project', ...codexHomeRoots()],
          networkAccess: false,
        },
        { type: 'readOnly', networkAccess: false },
      ])
      await server.turn({ ...turn, sessionId: 'new-dev', canEdit: true })
      expect(calls.filter((call) => call.method === 'thread/start').at(-1).params.sandbox).toBe(
        'workspace-write',
      )
    } finally {
      await server.kill()
    }
  })

  test.each([
    { content: [{ type: 'text', text: 'preview-shot:x.png' }] },
    {
      content: [
        { type: 'image', data: 'image-base64', mimeType: 'image/png' },
        { type: 'text', text: 'preview-shot:x.png' },
      ],
    },
    { structuredContent: { content: [{ type: 'text', text: 'preview-shot:x.png' }] } },
  ])('USO.21: MCP result text reaches the completed step (%j)', async (result) => {
    const steps: Array<{ output?: string }> = []
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            stdout.write(
              `${JSON.stringify({
                method: 'item/completed',
                params: {
                  threadId: 't',
                  turnId: 'u',
                  item: {
                    type: 'mcpToolCall',
                    server: 'orchestos',
                    tool: 'preview_screenshot',
                    status: 'completed',
                    result,
                  },
                },
              })}\n`,
            )
            stdout.write(
              `${JSON.stringify({
                method: 'turn/completed',
                params: { threadId: 't', turn: { id: 'u', status: 'completed' } },
              })}\n`,
            )
          })
        }),
    })
    try {
      await server.turn({
        sessionId: 'preview-result',
        cwd: '/p',
        systemPrompt: '',
        message: 'capture preview',
        idleOptions: { recoverMs: 1000 },
        onStep: (step) => {
          if (step.type === 'tool_use') steps.push(step)
        },
      })
      expect(steps).toHaveLength(1)
      expect(steps[0]?.output).toBe('preview-shot:x.png')
    } finally {
      server.kill()
    }
  })

  test('AUD.22: late exit and error from a stopped child cannot break its replacement', async () => {
    const children: ReturnType<typeof fakeProcess>[] = []
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () => {
        const child = fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
        })
        child.kill = () => true
        children.push(child)
        return child
      },
    })
    try {
      await (server as any).ensureReady()
      server.kill()
      await (server as any).ensureReady()
      const pending = (server as any).request('test', {}, 1000)
      const rejection = pending.catch((error: Error) => error)
      children[0].emit('error', new Error('old child error'))
      children[0].emit('exit', 0, null)
      const id = (server as any).nextId - 1
      reply(children[1].stdout, { id }, { ok: true })
      expect(await rejection).toEqual({ ok: true })
      expect((server as any).child).toBe(children[1])
    } finally {
      server.kill()
    }
  })

  test('AUD.22: removing all tools starts a replacement thread without config', async () => {
    const calls: any[] = []
    let starts = 0
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: `tools-${++starts}` } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'u' } })
            queueMicrotask(() =>
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: request.params.threadId, turn: { id: 'u', status: 'completed' } } })}\n`,
              ),
            )
          }
        }),
    })
    try {
      const base = {
        sessionId: 's',
        cwd: '/p',
        systemPrompt: '',
        message: 'hello',
        idleOptions: { recoverMs: 1000 },
      }
      await server.turn({
        ...base,
        threadConfig: codexMcpThreadConfig({ tools: ['create_task'], root: '/p' }),
      })
      const result = await server.turn(base)
      const requests = calls.filter((call) => call.method === 'thread/start')
      expect(requests).toHaveLength(2)
      expect(requests[1].params.config).toBeUndefined()
      expect((server as any).toolOffered.get(result.threadId)).toBe('')
    } finally {
      server.kill()
    }
  })

  test('completed agent messages do not repeat streamed text around a tool call', async () => {
    const sessionId = 'codex-live-tool-regression'
    const first = 'Voy a consultar el estado del proyecto antes de crear la tarea solicitada.'
    const second = 'He enviado la tarea para añadir la línea solicitada al archivo del proyecto.'
    let tools = 0
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            const send = (method: string, params: Record<string, unknown>) =>
              stdout.write(
                `${JSON.stringify({ method, params: { threadId: 't', turnId: 'u', ...params } })}\n`,
              )
            for (const [id, text] of [
              ['a', first],
              ['b', second],
            ] as const) {
              send('item/started', { item: { id, type: 'agentMessage' } })
              send('item/agentMessage/delta', { itemId: id, delta: text.slice(0, 20) })
              send('item/agentMessage/delta', { itemId: id, delta: text.slice(20) })
              send('item/completed', { item: { id, type: 'agentMessage', text } })
              if (id === 'a')
                send('item/completed', {
                  item: {
                    id: 'tool',
                    type: 'mcpToolCall',
                    server: 'orchestos',
                    tool: 'create_task',
                    arguments: { description: 'Add the requested line' },
                    status: 'completed',
                  },
                })
            }
            send('turn/completed', { turn: { id: 'u', status: 'completed' } })
          })
        }),
    })
    try {
      const result = await server.turn({
        sessionId,
        cwd: '/p',
        systemPrompt: '',
        message: 'create the task',
        idleOptions: { recoverMs: 1000 },
        onDelta: (delta) => appendLiveText(sessionId, 'u', delta),
        onStep: (step) => {
          if (step.type === 'text' && step.detail) replaceLiveText(sessionId, 'u', step.detail)
          if (step.type === 'tool_use') tools++
        },
      })
      expect(tools).toBe(1)
      expect(result.text).toBe(`${first}\n\n${second}`)
      expect(getLiveText(sessionId)?.text).toBe(result.text)
    } finally {
      server.kill()
      clearLiveText(sessionId, 'u')
    }
  })

  test('Stop interrupts from turn/started even before the turn/start reply arrives', async () => {
    const controller = new AbortController()
    let interrupted = false
    let startReplied = false
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'pending-start' } })
          if (request.method === 'turn/start') {
            stdout.write(
              `${JSON.stringify({ method: 'turn/started', params: { threadId: 'pending-start', turn: { id: 'pending-turn' } } })}\n`,
            )
            setTimeout(() => {
              startReplied = true
              reply(stdout, request, { turn: { id: 'pending-turn' } })
            }, 20)
          }
          if (request.method === 'turn/interrupt') {
            interrupted = !startReplied
            reply(stdout, request, {})
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'pending-start', turn: { id: 'pending-turn', status: 'interrupted' } } })}\n`,
            )
          }
        }),
    })
    try {
      await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'question',
        idleOptions: { recoverMs: 1000 },
        signal: controller.signal,
        onStep: (step) => {
          if (step.notice?.kind === 'no-response') controller.abort()
        },
      })
      expect(interrupted).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 30))
    } finally {
      server.kill()
    }
  })

  test('Stop finishes and logs after the grace period without completion; shared process is not killed', async () => {
    const controller = new AbortController()
    const stopTimeoutMs = 20
    let child: any
    let killed = 0
    let interrupts = 0
    let stoppedAt = 0
    const log = spyOn(console, 'warn').mockImplementation(() => {})
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      stopTimeoutMs,
      spawnProcess: () => {
        child = fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'no-completion' } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'stop-timeout' } })
            setTimeout(() => {
              stoppedAt = performance.now()
              controller.abort()
            }, 0)
          }
          if (request.method === 'turn/interrupt') {
            interrupts++
            reply(stdout, request, {})
          }
        })
        const kill = child.kill
        child.kill = () => {
          killed++
          return kill()
        }
        return child
      },
    })
    try {
      const result = await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'question',
        idleOptions: { recoverMs: 100 },
        signal: controller.signal,
      })
      expect(result.text).toBe('')
      expect(performance.now() - stoppedAt).toBeGreaterThanOrEqual(stopTimeoutMs - 5)
      expect(interrupts).toBe(1)
      expect(killed).toBe(0)
      expect(log.mock.calls[0]?.[0]).toContain('did not finish within 0.02s')
    } finally {
      log.mockRestore()
      server.kill()
    }
  })

  test('abort interrupts only the active turn, retains partial and keeps shared server alive', async () => {
    const calls: any[] = []
    const controller = new AbortController()
    let child: any
    let killed = 0
    let spawned = 0
    let nextTurn = 0
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () => {
        spawned++
        child = fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'thread-stop' } })
          if (request.method === 'turn/start') {
            const id = `stop-${++nextTurn}`
            reply(stdout, request, { turn: { id } })
            stdout.write(
              `${JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread-stop', turnId: id, delta: 'partial' } })}\n`,
            )
            if (nextTurn === 2)
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-stop', turn: { id, status: 'completed' } } })}\n`,
              )
          }
          if (request.method === 'turn/interrupt') {
            reply(stdout, request, {})
            stdout.write(
              `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-stop', turn: { id: 'stop-1', status: 'interrupted' } } })}\n`,
            )
          }
        })
        const kill = child.kill
        child.kill = () => {
          killed++
          return kill()
        }
        return child
      },
    })
    try {
      const input = {
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'question',
        idleOptions: { recoverMs: 1000 },
      }
      const first = await server.turn({
        ...input,
        signal: controller.signal,
        onDelta: () => controller.abort(),
      })
      expect(first.text).toBe('partial')
      expect(calls.filter((r) => r.method === 'turn/interrupt').map((r) => r.params)).toEqual([
        { threadId: 'thread-stop', turnId: 'stop-1' },
      ])
      expect(killed).toBe(0)
      const second = await server.turn(input)
      expect(second.text).toBe('partial')
      expect(spawned).toBe(1)
      expect(calls.filter((r) => r.method === 'turn/start')).toHaveLength(2)
    } finally {
      child.kill()
    }
  })

  test('ignores only the generated Now line when hashing context', () => {
    expect(codexContextHash('rules\nNow: today')).toBe(codexContextHash('rules\nNow: tomorrow'))
    expect(codexContextHash('task: update timeout title')).not.toBe(
      codexContextHash('task: update request title'),
    )
  })

  const codexBinary = Bun.which('codex')

  test.skipIf(!codexBinary)(
    'protocol method and notification names exist in installed generated types',
    () => {
      const outputDir = mkdtempSync(join(tmpdir(), 'orchestos-codex-protocol-'))
      try {
        const generated = Bun.spawnSync([
          codexBinary!,
          'app-server',
          'generate-ts',
          '--out',
          outputDir,
        ])
        expect(generated.exitCode, new TextDecoder().decode(generated.stderr)).toBe(0)
        const requests = readFileSync(join(outputDir, 'ClientRequest.ts'), 'utf8')
        const notifications = readFileSync(join(outputDir, 'ServerNotification.ts'), 'utf8')
        const interruptParams = readFileSync(
          join(outputDir, 'v2', 'TurnInterruptParams.ts'),
          'utf8',
        )
        expect(requests).toContain('"method": "thread/start"')
        expect(requests).toContain('"method": "thread/resume"')
        expect(requests).toContain('"method": "turn/start"')
        expect(requests).toContain('"method": "turn/interrupt"')
        expect(notifications).toContain('"method": "item/agentMessage/delta"')
        expect(notifications).toContain('"method": "item/reasoning/summaryTextDelta"')
        expect(notifications).toContain('"method": "thread/tokenUsage/updated"')
        expect(notifications).toContain('"method": "turn/completed"')
        expect(interruptParams).toContain('turnId: string')
      } finally {
        rmSync(outputDir, { recursive: true, force: true })
      }
    },
  )

  test('streams ordered deltas; subsequent turn reuses the live thread and sends only the new message', async () => {
    const calls: any[] = []
    const saved = store()
    let n = 0
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: saved.api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, {
              thread: { id: 'thread-1', model: 'gpt-6-luna' },
              model: 'gpt-6-luna',
            })
          if (request.method === 'turn/start') {
            const id = `turn-${++n}`
            reply(stdout, request, { turn: { id } })
            queueMicrotask(() => {
              for (const delta of ['uno ', 'dos ', 'tres'])
                stdout.write(
                  `${JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: id, delta } })}\n`,
                )
              stdout.write(
                `${JSON.stringify({ method: 'thread/tokenUsage/updated', params: { threadId: 'thread-1', turnId: id, tokenUsage: { last: { inputTokens: 5, cachedInputTokens: 2, cacheWriteInputTokens: 1, outputTokens: 3 } } } })}\n`,
              )
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id, status: 'completed' } } })}\n`,
              )
            })
          }
        }),
    })
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const phases = () =>
        log.mock.calls.map(([line]) => JSON.parse(String(line).replace('[codex-turn] ', '')))
      const deltas: string[] = []
      const first = await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'first',
        transcript: 'Conversation so far\nUser: prior\nCurrent message:\n',
        idleOptions: { recoverMs: 1000 },
        onDelta: (x) => deltas.push(x),
      })
      expect(phases().map((phase) => phase.event)).toEqual([
        'thread-start',
        'turn-start',
        'first-delta',
        'turn-completed',
      ])
      const firstPhases = phases()
      expect(
        firstPhases.every(
          (phase) => phase.threadId === 'thread-1' && Number.isFinite(phase.ms) && phase.ms >= 0,
        ),
      ).toBe(true)
      expect(firstPhases.map((phase) => phase.ms)).toEqual(
        firstPhases.map((phase) => phase.ms).sort((a, b) => a - b),
      )
      expect(
        firstPhases.every(
          (phase) =>
            Object.keys(phase).sort().join(',') ===
            (['turn-completed', 'turn-error'].includes(phase.event)
              ? 'dropped,event,ms,notifications,stderrBytes,stdoutBytes,threadId'
              : 'event,ms,threadId'),
        ),
      ).toBe(true)
      log.mockClear()
      const second = await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'second',
        transcript: 'must not duplicate',
        idleOptions: { recoverMs: 1000 },
      })
      expect(phases().map((phase) => phase.event)).toEqual([
        'turn-start',
        'first-delta',
        'turn-completed',
      ])
      expect(deltas).toEqual(['uno ', 'dos ', 'tres'])
      expect(first.text).toBe('uno dos tres')
      expect(first.inputTokens).toBe(3)
      expect(first.cacheReadTokens).toBe(2)
      expect(first.cacheWriteTokens).toBe(1)
      expect(second.text).toBe('uno dos tres')
      expect(calls.filter((x) => x.method === 'thread/resume')).toHaveLength(0)
      expect(calls.filter((x) => x.method === 'thread/start')).toHaveLength(1)
      expect(calls.filter((x) => x.method === 'turn/start')[0].params.input[0].text).toBe(
        'Conversation so far\nUser: prior\nCurrent message:\nfirst',
      )
      expect(calls.filter((x) => x.method === 'turn/start')[1].params.input).toEqual([
        { type: 'text', text: 'second' },
      ])
    } finally {
      log.mockRestore()
      server.kill()
    }
  })

  test('drains large chat stderr and counts bytes per turn without logging its text', async () => {
    let child: ReturnType<typeof fakeProcess>
    let turn = 0
    const payload = Buffer.alloc(256 * 1024, 'x')
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () => {
        child = fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method === 'turn/start') {
            const id = `u-${++turn}`
            reply(stdout, request, { turn: { id } })
            setTimeout(() => {
              child.stderr.write(payload, () => {
                stdout.write(
                  `${JSON.stringify({ method: 'turn/completed', params: { threadId: 't', turn: { id, status: 'completed' } } })}\n`,
                )
              })
            }, 0)
          }
        })
        return child
      },
    })
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let i = 0; i < 2; i++)
        await server.turn({
          sessionId: 's',
          cwd: '/p',
          systemPrompt: 'rules',
          message: 'm',
          idleOptions: { recoverMs: 1000 },
        })
      const phases = log.mock.calls
        .filter(([line]) => String(line).startsWith('[codex-turn] '))
        .map(([line]) => JSON.parse(String(line).replace('[codex-turn] ', '')))
      const completed = phases.filter((phase) => phase.event === 'turn-completed')
      expect(completed).toHaveLength(2)
      for (const phase of completed) {
        expect(phase.stderrBytes).toBe(payload.length)
        expect(phase.stdoutBytes).toBeGreaterThan(0)
        expect(phase.notifications).toEqual({ 'turn/completed': 1 })
        expect(phase.dropped).toEqual({})
      }
      expect(JSON.stringify(phases)).not.toContain('xxxxxxxx')
    } finally {
      log.mockRestore()
      server.kill()
    }
  })

  test('counts foreign turn deltas before filtering and keeps them out of the callback', async () => {
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'u' } })
            setTimeout(() => {
              const send = (method: string, params: unknown) =>
                stdout.write(`${JSON.stringify({ method, params })}\n`)
              send('item/agentMessage/delta', {
                threadId: 't',
                turnId: 'foreign',
                delta: 'private foreign text',
              })
              send('item/agentMessage/delta', {
                threadId: 'other',
                turnId: 'u',
                delta: 'other thread',
              })
              send('item/agentMessage/delta', { threadId: 't', turnId: 'u', delta: 123 })
              send('item/agentMessage/delta', { threadId: 't', turnId: 'u', delta: 'ok' })
              send('turn/completed', { threadId: 't', turn: { id: 'u', status: 'completed' } })
            }, 0)
          }
        }),
    })
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const deltas: string[] = []
    try {
      const result = await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'm',
        idleOptions: { recoverMs: 1000 },
        onDelta: (delta) => deltas.push(delta),
      })
      expect(deltas).toEqual(['ok'])
      expect(result.text).toBe('ok')
      const completed = log.mock.calls
        .filter(([line]) => String(line).startsWith('[codex-turn] '))
        .map(([line]) => JSON.parse(String(line).replace('[codex-turn] ', '')))
        .find((phase) => phase.event === 'turn-completed')
      expect(completed.notifications).toEqual({ 'item/agentMessage/delta': 4, 'turn/completed': 1 })
      expect(completed.dropped).toEqual({
        'turnId-mismatch': 1,
        'no-state': 1,
        'no-delta-string': 1,
      })
      expect(JSON.stringify(completed)).not.toContain('private foreign text')
    } finally {
      log.mockRestore()
      server.kill()
    }
  })

  test('remote error ending in timed out is not reported as a local timeout', async () => {
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'thread-private' } })
          if (request.method === 'turn/start')
            stdout.write(
              `${JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -1, message: 'secret words timed out' } })}\n`,
            )
        }),
    })
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(
        server.turn({
          sessionId: 's',
          cwd: '/p',
          systemPrompt: 'rules',
          message: 'private message',
          idleOptions: { recoverMs: 1000 },
        }),
      ).rejects.toThrow('secret words timed out')
      const codexLines = log.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.startsWith('[codex-turn] '))
      expect(codexLines.some((line) => line.includes('secret'))).toBe(false)
      expect(codexLines.some((line) => line.includes('"event":"turn-error"'))).toBe(true)
      expect(codexLines.some((line) => line.includes('"kind":"error"'))).toBe(true)
      expect(codexLines.some((line) => line.includes('"method"'))).toBe(false)
    } finally {
      log.mockRestore()
      server.kill()
    }
  })

  test('CX.6.1 — el costo suma cada llamada del turno; el contexto es el del último evento', async () => {
    const usageEvent = (
      id: string,
      input: number,
      cached: number,
      total: number,
      window: number | null,
    ) =>
      `${JSON.stringify({ method: 'thread/tokenUsage/updated', params: { threadId: 'thread-1', turnId: id, tokenUsage: { last: { totalTokens: total, inputTokens: input, cachedInputTokens: cached, cacheWriteInputTokens: 0, outputTokens: 0 }, modelContextWindow: window } } })}\n`
    const run = async (window: number | null) => {
      const server = new CodexAppServer({
        binary: 'codex',
        env: {},
        store: store().api,
        spawnProcess: () =>
          fakeProcess((request, stdout) => {
            if (request.method === 'initialize') reply(stdout, request, {})
            if (request.method === 'thread/start')
              reply(stdout, request, { thread: { id: 'thread-1', model: 'm' }, model: 'm' })
            if (request.method === 'turn/start') {
              reply(stdout, request, { turn: { id: 'turn-1' } })
              queueMicrotask(() => {
                stdout.write(usageEvent('turn-1', 23567, 0, 23623, window))
                stdout.write(usageEvent('turn-1', 23833, 0, 23919, window))
                stdout.write(usageEvent('turn-1', 32529, 11648, 32569, window))
                stdout.write(
                  `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } })}\n`,
                )
              })
            }
          }),
      })
      const result = await server.turn({
        sessionId: 's',
        cwd: '/p',
        systemPrompt: 'rules',
        message: 'm',
        idleOptions: { recoverMs: 1000 },
      })
      server.kill()
      return result
    }
    const measured = await run(258400)
    expect(measured.inputTokens + measured.cacheReadTokens).toBe(79929)
    expect(measured.cacheReadTokens).toBe(11648)
    expect(measured.contextUsed).toBe(32569)
    expect(measured.contextWindow).toBe(258400)
    expect((await run(null)).contextWindow).toBeNull()
  })

  test('AT.20 — threadConfig va en thread/start y la llamada MCP real (codex-cli 0.163.0) llega como paso create_task', async () => {
    const calls: any[] = []
    const fixture = await Bun.file(
      join(import.meta.dir, '..', 'mcp', '__fixtures__', 'codex-create-task-completed.json'),
    ).json()
    const steps: any[] = []
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'thread-1' } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'turn-1' } })
            queueMicrotask(() => {
              fixture.params.threadId = 'thread-1'
              fixture.params.turnId = 'turn-1'
              stdout.write(`${JSON.stringify(fixture)}\n`)
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } })}\n`,
              )
            })
          }
        }),
    })
    const threadConfig = codexMcpThreadConfig({ tools: ['create_task'], root: '/p' })
    await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'rules',
      message: 'm',
      threadConfig,
      idleOptions: { recoverMs: 1000 },
      onStep: (step) => steps.push(step),
    })
    expect(calls.find((x) => x.method === 'thread/start').params.config).toEqual(threadConfig)
    expect(steps.map((step) => taskProposalFromStep(step)).filter(Boolean)).toEqual([
      {
        ok: true,
        args: {
          title: 'Create hello.txt',
          description: 'Create hello.txt in the project root containing exactly hi.',
          outputs: ['hello.txt'],
        },
      },
    ])
  })

  test('AT.20 — cambio de modo: hilo ya reanudado sin herramienta se reabre con ella y transcripción', async () => {
    const calls: any[] = []
    const steps: any[] = []
    let started = 0
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: `thread-${++started}` } })
          if (request.method === 'turn/start') {
            const threadId = request.params.threadId
            reply(stdout, request, { turn: { id: 'turn-1' } })
            queueMicrotask(() =>
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId, turn: { id: 'turn-1', status: 'completed' } } })}\n`,
              ),
            )
          }
        }),
    })
    const base = {
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'rules',
      idleOptions: { recoverMs: 1000 },
    }
    await server.turn({ ...base, message: 'one' })
    await server.turn({
      ...base,
      message: 'two',
      transcript: 'earlier turns\n',
      threadConfig: codexMcpThreadConfig({ tools: ['create_task'], root: '/p' }),
      onStep: (step) => steps.push(step),
    })
    const starts = calls.filter((x) => x.method === 'thread/start')
    expect(starts).toHaveLength(2)
    expect(starts[0].params.config).toBeUndefined()
    expect(starts[1].params.config).toEqual(
      codexMcpThreadConfig({ tools: ['create_task'], root: '/p' }),
    )
    expect(calls.filter((x) => x.method === 'thread/resume')).toHaveLength(0)
    const secondTurn = calls.filter((x) => x.method === 'turn/start')[1]
    expect(secondTurn.params.threadId).toBe('thread-2')
    expect(secondTurn.params.input[0].text).toContain('earlier turns')
    expect(steps.some((s) => String(s.label).includes('restarted to change its tools'))).toBe(true)
    // Mismo estado de herramienta en el turno siguiente: sin reabrir.
    await server.turn({
      ...base,
      message: 'three',
      threadConfig: codexMcpThreadConfig({ tools: ['create_task'], root: '/p' }),
    })
    expect(calls.filter((x) => x.method === 'thread/start')).toHaveLength(2)
    server.kill()
  })

  test('UI.24.7.1 — dos agentMessage del mismo turno se separan con una línea en blanco', async () => {
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'thread-1', model: 'm' }, model: 'm' })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'turn-1' } })
            queueMicrotask(() => {
              const send = (method: string, params: unknown) =>
                stdout.write(`${JSON.stringify({ method, params })}\n`)
              const base = { threadId: 'thread-1', turnId: 'turn-1' }
              send('item/agentMessage/delta', { ...base, itemId: 'a', delta: 'Voy a correr `ls`.' })
              send('item/agentMessage/delta', { ...base, itemId: 'b', delta: 'Hay 8 entradas.' })
              send('item/agentMessage/delta', { ...base, itemId: 'b', delta: ' Fin.' })
              send('turn/completed', {
                threadId: 'thread-1',
                turn: { id: 'turn-1', status: 'completed' },
              })
            })
          }
        }),
    })
    const deltas: string[] = []
    const result = await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'rules',
      message: 'm',
      idleOptions: { recoverMs: 1000 },
      onDelta: (x) => deltas.push(x),
    })
    expect(result.text).toBe('Voy a correr `ls`.\n\nHay 8 entradas. Fin.')
    expect(deltas.join('')).toBe(result.text)
    server.kill()
  })

  test('UI.24.6a — imagePaths entran al turn/start como ítems localImage', async () => {
    const calls: any[] = []
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          calls.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'u' } })
            queueMicrotask(() =>
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } })}\n`,
              ),
            )
          }
        }),
    })
    await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'rules',
      message: 'look',
      imagePaths: ['/tmp/a.png', '/tmp/b.jpg'],
      idleOptions: { recoverMs: 1000 },
    })
    expect(calls.find((x) => x.method === 'turn/start').params.input).toEqual([
      { type: 'text', text: 'look' },
      { type: 'localImage', path: '/tmp/a.png' },
      { type: 'localImage', path: '/tmp/b.jpg' },
    ])
    server.kill()
  })

  test('relaunch resumes persisted thread and changed context is sent as an update block', async () => {
    const saved = store()
    const requests: any[] = []
    const launch = () =>
      new CodexAppServer({
        binary: 'codex',
        env: {},
        store: saved.api,
        spawnProcess: () =>
          fakeProcess((request, stdout) => {
            requests.push(request)
            if (request.method === 'initialize') reply(stdout, request, {})
            if (request.method === 'thread/start')
              reply(stdout, request, { thread: { id: 'thread-persisted' }, model: 'gpt-6-luna' })
            if (request.method === 'thread/resume')
              reply(stdout, request, { thread: { id: 'thread-persisted' } })
            if (request.method === 'turn/start') {
              const id = 'turn'
              reply(stdout, request, { turn: { id } })
              queueMicrotask(() =>
                stdout.write(
                  `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-persisted', turn: { id, status: 'completed' } } })}\n`,
                ),
              )
            }
          }),
      })
    const firstServer = launch()
    await firstServer.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'system\nNow: 2026-09-28 10:00',
      message: 'one',
      idleOptions: { recoverMs: 1000 },
    })
    firstServer.kill()
    const server = launch()
    await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'system\nNow: 2026-09-28 11:00',
      message: 'two',
      transcript: 'must not duplicate',
      idleOptions: { recoverMs: 1000 },
    })
    expect(requests.filter((x) => x.method === 'thread/resume')[0].params).toMatchObject({
      threadId: 'thread-persisted',
      excludeTurns: true,
      sandbox: 'read-only',
      approvalPolicy: 'never',
    })
    expect(requests.filter((x) => x.method === 'turn/start')[1].params.input[0].text).toBe('two')
    await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'changed rules\nNow: 2026-09-28 11:01',
      message: 'three',
      idleOptions: { recoverMs: 1000 },
    })
    expect(requests.filter((x) => x.method === 'turn/start')[2].params.input[0].text).toContain(
      '<orchestos-context-update>',
    )
    server.kill()
  })

  test('expired persisted thread starts a replacement with the full developer prompt', async () => {
    const saved = store()
    saved.api.set('s', 'thread-expired', 'old-context-hash')
    const requests: any[] = []
    const steps: any[] = []
    const server = new CodexAppServer({
      binary: 'codex',
      env: {},
      store: saved.api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          requests.push(request)
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/resume')
            stdout.write(
              `${JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32000, message: 'thread not found' } })}\n`,
            )
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'thread-replacement', model: 'gpt-6-luna' } })
          if (request.method === 'turn/start') {
            reply(stdout, request, { turn: { id: 'turn-new' } })
            queueMicrotask(() =>
              stdout.write(
                `${JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-replacement', turn: { id: 'turn-new', status: 'completed' } } })}\n`,
              ),
            )
          }
        }),
    })
    await server.turn({
      sessionId: 's',
      cwd: '/p',
      systemPrompt: 'current system prompt',
      message: 'new user message',
      transcript: 'Conversation so far\nUser: earlier\nCurrent message:\n',
      idleOptions: { recoverMs: 1000 },
      onStep: (step) => steps.push(step),
    })
    expect(requests.filter((x) => x.method === 'thread/start')).toHaveLength(1)
    expect(requests.find((x) => x.method === 'thread/start').params.developerInstructions).toBe(
      'current system prompt',
    )
    expect(requests.find((x) => x.method === 'turn/start').params.input).toEqual([
      {
        type: 'text',
        text: 'Conversation so far\nUser: earlier\nCurrent message:\nnew user message',
      },
    ])
    expect(saved.api.get('s')).toEqual({
      threadId: 'thread-replacement',
      contextHash: codexContextHash('current system prompt'),
    })
    expect(steps).toContainEqual(
      expect.objectContaining({
        type: 'reasoning',
        label: 'Codex thread expired — started a new one (earlier turns were resent)',
      }),
    )
    server.kill()
  })
})

for (const scenario of ['retry', 'quota', 'quota-future', 'timeout', 'normal'] as const) {
  test(`CHAT.3 ${scenario}: notices arrive before completion`, async () => {
    const clock = appServerClock()
    const resetAt = new Date()
    resetAt.setHours(23, 59, 0, 0)
    if (scenario === 'quota-future') resetAt.setDate(resetAt.getDate() + 2)
    const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method === 'turn/interrupt') reply(stdout, request, {})
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            const send = (method: string, params: any) =>
              stdout.write(`${JSON.stringify({ method, params })}\n`)
            send('turn/started', { threadId: 't', turn: { id: 'u' } })
            if (scenario === 'retry')
              send('error', {
                threadId: 't',
                turnId: 'u',
                willRetry: true,
                error: { message: 'stream disconnected — reconnecting 1/5' },
              })
            if (scenario === 'quota' || scenario === 'quota-future')
              send('account/rateLimits/updated', {
                rateLimits: {
                  primary: { usedPercent: 100, resetsAt: resetAt.getTime() / 1000 },
                  secondary: { usedPercent: 30 },
                },
              })
            if (scenario !== 'timeout')
              queueMicrotask(() => {
                if (scenario === 'normal')
                  send('item/agentMessage/delta', { threadId: 't', turnId: 'u', delta: 'ok' })
                send('turn/completed', { threadId: 't', turn: { id: 'u', status: 'completed' } })
              })
          })
        }),
    })
    try {
      const pending = server.turn({
        sessionId: 's',
        cwd: '/p',
        model: 'gpt-test',
        systemPrompt: '',
        message: 'hello',
        idleOptions: clock.idleOptions,
        onStep: (step) => steps.push(step),
      })
      if (scenario === 'timeout') {
        const rejected = pending.catch((error) => error)
        await clock.advance(0)
        await clock.advance(302_000)
        expect(await rejected).toMatchObject({ message: 'No agent activity for 5 min' })
      } else await pending
      expect(steps.find((step) => step.notice?.kind === 'no-response')?.notice?.message).toContain(
        'gpt-test',
      )
      const notices = steps.flatMap((step) =>
        step.notice && step.notice.kind !== 'no-response' ? [step.notice] : [],
      )
      if (scenario === 'normal') expect(notices).toEqual([])
      if (scenario === 'retry')
        expect(notices[0]).toMatchObject({
          kind: 'retrying',
          message: 'stream disconnected — reconnecting 1/5',
        })
      if (scenario === 'quota' || scenario === 'quota-future')
        expect(notices[0]?.message).toBe(
          `Codex usage limit reached — resets at ${scenario === 'quota-future' ? `${resetAt.toLocaleDateString('en-US')} ` : ''}23:59`,
        )
      if (scenario === 'timeout') expect(notices).toEqual([])
    } finally {
      server.kill()
    }
  })
}

for (const scenario of ['system-error', 'no-auth', 'healthy', 'unknown-enums'] as const) {
  test(`CHAT.3 status diagnostics ${scenario}: safe values and truthful timeout`, async () => {
    const clock = appServerClock()
    const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
    const logs: string[] = []
    const logger = spyOn(console, 'error').mockImplementation((line) => logs.push(String(line)))
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
          if (request.method === 'turn/interrupt') reply(stdout, request, {})
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'u' } })
          queueMicrotask(() => {
            const send = (method: string, params: any) =>
              stdout.write(`${JSON.stringify({ method, params })}\n`)
            send('turn/started', { threadId: 't', turn: { id: 'u' } })
            send('thread/status/changed', {
              threadId: 't',
              status: {
                type: scenario === 'system-error' ? 'systemError' : 'active',
                activeFlags: ['waitingOnApproval', 'waitingOnUserInput', 'secret-flag'],
              },
            })
            send('account/updated', {
              authMode:
                scenario === 'no-auth'
                  ? null
                  : scenario === 'unknown-enums'
                    ? 'secret-auth'
                    : 'chatgpt',
              planType: scenario === 'unknown-enums' ? 'secret-plan' : 'pro',
              email: 'secret-email',
              accessToken: 'secret-token',
            })
          })
        }),
    })
    try {
      const result = server
        .turn({
          sessionId: 's',
          cwd: '/p',
          systemPrompt: '',
          message: 'secret-prompt',
          model: 'gpt-test',
          idleOptions: clock.idleOptions,
          onStep: (step) => steps.push(step),
        })
        .catch((error) => error)
      await clock.advance(0)
      await clock.advance(302_000)
      expect(await result).toBeInstanceOf(AgentIdleError)
      const notices = steps.flatMap((step) =>
        step.notice && step.notice.kind !== 'no-response' ? [step.notice] : [],
      )
      if (scenario === 'system-error' || scenario === 'no-auth') {
        expect(notices[0]?.kind).toBe(scenario === 'system-error' ? 'unknown' : 'auth')
      } else {
        expect(notices).toEqual([])
      }
      const diagnostics = logs
        .filter((line) => line.includes('[codex-turn]'))
        .map((line) => JSON.parse(line.slice('[codex-turn] '.length)))
      expect(diagnostics.find((entry) => entry.event === 'thread/status/changed')?.status).toEqual({
        type: scenario === 'system-error' ? 'systemError' : 'active',
        activeFlags: ['waitingOnApproval', 'waitingOnUserInput'],
      })
      expect(diagnostics.find((entry) => entry.event === 'account/updated')).toMatchObject({
        fields: ['authMode', 'planType', 'email', 'accessToken'],
        authMode:
          scenario === 'no-auth' ? null : scenario === 'unknown-enums' ? 'unknown' : 'chatgpt',
        planType: scenario === 'unknown-enums' ? 'unknown' : 'pro',
      })
      expect(logs.join('\n')).not.toContain('secret-')
      expect(JSON.stringify(notices)).not.toContain('secret-')
    } finally {
      server.kill()
      logger.mockRestore()
    }
  })
}

test('CHAT.3 CI.11 userMessage items preserve the live waiting phase and no-response timeout', async () => {
  const clock = appServerClock()
  const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: store().api,
    spawnProcess: () =>
      fakeProcess((request, stdout) => {
        if (request.method === 'initialize') reply(stdout, request, {})
        if (request.method === 'thread/start') reply(stdout, request, { thread: { id: 't' } })
        if (request.method === 'turn/interrupt') reply(stdout, request, {})
        if (request.method !== 'turn/start') return
        reply(stdout, request, { turn: { id: 'u' } })
        queueMicrotask(() => {
          const send = (method: string, params: any) =>
            stdout.write(`${JSON.stringify({ method, params })}\n`)
          send('turn/started', { threadId: 't', turn: { id: 'u' } })
          const params = {
            threadId: 't',
            turnId: 'u',
            item: { id: 'user-1', type: 'userMessage', content: [{ type: 'text', text: 'hello' }] },
          }
          send('item/started', params)
          send('item/completed', params)
        })
      }),
  })
  try {
    const result = server
      .turn({
        sessionId: 's',
        cwd: '/p',
        model: 'gpt-test',
        systemPrompt: '',
        message: 'hello',
        idleOptions: clock.idleOptions,
        onStep: (event) => {
          if (event.type === 'agent_activity' && event.detail) {
            const turn: TimelineTurn = {
              id: 'turn',
              status: 'pending',
              settled: null,
              error: null,
              createdAt: '2026-10-25T10:00:00Z',
              updatedAt: '2026-10-25T10:00:00Z',
              steps: steps.map((step, seq) => ({
                seq,
                type: step.type,
                notice: step.notice,
                tool: null,
                target: null,
                added: null,
                removed: null,
                exitCode: null,
                ok: null,
                output: null,
                detail: step.detail ?? null,
                durationMs: null,
                createdAt: '2026-10-25T10:00:00Z',
              })),
            }
            expect(classifyTurnActivity(turn.steps, { pending: true }).waiting).toBe(
              'Request sent to gpt-test — no response yet, no error reported by Codex',
            )
          }
          steps.push(event)
        },
      })
      .catch((error) => error)
    await clock.advance(0)
    await clock.advance(302_000)
    const error = await result
    expect(error).toBeInstanceOf(AgentIdleError)
    expect(error.message).toBe('No agent activity for 5 min')
    expect(steps.map((step) => step.type)).toEqual(['notice', 'agent_activity', 'agent_activity'])
    expect(steps.some((step) => step.type === 'reasoning')).toBe(false)
  } finally {
    server.kill()
  }
})

for (const scenario of [
  '429',
  '503',
  'prev-second',
  'other-thread',
  'old-turn',
  'old-row',
  'missing',
  'wrong-schema',
  'responded',
] as const) {
  test(`CHAT.3 native Codex retry log: ${scenario}`, async () => {
    const clock = appServerClock()
    const home = mkdtempSync(join(tmpdir(), 'chat3-native-log-'))
    const steps: import('../run/executors/step-event.ts').ExecutorStepEvent[] = []
    const logs = spyOn(console, 'error').mockImplementation(() => {})
    const interval = globalThis.setInterval
    let poll: (() => void) | undefined
    const polling = spyOn(globalThis, 'setInterval').mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: any[]
    ) => {
      if (delay === 2_000 && typeof fn === 'function') poll = () => fn(...args)
      return interval(fn, delay, ...args)
    }) as typeof setInterval)
    let fixture: Database | undefined
    if (scenario !== 'missing') {
      fixture = new Database(join(home, 'logs_2.sqlite'))
      fixture.exec(
        scenario === 'wrong-schema'
          ? 'CREATE TABLE logs (body TEXT)'
          : `CREATE TABLE logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ts_nanos INTEGER NOT NULL,
        level TEXT NOT NULL, target TEXT NOT NULL, feedback_log_body TEXT, module_path TEXT,
        file TEXT, line INTEGER, thread_id TEXT, process_uuid TEXT, estimated_bytes INTEGER NOT NULL DEFAULT 0
      ); CREATE INDEX idx_logs_thread_id_ts ON logs(thread_id, ts)`,
      )
    }
    const status =
      scenario === '503' || scenario === 'prev-second'
        ? '503 Service Unavailable'
        : '429 Too Many Requests'
    const server = new CodexAppServer({
      binary: 'fake',
      env: { CODEX_HOME: home },
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize' || request.method === 'turn/interrupt')
            reply(stdout, request, {})
          if (request.method === 'thread/start')
            reply(stdout, request, { thread: { id: 'native-thread' } })
          if (request.method !== 'turn/start') return
          reply(stdout, request, { turn: { id: 'native-turn' } })
          if (fixture && scenario !== 'wrong-schema') {
            for (const attempt of [1, 1, 2])
              fixture
                .query(
                  "INSERT INTO logs (ts,ts_nanos,level,target,feedback_log_body,thread_id) VALUES (?,0,'WARN','codex_core',?,?)",
                )
                .run(
                  Math.floor(Date.now() / 1000) -
                    (scenario === 'old-row' ? 10 : scenario === 'prev-second' ? 1 : 0),
                  `session_loop{private_context=SECRET}: stream disconnected - retrying sampling request (${attempt}/5 in 69.999812541s)... turn_id=${scenario === 'old-turn' ? 'previous-turn' : 'native-turn'} retries=${attempt} max_retries=5 sampling_error=exceeded retry limit, last status: ${status}`,
                  scenario === 'other-thread' ? 'another-thread' : 'native-thread',
                )
          }
          if (scenario === 'responded')
            stdout.write(
              `${JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'native-thread', turnId: 'native-turn', delta: 'hello' } })}\n`,
            )
        }),
    })
    try {
      const result = server
        .turn({
          sessionId: 's',
          cwd: '/p',
          model: 'gpt-test',
          systemPrompt: '',
          message: 'hello',
          idleOptions: clock.idleOptions,
          onStep: (step) => steps.push(step),
        })
        .catch((error) => error)
      await clock.advance(0)
      poll?.()
      await clock.advance(302_000)
      const error = await result
      expect(error).toBeInstanceOf(AgentIdleError)
      const retries = steps.flatMap((step) =>
        step.notice?.kind === 'retrying' ? [step.notice] : [],
      )
      if (scenario === '429' || scenario === '503' || scenario === 'prev-second') {
        expect(retries.map((notice) => notice.message)).toEqual([
          `Codex got ${status} — retry 1/5 in 70 s`,
          `Codex got ${status} — retry 2/5 in 70 s`,
        ])
        expect(retries[0]?.detail).toBe(
          scenario === '429'
            ? 'Codex request rate limit reached.'
            : 'Codex model provider is overloaded.',
        )
        expect(JSON.stringify(steps)).not.toContain('SECRET')
        expect(logs.mock.calls.some(([line]) => String(line).includes('nativeLogReadErrors'))).toBe(
          false,
        )
      } else {
        expect(retries).toEqual([])
        if (scenario === 'missing' || scenario === 'wrong-schema')
          expect(
            logs.mock.calls.some(([line]) => String(line).includes('nativeLogReadErrors')),
          ).toBe(true)
      }
      expect(error.message).toBe('No agent activity for 5 min')
      // Polling must stop when the turn ends, including failed reads.
      const count = steps.length
      await Bun.sleep(15)
      expect(steps).toHaveLength(count)
    } finally {
      server.kill()
      polling.mockRestore()
      logs.mockRestore()
      fixture?.close()
      rmSync(home, { recursive: true, force: true })
    }
  })
}

for (const line of ['null', '[]', '5', '"text"']) {
  test(`AUD.17: app-server rejects non-object response ${line} through failAll`, async () => {
    const server = new CodexAppServer({
      binary: 'fake',
      env: {},
      store: store().api,
      spawnProcess: () =>
        fakeProcess((request, stdout) => {
          if (request.method === 'initialize') reply(stdout, request, {})
          else stdout.write(`${line}\n`)
        }),
    })
    try {
      await (server as any).ensureReady()
      const error = await (server as any).request('test', {}, 1000).catch((error: Error) => error)
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe('invalid JSON-RPC response')
      expect(error.protocol).toBe(true)
      expect(error).not.toBeInstanceOf(TypeError)
    } finally {
      server.kill()
    }
  })
}

test('CMD.2 skills/list requests the project cwd and validates the JSON-RPC result', async () => {
  const calls: unknown[] = []
  const skill = { name: 'probe', description: 'Project skill', enabled: true }
  let result: unknown = {
    data: [
      { cwd: '/other', skills: [{ ...skill, name: 'other' }], errors: [] },
      {
        cwd: '/project',
        skills: [{ ...skill, path: '/project/SKILL.md', scope: 'repo' }],
        errors: [],
      },
    ],
  }
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: store().api,
    spawnProcess: () =>
      fakeProcess((request, stdout) => {
        calls.push([request.method, request.params])
        reply(stdout, request, request.method === 'initialize' ? {} : result)
      }),
  })
  try {
    expect(await server.listSkills('/project')).toEqual([skill])
    expect(calls).toEqual([
      ['initialize', expect.any(Object)],
      ['skills/list', { cwds: ['/project'] }],
    ])
    result = { data: [{ cwd: '/project', skills: [{ ...skill, enabled: 'true' }] }] }
    await expect(server.listSkills('/project')).rejects.toThrow('Invalid skills/list response')
  } finally {
    server.kill()
  }
})

test('CMD.1 compact maps persisted thread to RPC, resumes after restart and never starts a text turn', async () => {
  const saved = store()
  saved.api.set('session', 'stored-thread', 'context')
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: saved.api,
    spawnProcess: () => {
      throw new Error('must use fake request')
    },
  })
  const calls: unknown[] = []
  const request = spyOn(server as any, 'request').mockImplementation(async (...args: unknown[]) => {
    calls.push(args)
    return {}
  })
  const ready = spyOn(server as any, 'ensureReady').mockResolvedValue(undefined)
  try {
    await server.cliCommand('session', 'compact')
    expect(calls).toEqual([
      ['thread/resume', { threadId: 'stored-thread' }],
      ['thread/compact/start', { threadId: 'stored-thread' }],
    ])
    await expect(server.cliCommand('missing', 'compact')).rejects.toThrow('thread')
    await expect(server.cliCommand('session', 'review')).rejects.toThrow('Unsupported')
  } finally {
    request.mockRestore()
    ready.mockRestore()
    server.kill()
  }
})

function appServerClock() {
  let now = 0
  const timers = new Map<() => void, number>()
  return {
    idleOptions: {
      clock: {
        now: () => now,
        schedule(callback: () => void, delay: number) {
          timers.set(callback, now + delay)
          return () => timers.delete(callback)
        },
      },
    },
    async advance(ms: number) {
      const end = now + ms
      for (;;) {
        const next = [...timers].sort((a, b) => a[1] - b[1])[0]
        if (!next || next[1] > end) break
        const [callback, at] = next
        timers.delete(callback)
        now = at
        callback()
        await new Promise(setImmediate)
      }
      now = end
      await new Promise(setImmediate)
    },
  }
}

function recoveryServer(handle: (request: any, stdout: PassThrough) => void, saved = store()) {
  const clock = appServerClock()
  const calls: any[] = []
  let stdout!: PassThrough
  let processStops = 0
  let nextThread = 0
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: saved.api,
    spawnProcess: () => {
      const child = fakeProcess((request, output) => {
        stdout = output
        calls.push(request)
        if (request.method === 'initialize') reply(output, request, {})
        else handle(request, output)
      })
      child.on('exit', () => {
        processStops++
      })
      return child
    },
  })
  const send = (method: string, params: unknown) => {
    stdout.write(`${JSON.stringify({ method, params })}\n`)
  }
  return {
    server,
    calls,
    ...clock,
    stops: () => processStops,
    startThread: (request: any, output: PassThrough) => {
      reply(output, request, { thread: { id: `thread-${++nextThread}` } })
    },
    turns: () => calls.filter((request) => request.method === 'turn/start'),
    interrupts: () => calls.filter((request) => request.method === 'turn/interrupt'),
    send,
    completed(threadId: string, id: string, status = 'completed') {
      send('turn/completed', { threadId, turn: { id, status } })
    },
    usage(threadId: string, turnId: string, count: number) {
      send('thread/tokenUsage/updated', {
        threadId,
        turnId,
        tokenUsage: {
          last: {
            inputTokens: count * 4,
            cachedInputTokens: count,
            cacheWriteInputTokens: count * 2,
            outputTokens: count * 3,
          },
        },
      })
    },
    chat(message: string, options: Partial<Parameters<CodexAppServer['turn']>[0]> = {}) {
      return server.turn({
        idleOptions: clock.idleOptions,
        sessionId: message,
        cwd: '/p',
        systemPrompt: '',
        message,
        ...options,
      })
    },
    task(prompt: string, options: Partial<Parameters<CodexAppServer['taskTurn']>[0]> = {}) {
      return server.taskTurn({
        idleOptions: clock.idleOptions,
        cwd: '/p',
        prompt,
        model: 'fake',
        approvals: { runId: 'run', mode: 'supervised', requestApproval: async () => 'reject' },
        ...options,
      })
    },
  }
}

for (const surface of ['chat', 'task'] as const) {
  test(`NORTE.2.6b.2 ${surface}: waits for ACK and terminal, ignores retired events and sums usage`, async () => {
    let acknowledge!: () => void
    const steps: unknown[] = []
    let live = ''
    const fake = recoveryServer((request, stdout) => {
      const { method, params } = request
      if (method === 'thread/start') fake.startThread(request, stdout)
      if (method === 'turn/interrupt') {
        acknowledge = () => reply(stdout, request, {})
        if (surface === 'task') acknowledge()
        else fake.completed(params.threadId, params.turnId, 'interrupted')
      }
      if (method !== 'turn/start') return
      const { threadId } = params
      if (fake.turns().length === 1) {
        fake.send('turn/started', { threadId, turn: { id: 'old' } })
        fake.usage(threadId, 'old', 1)
        fake.send('item/agentMessage/delta', { threadId, turnId: 'old', delta: 'discard' })
        fake.send('item/completed', {
          threadId,
          turnId: 'old',
          item: { type: 'fileChange', changes: [{ path: 'keep.ts' }] },
        })
        return
      }
      fake.send('turn/started', { threadId, turn: { id: 'old' } })
      fake.completed(threadId, 'old', 'interrupted')
      fake.usage(threadId, 'old', 100)
      fake.send('item/agentMessage/delta', { threadId, turnId: 'old', delta: 'late' })
      reply(stdout, request, { turn: { id: 'new' } })
      fake.completed(threadId, 'old')
      fake.usage(threadId, 'new', 2)
      fake.send('item/agentMessage/delta', { threadId, turnId: 'new', delta: 'kept' })
      fake.completed(threadId, 'new')
    })
    try {
      const options = {
        onStep: (step: unknown) => steps.push(step),
        priceUsage: (usage: { outputTokens: number }) => usage.outputTokens / 100,
      }
      const pending =
        surface === 'task'
          ? fake.task('original', options)
          : fake.chat('original', {
              ...options,
              onDelta: (delta) => {
                live += delta
              },
              resetText: () => {
                live = ''
              },
            })
      await fake.advance(0)
      await fake.advance(299_999)
      expect(fake.interrupts()).toHaveLength(0)
      await fake.advance(1)
      expect(fake.interrupts().map((request) => request.params)).toEqual([
        { threadId: 'thread-1', turnId: 'old' },
      ])
      expect(fake.turns()).toHaveLength(1)
      if (surface === 'task') fake.completed('thread-1', 'old', 'interrupted')
      else acknowledge()
      const result = await pending
      expect('text' in result ? result.text : result.finalText).toBe('kept')
      expect(result).toMatchObject({
        threadId: 'thread-1',
        inputTokens: 9,
        outputTokens: 9,
        cacheReadTokens: 3,
        cacheWriteTokens: 6,
        usd: 0.09,
      })
      expect(result.usagePartial).toBeUndefined()
      if (surface === 'chat') expect(live).toBe('kept')
      expect(steps).toContainEqual(expect.objectContaining({ type: 'tool_use', target: 'keep.ts' }))
      expect(fake.turns().map((request) => request.params.input[0].text)).toEqual([
        'original',
        continueTurnPrompt(),
      ])
      expect(fake.stops()).toBe(0)
    } finally {
      await fake.server.kill()
    }
  })

  for (const missing of ['thread ID', 'turn ID'] as const) {
    test(`NORTE.2.6b.2 ${surface}: starts fresh with the original prompt without ${missing}`, async () => {
      let opening = 0
      const fake = recoveryServer((request, stdout) => {
        if (request.method === 'thread/start') {
          if (++opening > 1 || missing === 'turn ID') fake.startThread(request, stdout)
        }
        if (request.method !== 'turn/start' || opening === 1) return
        const { threadId } = request.params
        reply(stdout, request, { turn: { id: 'new' } })
        fake.usage(threadId, 'new', 1)
        fake.completed(threadId, 'new')
      })
      try {
        const result =
          surface === 'task'
            ? fake.task('original')
            : fake.chat('original', { transcript: 'history ' })
        await fake.advance(0)
        await fake.advance(300_000)
        expect(await result).toMatchObject({ usagePartial: true, outputTokens: 3 })
        expect(opening).toBe(2)
        const expected = surface === 'task' ? 'original' : 'history original'
        expect(fake.turns().map((request) => request.params.input[0].text)).toEqual(
          missing === 'thread ID' ? [expected] : [expected, expected],
        )
        expect(fake.interrupts()).toHaveLength(0)
      } finally {
        await fake.server.kill()
      }
    })
  }

  test(`NORTE.2.6b.2 ${surface}: second silence pauses with measured usage and no third attempt`, async () => {
    const fake = recoveryServer((request, stdout) => {
      if (request.method === 'thread/start') fake.startThread(request, stdout)
      if (request.method === 'turn/start') {
        const id = `turn-${fake.turns().length}`
        reply(stdout, request, { turn: { id } })
        if (id === 'turn-1') fake.usage(request.params.threadId, id, 1)
      }
      if (request.method === 'turn/interrupt') {
        reply(stdout, request, {})
        fake.completed(request.params.threadId, request.params.turnId, 'interrupted')
      }
    })
    try {
      const pending = (surface === 'task' ? fake.task('original') : fake.chat('original')).catch(
        (error) => error,
      )
      await fake.advance(0)
      await fake.advance(600_000)
      expect(await pending).toMatchObject({
        message: 'No agent activity for 5 min (2 attempts)',
        sessionId: 'thread-1',
        usage: { usagePartial: true, outputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 2 },
      })
      expect(fake.turns()).toHaveLength(2)
      expect(fake.interrupts()).toHaveLength(2)
      expect(fake.stops()).toBe(0)
    } finally {
      await fake.server.kill()
    }
  })

  test(`NORTE.2.6b.2 ${surface}: manual cancellation during recovery prevents another start`, async () => {
    const controller = new AbortController()
    const fake = recoveryServer((request, stdout) => {
      if (request.method === 'thread/start') fake.startThread(request, stdout)
      if (request.method === 'turn/start') reply(stdout, request, { turn: { id: 'old' } })
      if (request.method === 'turn/interrupt') {
        controller.abort()
        reply(stdout, request, {})
        fake.completed(request.params.threadId, request.params.turnId, 'interrupted')
      }
    })
    try {
      const pending = (
        surface === 'task'
          ? fake.task('original', { signal: controller.signal })
          : fake.chat('original', { signal: controller.signal })
      ).catch((error) => error)
      await fake.advance(0)
      await fake.advance(302_000)
      expect(await pending).toBe(controller.signal.reason)
      expect(fake.turns()).toHaveLength(1)
      expect(fake.interrupts()).toHaveLength(1)
      expect(fake.stops()).toBe(0)
    } finally {
      await fake.server.kill()
    }
  })
}

for (const neighbor of ['active', 'command', 'silent', 'no ACK'] as const) {
  test(`NORTE.2.6b.2: interrupt grace with a ${neighbor} neighboring turn`, async () => {
    const fake = recoveryServer((request, stdout) => {
      const { method, params } = request
      if (method === 'thread/start') fake.startThread(request, stdout)
      if (method === 'turn/start') reply(stdout, request, { turn: { id: params.input[0].text } })
      if (method === 'turn/interrupt' && !(neighbor === 'no ACK' && params.turnId === 'stalled'))
        reply(stdout, request, {})
    })
    try {
      const stalled = fake.chat('stalled').catch((error) => error)
      const other = fake.chat('neighbor').catch((error) => error)
      await fake.advance(0)
      const neighborId = fake.turns().find((request) => request.params.input[0].text === 'neighbor')
        .params.threadId
      const stalledId = fake.turns().find((request) => request.params.input[0].text === 'stalled')
        .params.threadId
      await fake.advance(299_999)
      fake.send('account/updated', {})
      fake.send('item/agentMessage/delta', { threadId: stalledId, delta: 'unattributed' })
      fake.send('item/agentMessage/delta', {
        threadId: stalledId,
        turnId: 'foreign',
        delta: 'foreign',
      })
      if (neighbor === 'command')
        fake.send('item/started', {
          threadId: neighborId,
          turnId: 'neighbor',
          item: { id: 'command', type: 'commandExecution' },
        })
      if (neighbor === 'active' || neighbor === 'no ACK')
        fake.send('item/agentMessage/delta', {
          threadId: neighborId,
          turnId: 'neighbor',
          delta: 'active',
        })
      await fake.advance(1)
      expect(fake.interrupts().map((request) => request.params.turnId)).toContain('stalled')
      await fake.advance(1_999)
      expect(fake.stops()).toBe(0)
      await fake.advance(1)
      expect(await stalled).toMatchObject({ message: 'No agent activity for 5 min' })
      if (neighbor === 'silent' || neighbor === 'no ACK') {
        const error = await other
        expect(error).toBeInstanceOf(AgentIdleError)
        expect(error.message).toBe('No agent activity for 5 min')
        expect(error.protocol).toBeUndefined()
        expect(fake.stops()).toBe(1)
      } else {
        expect(fake.interrupts().map((request) => request.params.turnId)).toEqual(['stalled'])
        expect(fake.stops()).toBe(0)
        fake.completed(neighborId, 'neighbor')
        expect(await other).toMatchObject({ text: neighbor === 'active' ? 'active' : '' })
      }
      expect(fake.turns()).toHaveLength(2)
    } finally {
      await fake.server.kill()
    }
  })
}

test('NORTE.2.6b.2: a thread expiring during recovery restores the transcript and preserves the idle budget', async () => {
  const fake = recoveryServer((request, stdout) => {
    const { method, params } = request
    if (method === 'thread/start') fake.startThread(request, stdout)
    if (method === 'turn/start') {
      const index = fake.turns().length
      if (index === 2) {
        stdout.write(
          `${JSON.stringify({ id: request.id, error: { code: -32602, message: 'thread not found' } })}\n`,
        )
      } else {
        reply(stdout, request, { turn: { id: `turn-${index}` } })
        fake.usage(params.threadId, `turn-${index}`, 1)
      }
    }
    if (method === 'turn/interrupt') {
      reply(stdout, request, {})
      fake.completed(params.threadId, params.turnId, 'interrupted')
    }
  })
  try {
    const pending = fake
      .chat('original', { transcript: 'history ', imagePaths: ['/p/image.png'] })
      .catch((error) => error)
    await fake.advance(0)
    await fake.advance(600_000)
    expect(await pending).toMatchObject({
      message: 'No agent activity for 5 min (2 attempts)',
      sessionId: 'thread-2',
      usage: { outputTokens: 6, usagePartial: true },
    })
    expect(fake.turns().map((request) => [request.params.threadId, request.params.input])).toEqual([
      [
        'thread-1',
        [
          { type: 'text', text: 'history original' },
          { type: 'localImage', path: '/p/image.png' },
        ],
      ],
      ['thread-1', [{ type: 'text', text: continueTurnPrompt() }]],
      [
        'thread-2',
        [
          { type: 'text', text: 'history original' },
          { type: 'localImage', path: '/p/image.png' },
        ],
      ],
    ])
  } finally {
    await fake.server.kill()
  }
})

test('NORTE.2.6b.2: a second expired thread fails without opening another or triggering fallback', async () => {
  const fake = recoveryServer((request, stdout) => {
    if (request.method === 'thread/start') fake.startThread(request, stdout)
    if (request.method === 'turn/start')
      stdout.write(
        `${JSON.stringify({
          id: request.id,
          error: { code: -32602, message: 'thread not found' },
        })}\n`,
      )
  })
  try {
    const result = await fake.task('original').catch((error) => error)
    expect(result).toMatchObject({ message: 'thread not found', protocol: false })
    expect(fake.turns().map((request) => request.params.threadId)).toEqual(['thread-1', 'thread-2'])
    expect(fake.calls.filter((request) => request.method === 'thread/start')).toHaveLength(2)
  } finally {
    await fake.server.kill()
  }
})

test('task approval routes MCP, child and grandchild requests and denies unknown requests', async () => {
  const responses = new Map<number, any>()
  const requests: ApprovalRequest[] = []
  let stdout!: PassThrough
  let startup: string[] = []
  const send = (message: unknown) => stdout.write(JSON.stringify(message) + '\n')
  const notify = (method: string, params: unknown) => send({ method, params })
  const ask = (id: number, method: string, params: unknown) => send({ id, method, params })
  const mcp = 'mcpServer/elicitation/request'
  const edit = 'item/fileChange/requestApproval'
  const child = { threadId: 'child', turnId: 'child-turn' }
  const grandchild = { threadId: 'grandchild', turnId: 'grandchild-turn' }
  const parent = { threadId: 'task', turnId: 'task-turn' }
  const mcpParams = (tool: string) => ({
    ...parent,
    serverName: 'sample',
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      tool_name: tool,
      tool_params: { message: 'hello' },
    },
  })
  const announce = (owner: typeof parent, agentThreadId: string) =>
    notify('item/started', {
      ...owner,
      item: { type: 'subAgentActivity', kind: 'started', agentThreadId },
    })
  const server = new CodexAppServer({
    binary: 'fake',
    env: {},
    store: store().api,
    lean: false,
    spawnProcess: (_binary, args) => {
      startup = args
      const proc = fakeProcess((request, output) => {
        if (request.method === 'initialize') reply(output, request, {})
        if (request.method === 'thread/start')
          reply(output, request, { thread: { id: parent.threadId } })
        if (request.method === 'turn/start') {
          reply(output, request, { turn: { id: parent.turnId } })
          queueMicrotask(() => {
            announce(parent, child.threadId)
            announce(child, grandchild.threadId)
            for (const session of [child, grandchild]) {
              notify('item/started', {
                ...session,
                item: {
                  type: 'fileChange',
                  id: 'patch',
                  changes: [{ path: `/tmp/${session.threadId}`, diff: '+hello' }],
                },
              })
            }
            ask(100, mcp, mcpParams('send'))
            ask(101, mcp, mcpParams('deny'))
            ask(102, edit, { ...child, itemId: 'patch' })
            ask(103, edit, { ...grandchild, itemId: 'patch' })
            ask(104, edit, { ...child, threadId: 'stranger', itemId: 'patch' })
            ask(105, mcp, parent)
            ask(106, 'item/permissions/requestApproval', parent)
            ask(107, 'item/tool/requestUserInput', parent)
          })
        }
        if (request.id >= 100) responses.set(request.id, request.result)
      })
      stdout = proc.stdout
      return proc
    },
  })
  const run = server.taskTurn({
    cwd: '/tmp',
    model: 'model',
    prompt: 'prompt',
    approvals: {
      runId: 'run',
      mode: 'auto-edit',
      async requestApproval(request) {
        requests.push(request)
        if (request.kind === 'command') {
          expect(decideApproval('auto-edit', request, new Set())).toBe('ask')
          expect(request.detail.command).toContain('sample')
          expect(request.detail.command).toContain('{"message":"hello"}')
        }
        return request.detail.command?.includes('deny') ||
          request.detail.files?.includes('/tmp/grandchild')
          ? 'reject'
          : 'approve'
      },
    },
  })
  try {
    for (let count = 0; responses.size < 8 && count < 100; count++) await Bun.sleep(5)
    expect(startup).toEqual(['app-server'])
    expect(Object.fromEntries(responses)).toEqual({
      100: { action: 'accept', content: {}, _meta: null },
      101: { action: 'decline', content: null, _meta: null },
      102: { decision: 'accept' },
      103: { decision: 'decline' },
      104: { decision: 'decline' },
      105: { action: 'decline', content: null, _meta: null },
      106: { permissions: {}, scope: 'turn' },
      107: { answers: {} },
    })
    expect(requests.map((request) => request.detail.files).filter(Boolean)).toEqual([
      ['/tmp/child'],
      ['/tmp/grandchild'],
    ])
    notify('thread/tokenUsage/updated', {
      ...parent,
      tokenUsage: { last: { inputTokens: 1, outputTokens: 1 } },
    })
    notify('turn/completed', { ...parent, turn: { id: parent.turnId, status: 'completed' } })
    ask(108, edit, { ...child, itemId: 'patch' })
    await run
    expect(responses.get(108)).toEqual({ decision: 'decline' })
  } finally {
    await server.kill()
    await run.catch(() => {})
  }
})
