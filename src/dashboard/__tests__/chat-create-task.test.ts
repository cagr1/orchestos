import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KNOWN_CLIS } from '../../run/executors/cli-registry.ts'
import { buildClaudeChatArgs } from '../../run/executors/external.ts'
import { buildAutoTaskInstruction } from '../handlers/chat.ts'

describe('create_task en el chat', () => {
  it('la regla es una línea que nombra la herramienta', () => {
    const instruction = buildAutoTaskInstruction({ hasProjectContext: true, mode: 'code' })
    expect(instruction).toContain('split the work into tasks')
    expect(instruction).toContain('execution order (at most 8)')
    expect(instruction).toContain('merged result of the previous one')
    expect(instruction).not.toContain('\n')
    expect(instruction).toContain('Automatic checks verify declared outputs')
    expect(instruction).toContain('run applicable task/project checks')
    expect(instruction).toContain('Pass `acceptance_criteria` with their proof kind')
    expect(instruction).toContain('an LLM reviewer only judges `visual` and `judgment` ones')
    expect(instruction).toContain(
      'To retry, cancel or delete a task, direct the user to its task card',
    )
    expect(instruction).toContain('you have no tool for those actions')
    expect(instruction).toContain('must not claim to have performed them')
    expect(instruction).toContain('If create_task returns an error, tell the user that exact error')
    expect(
      buildAutoTaskInstruction({ hasProjectContext: true, mode: 'code', statusToolsOffered: true }),
    ).toContain('get_task_status` or `list_tasks')
  })

  it('manual espera Run y auto espera aprobación solo si el output ya existe', () => {
    const manual = buildAutoTaskInstruction({
      hasProjectContext: true,
      mode: 'code',
      permissionMode: 'manual',
    })
    expect(manual).toContain('wait until the user clicks Run on the task card (Manual permissions)')
    expect(manual).not.toContain('start automatically')
    expect(manual).toContain('Never claim a waiting task is running')
    for (const permissionMode of ['yolo', undefined] as const) {
      const auto = buildAutoTaskInstruction({
        hasProjectContext: true,
        mode: 'code',
        permissionMode,
      })
      expect(auto).toContain('Created tasks start automatically.')
      expect(auto).not.toContain('already exists')
      expect(auto).toContain('Never claim a waiting task is running')
      expect(auto).not.toContain('Manual permissions')
    }
  })

  it('sin proyecto, en modo chat o sin herramienta no se pide llamarla', () => {
    for (const instruction of [
      buildAutoTaskInstruction({ hasProjectContext: false, mode: 'code' }),
      buildAutoTaskInstruction({ hasProjectContext: true, mode: 'chat' }),
      buildAutoTaskInstruction({ hasProjectContext: true, mode: 'code', taskToolOffered: false }),
    ])
      expect(instruction).not.toContain('create_task')
  })

  it('claude recibe --mcp-config en cada invocación, también con --resume, y solo si se ofrece', () => {
    const base = ['prompt', undefined, undefined, '/p', undefined] as const
    const first = buildClaudeChatArgs(...base, undefined, { tools: ['create_task'], root: '/p' })
    const resumed = buildClaudeChatArgs(...base, 'sess-1', { tools: ['create_task'], root: '/p' })
    expect(first).toContain('--mcp-config')
    expect(resumed).toContain('--mcp-config')
    expect(resumed).toContain('--resume')
    expect(resumed).toContain('--strict-mcp-config')
    expect(resumed).not.toContain('--restricted')
    expect(buildClaudeChatArgs(...base, 'sess-1')).not.toContain('--mcp-config')
  })

  it('el registro declara el adaptador MCP de cada CLI', () => {
    const kinds = Object.fromEntries(KNOWN_CLIS.map((cli) => [cli.id, cli.mcp.kind]))
    expect(kinds.claude).toBe('claude-mcp-config')
    expect(kinds.codex).toBe('codex-thread-config')
    expect(kinds.opencode).toBe('none')
  })
})

it('creates ordered chains per turn, deduplicates tool calls, validates all and caps at eight', async () => {
  const home = mkdtempSync(join(tmpdir(), 'chat-chain-test-'))
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        String.raw`
      const assert = (await import('node:assert/strict')).default
      const { spyOn } = await import('bun:test')
      const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { upsertProject, getProject } = await import('./src/db/projects.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { getLastTurn } = await import('./src/db/chat-turns.ts')
      const { loadTasks, tasksPath } = await import('./src/tasks/loader.ts')
      const projectHandler = await import('./src/dashboard/handlers/project.ts')
      const tasksHandler = await import('./src/dashboard/handlers/tasks.ts')
      const toolCalls = await import('./src/providers/tool-call.ts')
      const { cliChatAdapterFor } = await import('./src/run/executors/chat-adapters.ts')
      const { uninstrumentedReadAudit } = await import('./src/run/read-audit.ts')
      const { readCliModelCatalogsCached } = await import('./src/dashboard/chat-cli-models.ts')
      await readCliModelCatalogsCached({ read: async () => [] })
      let classificationCalls = 0
      spyOn(projectHandler, 'classifyTaskProposal').mockImplementation(async () => {
        classificationCalls++
        return { id: 'draft', taskClass: 'implement', skillOptions: [] }
      })
      const launches = []
      spyOn(tasksHandler, 'spawnTaskRun').mockImplementation((...args) => {
        launches.push(args)
        return 'test-launch'
      })
      let scenario = ''
      const createRecord = tasksHandler.createTaskRecord
      spyOn(tasksHandler, 'createTaskRecord').mockImplementation((root, params, options) =>
        scenario === 'creation-failure' && params.output[0] === 'file-1.txt'
          ? { error: 'injected creation failure', status: 500 } : createRecord(root, params, options))
      spyOn(toolCalls, 'supportsToolCalling').mockReturnValue(true)
      let proposals = []
      spyOn(toolCalls, 'runToolLoop').mockImplementation(async (_provider, _model, options) => {
        for (const proposal of proposals) await options.executeTool('create_task', proposal)
        return { text: 'Proposed.', inputTokens: 1, outputTokens: 1 }
      })
      const { handleApiChat, handleApiChatUpload } = await import('./src/dashboard/handlers/chat.ts')
      const { buildPrompt } = await import('./src/run/prompt.ts')
      const { runQA } = await import('./src/run/qa.ts')
      runMigrations()
      mkdirSync(join(process.env.ORCHESTOS_HOME, '.orchestos/cache'), { recursive: true })
      writeFileSync(join(process.env.ORCHESTOS_HOME, '.orchestos/cache/models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: {} }))
      for (scenario of ['three', 'duplicate', 'invalid', 'nine', 'manual', 'api', 'creation-failure', 'ignored', 'all-ignored']) {
        const root = join(process.env.ORCHESTOS_HOME, scenario)
        mkdirSync(root)
        writeFileSync(tasksPath(root), 'version: 1\nproject: fixture\ntasks: []\n')
        if (scenario.includes('ignored')) {
          assert.equal(Bun.spawnSync(['git', 'init', '-q', root]).exitCode, 0)
          writeFileSync(join(root, '.gitignore'), scenario === 'all-ignored' ? '*.txt\n' : 'file-1.txt\n')
        }
        const agent = scenario === 'api' ? 'api' : 'codex'
        writeFileSync(join(root, 'orchestos.config.yaml'), 'permissionMode: ' + (scenario === 'manual' ? 'manual' : 'yolo') + '\nroles:\n  orchestrator: { agent: ' + agent + ', model: fixture }\n  executor: { agent: api, provider: openrouter, model: fixture }\n')
        upsertProject(root, {}, '')
        const project = getProject(root)
        const session = createChatSession({ projectId: project.id, agent, mode: 'code' })
        const count = scenario === 'nine' ? 9 : scenario === 'duplicate' ? 2 : 3
        proposals = Array.from({ length: count }, (_, i) => ({ title: 'File ' + i, description: 'Build file ' + i, outputs: scenario === 'invalid' && i === 1 ? [] : ['file-' + i + '.txt'], acceptance_criteria: ['Verify file ' + i], level: i % 2 ? 'judgment' : 'mechanical' }))
        cliChatAdapterFor('codex').runTurn = async input => {
          for (let i = 0; i < count; i++) input.onStep({
            type: 'tool_use', label: 'mcp__orchestos__create_task',
            toolUseId: scenario === 'duplicate' ? 'same' : 'tool-' + i,
            detail: JSON.stringify(proposals[i]),
          })
          return { text: 'Proposed.', resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, readAudit: uninstrumentedReadAudit() }
        }
        const beforeLaunch = launches.length
        const beforeClassification = classificationCalls
        const message = 'Build three files\n\n## Design feedback\nKeep the line moving, as on beevrac.fr.'
        const chatUrl = 'http://localhost/api/chat?project=' + project.id
        let fileIds
        const imageBytes = new Uint8Array([137, 80, 78, 71])
        if (scenario === 'three') {
          assert.equal(Bun.spawnSync(['git', 'init', '-q', root]).exitCode, 0)
          const form = new FormData()
          form.set('file', new File([imageBytes], 'scene.png', { type: 'image/png' }))
          const upload = await handleApiChatUpload(new Request(chatUrl, { method: 'POST', body: form }))
          fileIds = [(await upload.json()).fileId]
        }
        const response = await handleApiChat(new Request(chatUrl, { method: 'POST', body: JSON.stringify({ sessionId: session.id, message, fileIds }) }))
        const payload = await response.json()
        assert.equal(response.status, 200, JSON.stringify(payload))
        const tasks = loadTasks(root).tasks
        for (const task of tasks) assert.equal('Build ' + task.title?.toLowerCase(), task.description.toLowerCase().replace('build', 'Build'))
        if (scenario === 'creation-failure' || scenario === 'all-ignored') {
          assert.equal(tasks.length, scenario === 'creation-failure' ? 1 : 0)
          if (scenario === 'creation-failure') {
            assert.equal(payload.autoTask.error, 'injected creation failure')
            assert.equal(tasks[0].status, 'pending')
          } else assert.equal(payload.autoTaskSkipped, true)
          assert.equal(launches.length, beforeLaunch)
          assert.equal(classificationCalls, beforeClassification + 1)
          continue
        }
        if (scenario === 'invalid') {
          assert.equal(tasks.length, 0)
          assert.match(payload.autoTask.error, /create_task:/)
          assert.equal(launches.length, beforeLaunch)
          assert.equal(classificationCalls, beforeClassification)
          continue
        }
        const expectedCount = scenario === 'nine' ? 8 : scenario === 'duplicate' ? 1 : scenario === 'ignored' ? 2 : 3
        assert.equal(tasks.length, expectedCount, scenario + ': ' + JSON.stringify(payload))
        const turn = getLastTurn(session.id)
        const ids = tasks.map((task, i) => 'chat-' + turn.id + (i ? '-' + (i + 1) : ''))
        assert.deepEqual(tasks.map(t => t.id), ids)
        assert.deepEqual(tasks.map(t => t.depends_on), ids.map((_, i) => i ? [ids[i - 1]] : []))
        assert.deepEqual(payload.autoTask.queued, ids.slice(1))
        assert.doesNotMatch(payload.text, /Run requested for task/)
        assert.equal(classificationCalls, beforeClassification + 1)
        assert.ok(tasks.every(t => t.status === 'pending'))
        const keptProposals = proposals.filter(p => scenario !== 'ignored' || p.outputs[0] !== 'file-1.txt').slice(0, expectedCount)
        assert.deepEqual(tasks.map(t => t.description), keptProposals.map(p => p.description))
        assert.deepEqual(tasks.map(t => t.executor_level), keptProposals.map(p => p.level))
        assert.deepEqual(tasks.map(t => t.acceptance_criteria), keptProposals.map(p => p.acceptance_criteria))
        if (scenario === 'manual') assert.ok(payload.text.includes('Then: ' + ids.slice(1).map(id => '\x60' + id + '\x60').join(', ') + '.'))
        if (scenario === 'manual') {
          assert.equal(payload.autoTask.held, true)
          assert.equal(launches.length, beforeLaunch)
        } else {
          assert.equal(launches.length, beforeLaunch + 1)
          assert.equal(launches.at(-1)[1], ids[0])
          assert.equal(launches.at(-1)[4], session.id)
        }
        if (scenario === 'nine') assert.match(payload.text, /8.*limit|limit.*8/i)
        assert.deepEqual(tasks.map(task => task.user_request?.text), tasks.map(() => message))
        if (scenario === 'three') {
          for (const task of tasks) {
            const [path] = task.user_request.images
            assert.deepEqual(readFileSync(path), Buffer.from(imageBytes))
            assert.equal(Bun.spawnSync(['git', '-C', root, 'check-ignore', '-q', path]).exitCode, 0)
            const executor = buildPrompt(task, '', root, '').userContent
            let reviewer
            await runQA({
              description: task.description,
              user_request: task.user_request,
              output: task.output,
              written: [],
              model: 'fixture',
              checksResults: [],
              provider: { chat: async ({ messages }) => {
                reviewer = messages[0].content
                return { text: '{"verdict":"pass","reason":"ok"}', inputTokens: 1, outputTokens: 1 }
              } },
            })
            for (const prompt of [executor, reviewer]) {
              assert.ok(prompt.includes('User request, verbatim'))
              assert.ok(prompt.includes('Do only that part'))
              assert.ok(prompt.includes(message))
              assert.ok(prompt.includes(path))
            }
          }
          for (const i of [1, 2]) {
            const automatic = await handleApiChat(new Request(chatUrl, { method: 'POST', body: JSON.stringify({
              sessionId: session.id, requestKey: 'followup:fixture:' + i, message: 'Automatic task report ' + i,
              approvalMode: 'supervised',
            }) }), undefined, { origin: 'task-event', isCurrent: () => true, taskApprovalMode: ['auto-edit', 'supervised'][i - 1] })
            assert.equal(automatic.status, 200, await automatic.text())
            const automaticTasks = loadTasks(root).tasks.slice(i * count)
            assert.equal(automaticTasks.length, count)
            assert.ok(automaticTasks.every(task => task.user_request.text === message))
            assert.ok(automaticTasks.every(task => task.approvalMode === ['auto-edit', 'supervised'][i - 1]), 'follow-up tasks keep the approval of the finished task')
          }
          const [first, second, third] = tasks.map(task => task.user_request.images[0])
          assert.equal(tasksHandler.handleApiTasksDelete(new URL('http://localhost/api/tasks/' + ids[0]), root).status, 200)
          assert.equal(existsSync(first), false)
          assert.equal(existsSync(second), true)
          const bulk = new Request('http://localhost/api/tasks/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: ids.slice(1) }) })
          assert.equal((await tasksHandler.handleApiTasksBulkDelete(bulk, root)).status, 200)
          assert.equal(existsSync(second), false)
          assert.equal(existsSync(third), false)
        }
      }
      console.log('chain scenarios passed')
      db.close()
    `,
      ],
      {
        env: {
          ...process.env,
          ORCHESTOS_HOME: home,
          ORCHESTOS_CLAUDE_USAGE_LIVE: '0',
          OPENROUTER_API_KEY: 'fixture-key',
        },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, stdout + stderr).toBe(0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}, 30_000)
