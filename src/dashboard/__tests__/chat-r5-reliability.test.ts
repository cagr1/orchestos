import { afterAll, expect, it } from 'bun:test'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createTestExecutable } from '../../__tests__/helpers/test-executable.ts'

const fakeBin = mkdtempSync(join(tmpdir(), 'orchestos-r5-cli-'))
const compiledClaude = createTestExecutable(
  fakeBin,
  'claude',
  `
  import { existsSync, readFileSync } from 'node:fs'
  import { join } from 'node:path'
  if (Bun.argv[2] === '--help') { console.log('  --restricted  fake'); process.exit(0) }
  for await (const _chunk of Bun.stdin.stream()) {}
  const proposalPath = join(process.env.ORCHESTOS_HOME!, 'proposal.json')
  if (existsSync(proposalPath)) {
    console.log(JSON.stringify({ type: 'assistant', message: { content: [
      { type: 'text', text: 'Task proposed.' },
      ...[JSON.parse(readFileSync(proposalPath, 'utf8'))].flat().map((input, i) => (
        { type: 'tool_use', id: 'toolu_fake' + i, name: 'mcp__orchestos__create_task', input }
      )),
    ] } }))
  }
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Task proposed.', session_id: 'fake-session', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0, num_turns: 1 }))
  `,
  true,
)
afterAll(() => rmSync(fakeBin, { recursive: true, force: true }))

function installFakeClaude(home: string) {
  const bin = join(home, 'bin')
  const target = join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude')
  copyFileSync(compiledClaude, target)
  if (process.platform !== 'win32') chmodSync(target, 0o755)
}

async function isolated(body: string): Promise<any> {
  const home = mkdtempSync(join(tmpdir(), 'orchestos-r5-test-'))
  try {
    mkdirSync(join(home, 'bin'))
    installFakeClaude(home)
    const child = Bun.spawn(
      [
        process.execPath,
        '-e',
        `
      const { mkdirSync, writeFileSync, readFileSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      const { createTaskRecord } = await import('./src/dashboard/handlers/tasks.ts')
      const turns = await import('./src/db/chat-turns.ts')
      runMigrations()
      const home = process.env.ORCHESTOS_HOME
      const root = join(home, 'project')
      mkdirSync(root)
      mkdirSync(join(home, '.orchestos/cache'), { recursive: true })
      writeFileSync(join(home, '.orchestos/cache/models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: {
        'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsTools: false, maxOutputTokens: 8192 }
      }}))
      writeFileSync(join(root, 'orchestos.config.yaml'), 'permissionMode: manual\\nroles:\\n  orchestrator: { agent: api, provider: openrouter, model: mock/orchestrator }\\n  auxiliary: { agent: api, provider: openrouter, model: mock/auxiliary }\\n  executor: { agent: api, provider: openrouter, model: mock/executor }\\n  reviewer: { agent: api, provider: openrouter, model: mock/reviewer }\\n')
      writeFileSync(taskFilePath(root), 'version: 1\\nproject: fixture\\ntasks: []\\n')
      writeFileSync(join(root, 'existing.txt'), 'unchanged')
      db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', ['fixture', root, '{}', '', new Date().toISOString()])
      process.chdir(root)
      let calls = 0
      let viaClaude = false
      const useTaskTool = (input) => {
        writeFileSync(join(home, 'proposal.json'), JSON.stringify(input))
        db.run('UPDATE chat_sessions SET agent = ? WHERE id = ?', ['claude', session.id])
        viaClaude = true
      }
      let draftOutput = ['existing.txt']
      let invalidClassification = false
      const classificationRequests = []
      let beforeResponse = () => {}
      globalThis.fetch = async (url, init) => {
        if (String(url).includes('11434')) return new Response('{}', { status: 503 })
        const payload = JSON.parse(init.body)
        const system = payload.messages.find(m => m.role === 'system')?.content || ''
        calls++
        const isDraft = system.includes('skill_candidates')
        if (isDraft) classificationRequests.push(payload.messages)
        const content = isDraft
          ? JSON.stringify({ id: invalidClassification ? 123 : 'Draft ID', task_class: 'fix', description: 'Modify existing fixture', output: draftOutput, executor: 'openrouter', skill_candidates: ['fixture-skill-0', 'invented-skill'] })
          : 'fixture response'
        if (!isDraft) await beforeResponse()
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))
      }
      const session = createChatSession({ projectId: 'fixture', agent: 'api', mode: 'code' })
      const request = (key, extra = {}) => handleApiChat(new Request('http://localhost/api/chat?project=fixture', { method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'fixture request', requestKey: key, ...extra, ...(viaClaude ? { model: 'claude-sonnet-5' } : {}) }) }))
      ${body}
      db.close()
    `,
      ],
      {
        env: {
          ...process.env,
          ORCHESTOS_HOME: home,
          OPENROUTER_API_KEY: 'test-key',
          PATH: [join(home, 'bin'), process.env.PATH].filter(Boolean).join(delimiter),
        },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    const [code, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, err).toBe(0)
    return JSON.parse(out)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

it('classifies a create_task proposal without historical descriptions or skill rules and falls back on invalid JSON fields', async () => {
  const result = await isolated(`
    const { spyOn } = await import('bun:test')
    const { stringify } = await import('yaml')
    const catalog = await import('./src/skills/catalog.ts')
    const { loadTasks, mutateTasks } = await import('./src/tasks/loader.ts')
    const { handleApiNatural } = await import('./src/dashboard/handlers/project.ts')
    writeFileSync(taskFilePath(root), stringify({
      version: 1, project: 'fixture',
      tasks: Array.from({ length: 15 }, (_, i) => ({
        id: 'historical-' + i, description: ('HISTORICAL DESCRIPTION ' + i + ' ').repeat(200),
        output: ['existing.txt'], status: 'pending', retry_count: 0,
      })),
    }))
    mkdirSync(join(root, 'skills'))
    for (let i = 0; i < 10; i++) {
      const id = 'fixture-skill-' + i
      writeFileSync(join(root, 'skills', id + '.yaml'), stringify({
        id, version: '1.0.0', name: 'Fixture skill ' + i, description: 'Short description ' + i,
        instructions: 'SKILL BODY', targets: ['claude'],
        when_to_use: [('LONG SKILL RULE ' + i + ' ').repeat(200)],
      }))
    }
    const candidates = catalog.listAllSkillCandidates(root).filter(({ id }) => id.startsWith('fixture-skill-'))
    spyOn(catalog, 'listAllSkillCandidates').mockReturnValue(candidates)
    const criteria = ['Verify the fixture']
    useTaskTool({ title: 'Modify fixture', description: 'Repair the fixture', outputs: ['existing.txt'], acceptance_criteria: criteria })
    const legacyChat = () => request('legacy', { sessionId: undefined, agent: 'claude' })
    const classified = await legacyChat()
    invalidClassification = true
    const fallback = await legacyChat()
    invalidClassification = false
    const natural = await handleApiNatural(new Request('http://localhost/api/natural', {
      method: 'POST', body: JSON.stringify({ input: 'Repair the fixture' }),
    }), root)
    const [classification, retry, draft] = classificationRequests
    const tasks = loadTasks(root).tasks.slice(15)
    // Sin turno y sin clasificación, un id derivado ocupado con sufijo no corta la cadena.
    mutateTasks(root, (file) => { file.tasks.push({ id: 'chain-step-2', description: 'x', output: ['existing.txt'], status: 'pending', retry_count: 0 }) })
    useTaskTool([
      { title: 'Chain', description: 'Chain step', outputs: ['existing.txt'] },
      { title: 'Chain next', description: 'Chain next', outputs: ['existing.txt'] },
    ])
    invalidClassification = true
    const chain = await legacyChat()
    invalidClassification = false
    const chainIds = loadTasks(root).tasks.map(({ id }) => id).filter((id) => id.startsWith('chain-step'))
    console.log(JSON.stringify({
      chain: await chain.json(), chainIds,
      classified: await classified.json(), fallback: await fallback.json(),
      natural: await natural.json(), statuses: [classified.status, fallback.status, natural.status],
      system: classification?.[0].content, messages: classification?.slice(1),
      retryMessages: retry?.slice(1),
      draftHasHistory: draft?.[0].content.includes('HISTORICAL DESCRIPTION 14'),
      draftHasSkillRules: draft?.[0].content.includes('LONG SKILL RULE 9'),
      tasks,
    }))
  `)
  expect(result.system).not.toContain('HISTORICAL DESCRIPTION')
  expect(result.system).not.toContain('LONG SKILL RULE')
  expect(result.system).not.toContain('SKILL BODY')
  expect(result.system.length).toBeLessThan(3000)
  expect(result.system).toContain('historical-14')
  expect(result.system).toContain('fixture-skill-9 — Short description 9')
  expect(result.messages).toEqual([
    {
      role: 'user',
      content: expect.stringContaining('Repair the fixture'),
    },
  ])
  expect(result.messages[0].content).toContain('existing.txt')
  expect(result.messages[0].content).toContain('Verify the fixture')
  expect(result.retryMessages).toEqual(result.messages)
  expect(result.statuses).toEqual([200, 200, 200])
  expect(result.classified.autoTask).toMatchObject({ id: 'draft-id', held: true })
  expect(result.fallback.autoTask).toMatchObject({ id: 'repair-the-fixture', held: true })
  expect(result.tasks).toHaveLength(2)
  expect(result.tasks[0]).toMatchObject({
    id: 'draft-id',
    task_class: 'fix',
    skill: 'fixture-skill-0',
  })
  expect(result.tasks[1].task_class).toBeUndefined()
  expect(result.tasks[1].skill).toBeUndefined()
  expect(result.natural).toMatchObject({ id: 'draft-id', output: ['existing.txt'] })
  expect(result.draftHasHistory).toBe(true)
  expect(result.draftHasSkillRules).toBe(true)
  expect(result.chain.autoTask?.error).toBeUndefined()
  expect(result.chainIds).toHaveLength(3)
})

it('rejects concurrent HTTP requests and replays committed results without provider calls', async () => {
  const result = await isolated(`
    let entered, release
    const waiting = new Promise(resolve => entered = resolve)
    const blocker = new Promise(resolve => release = resolve)
    beforeResponse = async () => { entered(); await blocker }
    const first = request('first')
    await waiting
    const duplicate = await request('first')
    const other = await request('other')
    const before = calls
    release()
    const response = await first
    const payload = await response.json()
    const replay = await request('first')
    console.log(JSON.stringify({ payload, statuses: [response.status, duplicate.status, other.status, replay.status], before, after: calls, same: JSON.stringify(payload) === JSON.stringify(await replay.json()), turns: db.query('SELECT COUNT(*) AS n FROM chat_turns').get().n }))
  `)
  expect(result.statuses).toEqual([200, 409, 409, 200])
  expect(result.after).toBe(result.before)
  expect(result.same).toBe(true)
  expect(result.turns).toBe(1)
  expect(result.payload.turnId).toEqual(expect.any(String))
  expect(result.payload.settled).toEqual({ outcome: 'completed', reason: null })
})

it('returns an HTTP error and rolls back run/messages when the final write fails', async () => {
  const result = await isolated(`
    db.exec("CREATE TRIGGER fail_messages BEFORE INSERT ON chat_messages BEGIN SELECT RAISE(ABORT, 'injected message failure'); END")
    const response = await request('rollback')
    console.log(JSON.stringify({ payload: await response.json(), status: response.status, runs: db.query('SELECT COUNT(*) AS n FROM runs').get().n, messages: db.query('SELECT COUNT(*) AS n FROM chat_messages').get().n }))
  `)
  expect(result.status).toBeGreaterThanOrEqual(500)
  expect(result.payload.turnId).toEqual(expect.any(String))
  expect(result.payload.settled).toBeNull()
  expect(result.runs).toBe(0)
  expect(result.messages).toBe(0)
})

it('reserves before YAML creation and never renames a colliding reservation', async () => {
  const result = await isolated(`
    useTaskTool({ title: 'Modify fixture', description: 'Modify existing fixture', outputs: ['existing.txt'] })
    const before = readFileSync(taskFilePath(root), 'utf8')
    db.exec("CREATE TRIGGER fail_reservation BEFORE UPDATE OF task_id ON chat_turns BEGIN SELECT RAISE(ABORT, 'injected reservation failure'); END")
    const response = await request('reserve-fails')
    const payload = await response.json()
    const unchanged = before === readFileSync(taskFilePath(root), 'utf8')
    db.exec('DROP TRIGGER fail_reservation')
    const response2 = await request('reserve-works')
    const payload2 = await response2.json()
    const turn = turns.getTurnByRequestKey(session.id, 'reserve-works')
    const yaml = readFileSync(taskFilePath(root), 'utf8')
    const collision = createTaskRecord(root, { id: turn.task_id, description: 'duplicate', output: ['existing.txt'] }, { reservedId: true })
    db.run('UPDATE chat_turns SET status = ?, owner_expires_at = ? WHERE id = ?', ['pending', '2000-01-01', turn.id])
    const beforeRetry = calls
    const retry = await request('reserve-works')
    console.log(JSON.stringify({ unchanged, failure: payload.autoTask, held: payload2.autoTask, reserved: turn.task_id, collision, sameYaml: yaml === readFileSync(taskFilePath(root), 'utf8'), retryStatus: retry.status, noCalls: calls === beforeRetry }))
  `)
  expect(result.unchanged).toBe(true)
  expect(result.failure.error).toContain('injected reservation failure')
  expect(result.held).toMatchObject({ id: result.reserved, held: true })
  expect(result.collision.status).toBe(409)
  expect(result.sameYaml).toBe(true)
  expect(result.retryStatus).toBe(409)
  expect(result.noCalls).toBe(true)
})

it('shows invalid create_task arguments as an error and leaves tasks and runs untouched', async () => {
  const result = await isolated(`
    useTaskTool({ title: 'No files', description: 'Modify existing fixture', outputs: [] })
    const before = readFileSync(taskFilePath(root), 'utf8')
    const response = await request('empty-output')
    const payload = await response.json()
    console.log(JSON.stringify({
      status: response.status,
      autoTask: payload.autoTask,
      text: payload.text,
      sameYaml: before === readFileSync(taskFilePath(root), 'utf8'),
      tasks: JSON.parse(JSON.stringify((await import('./src/tasks/loader.ts')).loadTasks(root).tasks)),
      taskRuns: db.query('SELECT COUNT(*) AS n FROM runs WHERE task_id IS NOT NULL').get().n,
    }))
  `)
  expect(result.status).toBe(200)
  expect(result.autoTask).toEqual({ error: 'create_task: `outputs` must name at least one file' })
  expect(result.text).toStartWith('Task proposed.')
  expect(result.text).toContain('⚠ Could not auto-create the task')
  expect(result.sameYaml).toBe(true)
  expect(result.tasks).toEqual([])
  expect(result.taskRuns).toBe(0)
})

it('una llamada a create_task corregida crea la tarea; la rechazada no la anula', async () => {
  const result = await isolated(`
    const good = { title: 'Fixed', description: 'Modify existing fixture', outputs: ['existing.txt'] }
    const bad = { ...good, outputs: [] }
    const { loadTasks } = await import('./src/tasks/loader.ts')
    useTaskTool([{ ...bad, title: ' Fixed ' }, good])
    const corrected = await (await request('corrected')).json()
    const created = loadTasks(root).tasks.length
    useTaskTool([good, bad])
    const pending = await (await request('uncorrected')).json()
    useTaskTool([{ ...bad, title: 'Other' }, good])
    const distinct = await (await request('distinct')).json()
    console.log(JSON.stringify({ corrected, pending, distinct, created, total: loadTasks(root).tasks.length }))
  `)
  expect(result.corrected.autoTask.error).toBeUndefined()
  expect(result.corrected.text).not.toContain('Could not auto-create')
  expect(result.created).toBe(1)
  // La última palabra del agente fue inválida, o la inválida era otra tarea: se avisa y no se crea a medias.
  for (const turn of [result.pending, result.distinct])
    expect(turn.autoTask).toEqual({ error: 'create_task: `outputs` must name at least one file' })
  expect(result.total).toBe(1)
})

it('rejects createTaskRecord without touching tasks.yaml when output is empty', async () => {
  const result = await isolated(`
    const before = readFileSync(taskFilePath(root), 'utf8')
    const invalid = createTaskRecord(root, { description: 'No files', output: [] })
    console.log(JSON.stringify({ invalid, sameYaml: before === readFileSync(taskFilePath(root), 'utf8') }))
  `)
  expect(result.invalid).toEqual({
    error: '"output" must be a non-empty array — this is the contract',
    status: 400,
  })
  expect(result.sameYaml).toBe(true)
})

it('chat does not create a task in a project that is not a git repository', async () => {
  const result = await isolated(`
    useTaskTool({ title: 'Modify fixture', description: 'Modify existing fixture', outputs: ['existing.txt'] })
    writeFileSync(join(root, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: api, provider: openrouter, model: mock/orchestrator }\\n')
    const response = await request('missing-roles')
    const payload = await response.json()
    const { loadTasks } = await import('./src/tasks/loader.ts')
    console.log(JSON.stringify({ status: response.status, payload, tasks: loadTasks(root).tasks, calls }))
  `)
  expect(result.status, JSON.stringify(result.payload)).toBe(200)
  expect(result.payload.text).toContain(
    '⚠ Could not auto-create the task: This project is not a git repository',
  )
  expect(result.tasks).toEqual([])
  expect(result.calls).toBe(0)
})

for (const mode of ['supervised', 'auto-edit', 'full', undefined]) {
  it(`chat persists approvalMode ${mode ?? 'auto-edit by default'} on the created task`, async () => {
    const result = await isolated(`
      useTaskTool({ title: 'Modify fixture', description: 'Modify existing fixture', outputs: ['existing.txt'] })
      const response = await request('approval-mode', ${JSON.stringify(mode === undefined ? {} : { approvalMode: mode })})
      const payload = await response.json()
      const { loadTasks } = await import('./src/tasks/loader.ts')
      console.log(JSON.stringify({ status: response.status, payload, mode: loadTasks(root).tasks[0]?.approvalMode }))
    `)
    expect(result.status).toBe(200)
    expect(result.payload.autoTask.held).toBe(true)
    expect(result.mode).toBe(mode ?? 'auto-edit')
  })
}
it('chat rejects invalid approvalMode before calling providers or creating tasks', async () => {
  const result = await isolated(`
    const statuses = []
    for (const approvalMode of ['invalid', null, 7, {}, ['full']]) {
      const response = await request('invalid-mode', { approvalMode })
      statuses.push(response.status)
    }
    const { loadTasks } = await import('./src/tasks/loader.ts')
    console.log(JSON.stringify({ statuses, calls, tasks: loadTasks(root).tasks.length }))
  `)
  expect(result).toEqual({ statuses: [400, 400, 400, 400, 400], calls: 0, tasks: 0 })
})

it('reports pending from the DB when best-effort failure persistence fails', async () => {
  const result = await isolated(`
    db.exec("CREATE TRIGGER fail_turn BEFORE UPDATE OF status ON chat_turns BEGIN SELECT RAISE(ABORT, 'injected turn failure'); END")
    globalThis.fetch = async () => { throw new Error('injected provider failure') }
    const response = await request('failure-write')
    const payload = await response.json()
    console.log(JSON.stringify({ status: response.status, payload, turn: turns.getTurn(payload.turnId) }))
  `)
  expect(result.status).toBe(502)
  expect(result.payload.turnId).toBe(result.turn.id)
  expect(result.turn.status).toBe('pending')
  expect(result.payload.settled).toBeNull()
})

it('returns the persisted failed result after a provider error', async () => {
  const result = await isolated(`
    globalThis.fetch = async () => { throw new Error('injected provider failure') }
    const response = await request('provider-failed')
    const payload = await response.json()
    console.log(JSON.stringify({ status: response.status, payload, turn: turns.getTurn(payload.turnId) }))
  `)
  expect(result.status).toBe(502)
  expect(result.payload.turnId).toBe(result.turn.id)
  expect(result.payload.settled).toEqual({ outcome: 'failed', reason: result.turn.error })
})

for (const outcome of ['cancelled', 'interrupted'] as const) {
  it(`returns the persisted ${outcome} result after abort`, async () => {
    const result = await isolated(`
      const registry = await import('./src/dashboard/handlers/chat-turn-registry.ts')
      beforeResponse = async () => {
        ${outcome === 'cancelled' ? 'registry.stopActiveChatTurn(session.id)' : 'const log = console.log; console.log = () => {}; try { registry.interruptActiveChatTurns() } finally { console.log = log }'}
        throw new Error('aborted fixture')
      }
      const response = await request('abort')
      const payload = await response.json()
      console.log(JSON.stringify({ status: response.status, payload, turn: turns.getTurn(payload.turnId) }))
    `)
    expect(result.status).toBe(200)
    expect(result.payload.turnId).toBe(result.turn.id)
    expect(result.payload.settled).toEqual({ outcome, reason: result.turn.error })
    expect(result.payload[outcome === 'cancelled' ? 'stopped' : 'interrupted']).toBe(true)
  })
}
