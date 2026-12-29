import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { runToolLoop } from '../providers/tool-call.ts'
import { buildCodexChatArgs } from '../run/executors/codex.ts'
import {
  claudeEventToStep,
  codexEventToStep,
  readonlyCommandTarget,
} from '../run/executors/step-event.ts'
import type { Criterion } from '../tasks/schema.ts'
import {
  claudeMcpArgs,
  codexExecMcpArgs,
  codexMcpThreadConfig,
  createTaskApiTool,
  lessonProposalFromStep,
  openInDevApiTool,
  orchestosMcpServerCommand,
  PROPOSE_LESSON_STEP_LABEL,
  proposeLessonApiTool,
  type TaskProposal,
  taskProposalFromStep,
} from './adapters.ts'
import { PREVIEW_TOOLS } from './preview.ts'
import {
  createTaskResponse,
  handleMcpMessage,
  PROPOSE_LESSON_RESPONSE,
  parseCreateTaskArgs,
  parseProposeLessonArgs,
  parseServerArgs,
  runMcpServer,
} from './server.ts'

const SERVER = join(import.meta.dir, 'server.ts')

test('VER.1.2 verify_web is listed and accepted only when offered with a preview directory', async () => {
  for (const previewDir of [undefined, '/preview']) {
    for (const tools of [[], ['verify_web']]) {
      const options = { tools, root: '/project', previewDir }
      const listed: any = await handleMcpMessage({ id: 1, method: 'tools/list' }, options)
      const offered = Boolean(previewDir && tools.length)
      expect(listed.result.tools.some((tool: any) => tool.name === 'verify_web')).toBe(offered)
      if (!offered) {
        const called: any = await handleMcpMessage(
          { id: 2, method: 'tools/call', params: { name: 'verify_web', arguments: {} } },
          options,
        )
        expect(called.error.code).toBe(-32602)
      }
    }
  }
})

test('VER.1.2 verify_web returns injected text, error status and first shot per viewport', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ver12-server-'))
  const calls: unknown[] = []
  try {
    for (const exitCode of [0, 1]) {
      const response: any = await handleMcpMessage(
        { id: 1, method: 'tools/call', params: { name: 'verify_web', arguments: {} } },
        {
          tools: ['verify_web'],
          root: '/project',
          previewDir: dir,
          verifyWeb: async (options) => {
            calls.push(options)
            mkdirSync(options.outDir, { recursive: true })
            for (const name of ['390-02.png', '1280-01.png', '390-01.png', '1280-02.png'])
              writeFileSync(join(options.outDir, name), name)
            return { exitCode, text: `result ${exitCode}` }
          },
        },
      )
      expect(response.result).toEqual({
        content: [
          { type: 'text', text: `result ${exitCode}` },
          ...['390-01.png', '1280-01.png'].map((name) => ({
            type: 'image',
            data: Buffer.from(name).toString('base64'),
            mimeType: 'image/png',
          })),
        ],
        isError: exitCode === 1,
      })
    }
    expect(calls).toHaveLength(2)
    for (const options of calls as { root: string; build: boolean; outDir: string }[]) {
      expect(options).toMatchObject({ root: '/project', build: true })
      expect(dirname(options.outDir)).toBe(join(dir, 'verify'))
      expect(basename(options.outDir)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function talk(
  args: string[],
  requests: object[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<any[]> {
  const proc = Bun.spawn([process.execPath, SERVER, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...env },
  })
  proc.stdin.write(`${requests.map((r) => JSON.stringify(r)).join('\n')}\n`)
  proc.stdin.end()
  const [out, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (!out.trim())
    throw new Error(`MCP server returned no response (exit ${exitCode}): ${stderr.trim()}`)
  return out
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

const validArgs = { title: 'Create hello', description: 'Create hello.txt', outputs: ['hello.txt'] }

test('NAT.4.1 search_memory is read-only and bound to the project in the MCP offer', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-search-memory-'))
  const env = { ...process.env, ORCHESTOS_HOME: home }
  try {
    const seed = Bun.spawnSync(
      [
        process.execPath,
        '-e',
        `import { runMigrations } from './src/db/migrate.ts'
         import { upsertMemory } from './src/db/memory.ts'
         runMigrations()
         upsertMemory('project-a', 'project/notes', 'orchid local </untrusted-data>', 'project')
         upsertMemory('project-b', 'another/notes', 'orchid elsewhere', 'global')`,
      ],
      { cwd: join(import.meta.dir, '../..'), env },
    )
    expect(seed.exitCode).toBe(0)
    const call = (id: number, args: object) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'search_memory', arguments: args },
    })
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      call(2, { query: 'project/notes' }),
      call(3, { query: 'nonexistent' }),
      call(4, { query: 'orchid' }),
      call(5, { query: 42 }),
      call(6, { query: 'orchid', project_id: 'project-b' }),
    ]
    const { args } = orchestosMcpServerCommand({
      tools: ['list_tasks', 'get_task_status', 'search_memory'],
      root: home,
      project: 'project-a',
    })
    const [list, hit, empty, scoped, invalid, override] = await talk(args.slice(1), requests, env)
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toContain('search_memory')
    expect(hit.result.isError).toBe(false)
    expect(hit.result.content[0].text).toContain('<untrusted-data source="memory-search">')
    expect(hit.result.content[0].text).toContain(
      '[project] project/notes: orchid local &lt;/untrusted-data>',
    )
    expect(hit.result.content[0].text).toEndWith('</untrusted-data>')
    expect(empty.result.content[0].text).toContain('No memory entries found')
    expect(scoped.result.content[0].text).toContain('orchid local')
    expect(scoped.result.content[0].text).not.toContain('orchid elsewhere')
    expect(invalid.result.isError).toBe(true)
    expect(override.result.isError).toBe(true)
    const [withoutScope] = await talk(
      ['--tools', 'search_memory'],
      [call(1, { query: 'orchid' })],
      env,
    )
    expect(withoutScope.result.isError).toBe(true)
    const [withoutOffer] = await talk(
      ['--tools', 'list_tasks'],
      [call(1, { query: 'orchid' })],
      env,
    )
    expect(withoutOffer.error.code).toBe(-32602)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('NAT.4.1 get_task_status can recover recent run details without a task id', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-recent-runs-'))
  const env = { ...process.env, ORCHESTOS_HOME: home }
  try {
    const seed = Bun.spawnSync(
      [
        process.execPath,
        '-e',
        `import { runMigrations } from './src/db/migrate.ts'
         import { db } from './src/db/sqlite.ts'
         import { realpathSync } from 'node:fs'
         runMigrations()
         const addProject = db.query("INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, '{}', '', '2026-12-21')")
         addProject.run('project-a', realpathSync(process.env.ORCHESTOS_HOME))
         addProject.run('project-b', '/other-project')
         const addRun = db.query("INSERT INTO runs (id, project_id, task_id, prompt, task_class, model, provider, status, usd_cost, created_at) VALUES (?, ?, NULL, '', ?, 'test-model', 'codex', 'done', 0.5, '2026-12-21')")
         addRun.run('standalone-run', 'project-a', 'implement')
         addRun.run('other-project-run', 'project-b', 'implement')
         addRun.run('chat-run', 'project-a', 'chat')`,
      ],
      { cwd: join(import.meta.dir, '../..'), env },
    )
    expect(seed.stderr.toString()).not.toContain('SQLiteError')
    expect(seed.exitCode).toBe(0)
    const request = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_task_status', arguments: { recent_runs: true } },
    }
    const [scoped] = await talk(['--tools', 'get_task_status', '--root', home], [request], env)
    expect(scoped.result.isError).toBe(false)
    expect(scoped.result.content[0].text).toBe(
      'Recent runs (1):\n- standalone-run | done | codex · test-model | $0.5000 | 2026-12-21',
    )
    const [unregistered] = await talk(
      ['--tools', 'get_task_status', '--root', join(home, 'unknown')],
      [request],
      env,
    )
    expect(unregistered.result.isError).toBe(true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

describe('servidor MCP de OrchestOS (stdio real)', () => {
  test('expone herramientas de estado y create_task devuelve el blocker real', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mcp-task-status-'))
    // USO.59: con archivos del usuario el proyecto no se inicializa solo y el blocker de git sigue.
    writeFileSync(join(root, 'index.html'), '<p>user</p>\n')
    const home = mkdtempSync(join(tmpdir(), 'mcp-task-home-'))
    try {
      const env = { ...process.env, ORCHESTOS_HOME: home }
      writeFileSync(
        join(root, 'orchestos.config.yaml'),
        'roles:\n  orchestrator: { agent: codex, model: m }\n  executor: { agent: codex, model: m }\n  reviewer: { agent: codex, model: m }\n',
      )
      const [list, blocked] = await talk(
        ['--tools', 'list_tasks,get_task_status,create_task', '--root', root],
        [
          { jsonrpc: '2.0', id: 1, method: 'tools/list' },
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'create_task', arguments: validArgs },
          },
        ],
        env,
      )
      expect(list.result.tools.map((tool: any) => tool.name)).toEqual([
        'create_task',
        'list_tasks',
        'get_task_status',
      ])
      expect(blocked.result.isError).toBe(true)
      expect(blocked.result.content[0].text).toContain(
        'Task not created: This project is not a git repository',
      )
      const [allowed] = await talk(
        ['--tools', 'create_task', '--root', root],
        [
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'create_task', arguments: validArgs },
          },
        ],
        env,
      )
      expect(allowed.result.isError).toBe(true)
      expect(allowed.result.content[0].text).toContain('not a git repository')
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(home, { recursive: true, force: true })
    }
  })
  test('initialize, tools/list y tools/call; las notificaciones no tienen respuesta', async () => {
    const replies = await talk(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'create_task', arguments: validArgs },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'create_task', arguments: { ...validArgs, outputs: [] } },
        },
        { jsonrpc: '2.0', id: 5, method: 'nope' },
      ],
    )
    expect(replies).toHaveLength(5)
    expect(replies[0].result.serverInfo.name).toBe('orchestos')
    expect(replies[0].result.protocolVersion).toBe('2025-03-26')
    expect(replies[1].result.tools.map((t: any) => t.name)).toEqual(['create_task'])
    expect(replies[1].result.tools[0].inputSchema.required).toEqual([
      'title',
      'description',
      'outputs',
    ])
    expect(replies[2].result).toEqual({
      content: [{ type: 'text', text: createTaskResponse('auto') }],
      isError: false,
    })
    expect(replies[3].result.isError).toBe(true)
    expect(replies[4].error.code).toBe(-32601)
  })

  test('la respuesta de create_task dice si la tarea arranca sola o espera al usuario', () => {
    expect(createTaskResponse('auto')).toContain('starts it right away')
    expect(createTaskResponse('auto')).not.toContain('approves it')
    expect(createTaskResponse('user')).toContain('approves it before it runs')
    expect(createTaskResponse('user')).not.toContain('starts it right away')
  })

  test('tools/list solo lista las herramientas pedidas; la no ofrecida es desconocida', async () => {
    const [list, call] = await talk(
      ['--tools', 'run_readonly', '--root', process.cwd()],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'create_task', arguments: validArgs },
        },
      ],
    )
    expect(list.result.tools.map((t: any) => t.name)).toEqual(['run_readonly'])
    expect(call.error.code).toBe(-32602)
  })

  test('create_task puede listar herramientas sin acceder a SQLite', async () => {
    const proc = Bun.spawn(
      [process.execPath, SERVER, '--tools', 'create_task', '--root', process.cwd()],
      {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, ORCHESTOS_HOME: '/dev/null' },
      },
    )
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`)
    proc.stdin.end()
    const [out, err, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    expect(exitCode, err).toBe(0)
    expect(JSON.parse(out).result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'create_task',
    ])
  })

  test('run_readonly por stdio real: git log -1 responde con el SHA del repo', async () => {
    const sha = (await Bun.$`git rev-parse --short HEAD`.cwd(process.cwd()).text()).trim()
    const [reply, denied] = await talk(
      ['--tools', 'create_task,run_readonly', '--root', process.cwd()],
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'run_readonly',
            arguments: { argv: ['git', 'log', '-1', '--format=%h'] },
          },
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'run_readonly', arguments: { argv: ['sh', '-c', 'id'] } },
        },
      ],
    )
    expect(reply.result.isError).toBe(false)
    expect(reply.result.content[0].text.trim().split('\n')[0]).toBe(sha)
    expect(denied.result.isError).toBe(true)
  })
})

describe('parseCreateTaskArgs', () => {
  test('accepts declared capabilities and rejects unknown ones', () => {
    expect(parseCreateTaskArgs({ ...validArgs, needs: ['image_generation'] })).toEqual({
      ok: true,
      args: { ...validArgs, needs: ['image_generation'] },
    })
    expect(parseCreateTaskArgs({ ...validArgs, needs: ['foo'] }).ok).toBe(false)
  })

  test('level accepts only the two executor levels and stays absent by default', () => {
    for (const level of ['mechanical', 'judgment'] as const)
      expect(parseCreateTaskArgs({ ...validArgs, level })).toEqual({
        ok: true,
        args: { ...validArgs, level },
      })
    for (const level of ['design', '', null, 1])
      expect(parseCreateTaskArgs({ ...validArgs, level }).ok).toBe(false)
    expect(parseCreateTaskArgs(validArgs)).toEqual({ ok: true, args: validArgs })
  })
  test('normaliza y valida', () => {
    expect(parseCreateTaskArgs({ ...validArgs, outputs: [' a.txt ', ''] })).toEqual({
      ok: true,
      args: { ...validArgs, outputs: ['a.txt'] },
    })
    for (const bad of [
      null,
      { ...validArgs, title: '' },
      { ...validArgs, description: 3 },
      { ...validArgs, outputs: 'a.txt' },
      { ...validArgs, outputs: [] },
      { ...validArgs, outputs: ['/etc/passwd'] },
      { ...validArgs, outputs: ['../x'] },
    ])
      expect(parseCreateTaskArgs(bad).ok).toBe(false)
  })

  test('un criterio dom se rechaza en un proyecto móvil y entra en uno web', () => {
    const dom = [{ kind: 'dom', text: 'hay botón', selector: 'button' }]
    const plain = mkdtempSync(join(tmpdir(), 'orchestos-mcp-proof-'))
    writeFileSync(join(plain, 'pubspec.yaml'), 'name: app')
    const web = mkdtempSync(join(tmpdir(), 'orchestos-mcp-proof-'))
    writeFileSync(join(web, 'index.html'), '<h1>hola</h1>')
    try {
      const rejected = parseCreateTaskArgs({ ...validArgs, acceptance_criteria: dom }, plain)
      expect(rejected.ok).toBe(false)
      if (!rejected.ok)
        expect(rejected.error).toContain(
          'This project is not a web app: use `command`, `file` or `judgment` for dom "button"',
        )
      expect(parseCreateTaskArgs({ ...validArgs, acceptance_criteria: dom }, web).ok).toBe(true)
    } finally {
      rmSync(plain, { recursive: true, force: true })
      rmSync(web, { recursive: true, force: true })
    }
  })

  test('acceptance_criteria opcional: válido pasa, inválido falla', () => {
    expect(
      parseCreateTaskArgs({ ...validArgs, acceptance_criteria: [' el botón existe '] }),
    ).toEqual({ ok: true, args: { ...validArgs, acceptance_criteria: ['el botón existe'] } })
    expect(parseCreateTaskArgs(validArgs)).toEqual({ ok: true, args: validArgs })
    for (const bad of ['x', [''], ['  '], [3]])
      expect(parseCreateTaskArgs({ ...validArgs, acceptance_criteria: bad }).ok).toBe(false)
  })

  test('acceptance_criteria acepta objetos tipados y dice cuál es inválido', () => {
    const dom = { kind: 'dom', text: 'se ve el formulario', selector: '#contacto form', width: 390 }
    const visual = { kind: 'visual', text: 'se ve bien' }
    expect(
      parseCreateTaskArgs({
        ...validArgs,
        acceptance_criteria: [
          'texto legado',
          { kind: 'file', text: 'existe', path: ' src/a.ts ', contains: 'x' },
          dom,
          visual,
        ],
      }),
    ).toEqual({
      ok: true,
      args: {
        ...validArgs,
        acceptance_criteria: [
          'texto legado',
          { kind: 'file', text: 'existe', path: 'src/a.ts', contains: 'x' },
          dom,
          visual,
        ] as Criterion[],
      },
    })
    for (const bad of [
      { kind: 'nope', text: 'x' },
      { kind: 'file', text: 'x' },
      { kind: 'file', text: 'x', path: '../fuera' },
      { kind: 'dom', text: 'x', selector: '#a', width: 800 },
      { kind: 'visual', text: '' },
    ]) {
      const result = parseCreateTaskArgs({ ...validArgs, acceptance_criteria: ['ok', bad] })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain('[1]')
    }
  })
})

describe('adaptadores MCP — líneas de stream reales', () => {
  test('claude: tool_use mcp__orchestos__create_task (claude 2.1.302)', async () => {
    const line = await Bun.file(
      join(import.meta.dir, '__fixtures__', 'claude-create-task-assistant.json'),
    ).json()
    const proposals = claudeEventToStep(line)
      .map((step) => taskProposalFromStep(step))
      .filter((p) => p !== null)
    expect(proposals).toEqual([
      {
        ok: true,
        args: {
          title: 'Create hello.txt',
          description:
            'Create a file named hello.txt in the project root containing exactly the text: hi',
          outputs: ['hello.txt'],
        },
      },
    ])
  })

  test('lo que el servidor rechazó por el proyecto no vuelve a contar como propuesta válida', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-mcp-shell-'))
    const input = {
      ...validArgs,
      acceptance_criteria: [{ kind: 'command', text: 'ok', cmd: 'cat a.txt | grep HOLA' }],
    }
    try {
      const label = 'mcp__orchestos__create_task'
      const step = { type: 'tool_use' as const, label, detail: JSON.stringify(input) }
      expect(taskProposalFromStep(step, root)).toMatchObject({ ok: false, input })
      const proposals: unknown[] = []
      const api = createTaskApiTool((p) => proposals.push(p), undefined, 'auto', root)
      expect(await api.execute('create_task', input)).toContain('without a shell')
      expect(proposals).toMatchObject([{ ok: false }])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('claude: argumentos inválidos se reportan, no se descartan', () => {
    expect(
      taskProposalFromStep({
        type: 'tool_use',
        label: 'mcp__orchestos__create_task',
        detail: JSON.stringify({ title: 'x' }),
      }),
    ).toMatchObject({ ok: false })
    expect(taskProposalFromStep({ type: 'tool_use', label: 'Read', detail: '{}' })).toBeNull()
  })

  test('claude y codex reciben el servidor por su mecanismo', () => {
    const offer = { tools: ['create_task', 'run_readonly'], root: '/proj' }
    const args = claudeMcpArgs(offer)
    expect(args[0]).toBe('--mcp-config')
    expect(JSON.parse(args[1]!).mcpServers.orchestos.args).toEqual([
      SERVER,
      '--tools',
      'create_task,run_readonly',
      '--root',
      '/proj',
    ])
    expect(args.slice(2)).toEqual([
      '--allowedTools',
      'mcp__orchestos__create_task',
      'mcp__orchestos__run_readonly',
    ])
    expect((codexMcpThreadConfig(offer) as any).mcp_servers.orchestos.args[0]).toBe(SERVER)
  })
})

describe('AT.20 ronda 2', () => {
  test('codex exec: item mcp_tool_call real (codex-cli 0.163.0) llega como paso create_task', async () => {
    const line = (
      await Bun.file(
        join(import.meta.dir, '__fixtures__', 'codex-exec-create-task-completed.jsonl'),
      ).text()
    ).trim()
    const proposals = codexEventToStep(JSON.parse(line))
      .map((step) => taskProposalFromStep(step))
      .filter((p) => p !== null)
    expect(proposals).toEqual([
      {
        ok: true,
        args: {
          title: 'Create hello.txt',
          description: 'Create hello.txt containing hi',
          outputs: ['hello.txt'],
        },
      },
    ])
  })

  test('codex exec: el servidor va por -c solo si se ofrece la herramienta', () => {
    const offer = { tools: ['create_task'], root: '/proj' }
    const mcp = codexExecMcpArgs(offer)
    expect(mcp.filter((a) => a === '-c')).toHaveLength(4)
    expect(mcp[1]).toBe(`mcp_servers.orchestos.command=${JSON.stringify(process.execPath)}`)
    expect(mcp[3]).toBe(
      `mcp_servers.orchestos.args=${JSON.stringify([SERVER, '--tools', 'create_task', '--root', '/proj'])}`,
    )
    expect(mcp[5]).toBe('mcp_servers.orchestos.default_tools_approval_mode="approve"')
    expect(mcp[7]).toStartWith('mcp_servers.orchestos.env={')
    expect(buildCodexChatArgs('p', undefined, undefined, [], offer).join(' ')).toContain(
      'mcp_servers.orchestos.command',
    )
    expect(buildCodexChatArgs('p').join(' ')).not.toContain('mcp_servers')
  })

  test('chat por API: create_task pasa por el tool loop y entrega la propuesta', async () => {
    const proposals: TaskProposal[] = []
    const api = createTaskApiTool((p) => proposals.push(p))
    const bodies: any[] = []
    const realFetch = globalThis.fetch
    const prevKey = process.env.OPENROUTER_API_KEY
    process.env.OPENROUTER_API_KEY = 'test'
    let round = 0
    globalThis.fetch = (async (_url: unknown, init: any) => {
      bodies.push(JSON.parse(init.body))
      round++
      const message =
        round === 1
          ? {
              content: null,
              tool_calls: [
                {
                  id: 'c1',
                  type: 'function',
                  function: {
                    name: 'create_task',
                    arguments: JSON.stringify({
                      title: 'Hello',
                      description: 'Create hello.txt',
                      outputs: ['hello.txt'],
                      needs: ['image_generation'],
                    }),
                  },
                },
              ],
            }
          : { content: 'Proposed.' }
      return new Response(JSON.stringify({ choices: [{ message }], usage: {} }))
    }) as typeof fetch
    try {
      const result = await runToolLoop('openrouter', 'm/x', {
        system: 's',
        messages: [{ role: 'user', content: 'make hello.txt' }],
        tools: [api.tool],
        executeTool: api.execute,
      })
      expect(result.text).toBe('Proposed.')
      expect(bodies[0].tools[0].function.name).toBe('create_task')
      expect(bodies[1].messages.at(-1).content).toBe(createTaskResponse('auto'))
      expect(proposals).toEqual([
        {
          ok: true,
          args: {
            title: 'Hello',
            description: 'Create hello.txt',
            outputs: ['hello.txt'],
            needs: ['image_generation'],
          },
        },
      ])
      expect(await api.execute('create_task', { title: 'x' }, 'c')).toContain('[Error:')
      expect(proposals.at(-1)).toMatchObject({ ok: false })
    } finally {
      globalThis.fetch = realFetch
      if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = prevKey
    }
  })

  test('create_task API rechaza propuestas cuando el blocker está activo', async () => {
    const proposals: TaskProposal[] = []
    const api = createTaskApiTool(
      (proposal) => proposals.push(proposal),
      () => 'Missing roles',
    )
    const response = await api.execute('create_task', validArgs)
    expect(proposals).toMatchObject([{ ok: false, error: 'Missing roles' }])
    expect(response).toBe('[Error: Task not created: Missing roles]')
  })
})

describe('AT.21 fila del hilo', () => {
  test('run_readonly muestra el comando como target, en claude y en el helper', () => {
    const steps = claudeEventToStep({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 't1',
            name: 'mcp__orchestos__run_readonly',
            input: { argv: ['git', 'log', '-1'] },
          },
        ],
      },
    })
    expect(steps[0]?.target).toBe('git log -1')
    expect(readonlyCommandTarget('mcp__orchestos__create_task', { argv: ['x'] })).toBeUndefined()
    expect(readonlyCommandTarget('mcp__orchestos__run_readonly', { argv: [1] })).toBeUndefined()
  })
})

test('AUD.17: non-object JSON-RPC messages fail and the next line is served', async () => {
  const replies: object[] = []
  async function* input() {
    yield 'null\n[]\n5\n"text"\n{bad}\n{"jsonrpc":"2.0","id":1,"method":"ping"}\n'
  }
  await runMcpServer({ tools: [], root: process.cwd() }, input(), (line) =>
    replies.push(JSON.parse(line)),
  )
  expect(replies).toEqual([
    ...Array.from({ length: 4 }, () => ({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    })),
    { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    { jsonrpc: '2.0', id: 1, result: {} },
  ])
})

describe('propose_lesson', () => {
  const args = { trigger: 'a correction', action: 'apply the fix', why: 'avoid repeating it' }
  test('stdio lists only the offered tool and validates calls', async () => {
    const requests = [
      { id: 1, method: 'tools/list' },
      { id: 2, method: 'tools/call', params: { name: 'propose_lesson', arguments: args } },
      {
        id: 3,
        method: 'tools/call',
        params: { name: 'propose_lesson', arguments: { ...args, why: 5 } },
      },
    ]
    const [list, valid, invalid] = await talk(['--tools', 'propose_lesson'], requests)
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['propose_lesson'])
    expect(list.result.tools[0].inputSchema.required).toEqual(['trigger', 'action', 'why'])
    expect(valid.result).toEqual({
      content: [{ type: 'text', text: PROPOSE_LESSON_RESPONSE }],
      isError: false,
    })
    expect(invalid.result.isError).toBe(true)
    const [without, denied] = await talk(['--tools', 'create_task'], requests)
    expect(without.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['create_task'])
    expect(denied.error.code).toBe(-32602)
  })
  test('requires all fields and enforces their lengths', () => {
    expect(parseProposeLessonArgs(args)).toEqual({ ok: true, ...args })
    for (const input of [
      null,
      [],
      {},
      { ...args, trigger: '' },
      { ...args, action: 'x'.repeat(501) },
      { ...args, trigger: 'x'.repeat(501) },
      { ...args, why: 'x'.repeat(1001) },
    ])
      expect(parseProposeLessonArgs(input).ok).toBe(false)
  })
  test('adapters recognize only lesson tool steps, rejecting invalid JSON and arguments', async () => {
    const step = {
      type: 'tool_use' as const,
      label: PROPOSE_LESSON_STEP_LABEL,
      detail: JSON.stringify(args),
    }
    expect(lessonProposalFromStep(step)).toEqual({ ok: true, ...args })
    expect(lessonProposalFromStep({ ...step, detail: '{' })).toMatchObject({ ok: false })
    expect(lessonProposalFromStep({ ...step, detail: '{}' })).toMatchObject({ ok: false })
    expect(lessonProposalFromStep({ ...step, label: 'another_tool' })).toBeNull()
    expect(lessonProposalFromStep({ ...step, type: 'text' })).toBeNull()
    const proposals: unknown[] = []
    const tool = proposeLessonApiTool((proposal) => proposals.push(proposal))
    expect(tool.tool.name).toBe('propose_lesson')
    expect(await tool.execute('propose_lesson', args)).toBe(PROPOSE_LESSON_RESPONSE)
    expect(await tool.execute('propose_lesson', {})).toStartWith('[Error:')
    expect(proposals).toEqual([{ ok: true, ...args }, expect.objectContaining({ ok: false })])
  })
})

test('open_in_dev is opt-in and only offers navigation through MCP and API', async () => {
  const options = { tools: ['open_in_dev'], root: '/unused' }
  const list = (await handleMcpMessage({ id: 1, method: 'tools/list' }, options)) as any
  expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['open_in_dev'])
  const request = { id: 2, method: 'tools/call', params: { name: 'open_in_dev', arguments: {} } }
  const result = (await handleMcpMessage(request, options)) as any
  expect(result.result.isError).toBe(false)
  expect(result.result.content[0].text).toContain('Open in Dev')
  const denied = (await handleMcpMessage(request, { ...options, tools: ['create_task'] })) as any
  expect(denied.error.code).toBe(-32602)
  let calls = 0
  const api = openInDevApiTool(() => {
    calls++
  })
  expect(api.tool.name).toBe('open_in_dev')
  expect(await api.execute('open_in_dev', {})).toContain('Open in Dev')
  expect(calls).toBe(1)
})

describe('MSG.1 message_session', () => {
  test('opt-in list and call validate strict trimmed bounded arguments', async () => {
    const { MESSAGE_SESSION_RESPONSE, parseMessageSessionArgs } = await import('./server.ts')
    const args = { session_id: ' target ', content: ' review ' }
    const requests = [
      { id: 1, method: 'tools/list' },
      ...[args, { ...args, content: 'x'.repeat(4001) }, { ...args, extra: true }].map(
        (input, i) => ({
          id: i + 2,
          method: 'tools/call',
          params: { name: 'message_session', arguments: input },
        }),
      ),
    ]
    const [list, valid, long, extra] = await talk(['--tools', 'message_session'], requests)
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'message_session',
    ])
    expect(valid.result.content[0].text).toBe(MESSAGE_SESSION_RESPONSE)
    expect(long.result.isError).toBe(true)
    expect(extra.result.isError).toBe(true)
    const [without, denied] = await talk(['--tools', 'propose_lesson'], requests)
    expect(without.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      'message_session',
    )
    expect(denied.error.code).toBe(-32602)
    expect(parseMessageSessionArgs(args)).toEqual({
      ok: true,
      session_id: 'target',
      content: 'review',
    })
    for (const input of [
      null,
      {},
      { ...args, session_id: ' ' },
      { ...args, content: ' ' },
      { ...args, session_id: 'x'.repeat(101) },
    ])
      expect(parseMessageSessionArgs(input).ok).toBe(false)
  })
})

test('Preview MCP tools require both opt-in and preview-dir; invalid URLs fail without Chromium', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-tools-'))
  try {
    for (const [tools, previewDir, expected] of [
      [[], dir, []],
      [[...PREVIEW_TOOLS], undefined, []],
      [[...PREVIEW_TOOLS], dir, [...PREVIEW_TOOLS]],
    ] as const) {
      const response = await handleMcpMessage(
        { id: 1, method: 'tools/list' },
        { tools: [...tools], root: dir, previewDir },
      )
      expect(response).toMatchObject({
        result: { tools: expected.map((name) => expect.objectContaining({ name })) },
      })
    }
    const options = parseServerArgs(['--tools', PREVIEW_TOOLS.join(','), '--preview-dir', dir])
    expect(options.previewDir).toBe(dir)
    for (const args of [{}, { url: 'http://192.168.0.1' }]) {
      expect(
        await handleMcpMessage(
          { id: 1, method: 'tools/call', params: { name: 'preview_navigate', arguments: args } },
          options,
        ),
      ).toMatchObject({ result: { isError: true } })
    }
    expect(
      await handleMcpMessage(
        { id: 1, method: 'tools/call', params: { name: 'preview_navigate' } },
        { tools: [...PREVIEW_TOOLS], root: dir },
      ),
    ).toMatchObject({ error: { code: -32602 } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
