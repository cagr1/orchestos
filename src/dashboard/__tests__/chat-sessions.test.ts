import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createTestExecutable } from '../../__tests__/helpers/test-executable.ts'
import { resolveChatCost } from '../handlers/chat.ts'
import { isSubagentTool } from '../handlers/chat-turn-registry.ts'

// CC.1-D1 — este archivo prueba el WIRING (agente → transporte correcto),
// nunca el binario real (eso ya lo cubre el gate en vivo de CC.5). Sin esto,
// una máquina de dev con claude/codex/opencode instalados haría que los
// tests que ejercitan esos agentes spawneen procesos reales y gasten cupo —
// filtrar los directorios que contienen esos ejecutables del PATH del subproceso
// deja el resultado determinístico (siempre "binary not found") sin importar
// el host, igual que ya pasa naturalmente en CI.
const NO_CLI_PATH = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((dir) => {
    const suffixes = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat', '.com'] : ['']
    return (
      dir &&
      !['claude', 'codex', 'opencode'].some((cli) =>
        suffixes.some((suffix) => existsSync(join(dir, cli + suffix))),
      )
    )
  })
  .join(delimiter)

async function runIsolated(
  body: string,
  extraEnv: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const home = mkdtempSync(join(tmpdir(), 'orchestos-chat-sessions-'))
  try {
    // CI.49 — seed an empty CLI model catalog so login-shell opencode discovery cannot stall chat tests.
    body =
      "await (await import('./src/dashboard/chat-cli-models.ts')).readCliModelCatalogsCached({ read: async () => [] });\n" +
      body
    // CI.26 — sin cache de catálogo fresco, `ensureCatalogLoaded` pega a OpenRouter (hasta 10 s) y el
    // subproceso no sale hasta que el fetch termina: con red lenta el test revienta su timeout de 5 s.
    // Cada test que necesita un catálogo propio lo escribe encima.
    mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
    writeFileSync(
      join(home, '.orchestos', 'cache', 'models.json'),
      JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: {} }),
    )
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      ORCHESTOS_HOME: home,
      ORCHESTOS_CLI_SEARCH_PATH: '1',
      OPENROUTER_API_KEY: 'test-key',
      PATH: NO_CLI_PATH,
      ...extraEnv,
    }
    if (env.FAKE_CODEX) {
      const bin = join(home, 'bin')
      mkdirSync(bin, { recursive: true })
      createTestExecutable(
        bin,
        'codex',
        `
        if (Bun.argv[2] === 'app-server') process.exit(1)
        console.log('{"type":"item.completed","item":{"type":"agent_message","text":"Codex reply"}}')
        console.log('{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}')
      `,
      )
      env.PATH = [bin, NO_CLI_PATH].filter(Boolean).join(delimiter)
      delete env.FAKE_CODEX
    }
    if (env.FAKE_CLAUDE_R6) {
      const bin = join(home, 'bin')
      mkdirSync(bin, { recursive: true })
      const source = readFileSync(
        new URL('../../../scripts/fixtures/claude-r6.ts', import.meta.url),
        'utf8',
      )
      createTestExecutable(bin, 'claude', source, true)
      env.PATH = [bin, env.PATH].filter(Boolean).join(delimiter)
      delete env.FAKE_CLAUDE_R6
    }
    if (env.FAKE_CLAUDE || env.FAKE_LESSONS) {
      // AT.20 — claude falso: `--help` declara --restricted y el stream trae la llamada MCP real
      // (misma forma que src/mcp/__fixtures__/claude-create-task-assistant.json).
      const bin = join(home, 'bin')
      mkdirSync(bin, { recursive: true })
      const assistant = JSON.stringify({
        type: 'assistant',
        message: {
          content: env.FAKE_LESSONS
            ? JSON.parse(env.FAKE_LESSONS).map((input: unknown, index: number) => ({
                type: 'tool_use',
                id: `lesson-${index}`,
                name: env.FAKE_LESSON_TOOL ?? 'mcp__orchestos__propose_lesson',
                input,
              }))
            : [
                { type: 'text', text: 'Task proposed.' },
                {
                  type: 'tool_use',
                  id: 'toolu_fake',
                  name: 'mcp__orchestos__create_task',
                  input: JSON.parse(env.FAKE_CLAUDE!),
                },
              ],
        },
      })
      const result = JSON.stringify({
        type: 'result',
        subtype: env.FAKE_LESSON_FAIL ? 'error_during_execution' : 'success',
        is_error: !!env.FAKE_LESSON_FAIL,
        result: 'Task proposed.',
        session_id: 'fake-session',
        usage: { input_tokens: 10, output_tokens: 5 },
        total_cost_usd: 0,
        num_turns: 2,
      })
      createTestExecutable(
        bin,
        'claude',
        `
        import { writeFileSync } from 'node:fs'
        if (Bun.argv[2] === '--help') { console.log('  --restricted  fake'); process.exit(0) }
        writeFileSync(process.env.ORCHESTOS_HOME + '/fake-claude-args.txt', Bun.argv.slice(2).join('\\n') + '\\n')
        for await (const _chunk of Bun.stdin.stream()) {}
        console.log(${JSON.stringify(assistant)})
        console.log(${JSON.stringify(result)})
      `,
        true,
      )
      env.PATH = [bin, env.PATH].filter(Boolean).join(delimiter)
      delete env.FAKE_CLAUDE
      delete env.FAKE_LESSONS
      delete env.FAKE_LESSON_FAIL
    }
    const proc = Bun.spawn([process.execPath, '-e', body], {
      cwd: process.cwd(),
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    expect(exitCode, stderr).toBe(0)
    return JSON.parse(stdout) as Record<string, unknown>
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

describe('CC.2 — chat sessions backend', () => {
  it('recognizes the Claude subagent tool names', () => {
    expect(['Agent', 'Task', 'Bash', 'agent', 'spawn_agent'].map(isSubagentTool)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
  })

  it('reports active sessions in other registered projects and omits removed projects', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { deleteProject, getProject, upsertProject } = await import('./src/db/projects.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChatActivity, handleApiChatSessionsList } = await import('./src/dashboard/handlers/chat-sessions.ts')
      const { registerChatTurn, trackChatTurnSubagent, unregisterChatTurn } = await import('./src/dashboard/handlers/chat-turn-registry.ts')
      runMigrations()
      const createProject = (name) => {
        const path = process.env.ORCHESTOS_HOME + '/' + name
        upsertProject(path, {}, '')
        return getProject(path).id
      }
      const visible = createProject('visible')
      const other = createProject('other')
      const removed = createProject('removed')
      const active = createChatSession({ projectId: other, agent: 'claude', title: 'Active' })
      const excluded = createChatSession({ projectId: removed, agent: 'claude', title: 'Removed' })
      createChatSession({ projectId: other, agent: 'claude', title: 'Idle' })
      registerChatTurn(active.id, 'active-turn', 'claude')
      registerChatTurn(excluded.id, 'removed-turn', 'claude')
      trackChatTurnSubagent(active.id, 'active-turn', { type: 'tool_use', toolUseId: 'subagent', label: 'Agent' })
      deleteProject(removed)
      const scoped = await handleApiChatSessionsList(new Request('http://localhost/api/chat/sessions?project=' + visible)).json()
      const activity = await handleApiChatActivity().json()
      unregisterChatTurn(active.id, 'active-turn')
      const finished = await handleApiChatActivity().json()
      process.stdout.write(JSON.stringify({ scoped, activity, finished, id: active.id, projectId: other }))
      db.close()
    `)
    expect(result.scoped).toEqual([])
    expect(result.activity).toEqual([
      { id: result.id, projectId: result.projectId, running: true, delegating: true },
    ])
    expect(result.finished).toEqual([])
  })

  it('reports delegation only while a Claude turn has unresolved subagent calls', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { beginTurn, interruptChatTurn } = await import('./src/db/chat-turns.ts')
      const { handleApiChatSessionsList } = await import('./src/dashboard/handlers/chat-sessions.ts')
      const { registerChatTurn, trackChatTurnSubagent } = await import('./src/dashboard/handlers/chat-turn-registry.ts')
      const { claudeEventToStep } = await import('./src/run/executors/step-event.ts')
      runMigrations()
      const start = (agent) => {
        const session = createChatSession({ projectId: null, agent, title: agent })
        const { turn } = beginTurn({ sessionId: session.id, projectId: null, requestKey: agent, inputFingerprint: agent, owner: 'test' })
        registerChatTurn(session.id, turn.id, agent)
        return { session, turn }
      }
      const claude = start('claude')
      const codex = start('codex')
      const emit = ({ session, turn }, event) => {
        for (const step of claudeEventToStep(event)) trackChatTurnSubagent(session.id, turn.id, step)
      }
      const toolUse = (id, name) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name }] } })
      const toolResult = (id, is_error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error }] } })
      const snapshot = async () => {
        const url = new URL('http://localhost/api/chat/sessions?project=none')
        const rows = await handleApiChatSessionsList(new Request(url)).json()
        return [claude, codex].map(({ session }) => rows.find(row => row.id === session.id).delegating)
      }
      emit(claude, toolUse('read', 'Read'))
      emit(codex, toolUse('codex-agent', 'Agent'))
      const before = await snapshot()
      emit(claude, toolUse('a', 'Agent'))
      emit(claude, toolUse('b', 'Task'))
      emit(claude, toolResult('read'))
      const pending = await snapshot()
      emit(claude, toolResult('a'))
      const partiallyResolved = await snapshot()
      emit(claude, toolResult('b', true))
      const resolved = await snapshot()
      emit(claude, toolUse('c', 'Agent'))
      interruptChatTurn(claude.turn.id)
      const inactive = await snapshot()
      process.stdout.write(JSON.stringify({ before, pending, partiallyResolved, resolved, inactive }))
      db.close()
    `)
    expect(result).toEqual({
      before: [false, false],
      pending: [true, false],
      partiallyResolved: [true, false],
      resolved: [false, false],
      inactive: [false, false],
    })
  })

  it('displays only exact own-agent title prefixes without modifying stored titles', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { handleApiChatSessionsList } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const fixtures = [['claude', 'Claude: hello'], ['codex', 'Codex: hello'], ['codex', 'Claude: legitimate'], ['claude', 'Notes: legitimate'], ['claude', 'claude: lowercase'], ['claude', 'Claude:no space'], ['api', 'OpenRouter: hello'], ['api', 'ChatGPT: hello']]
      const created = fixtures.map(([agent, title]) => sessions.createChatSession({ projectId: null, agent, title }))
      const { beginTurn } = await import('./src/db/chat-turns.ts')
      beginTurn({ sessionId: created[0].id, projectId: null, requestKey: 'running', inputFingerprint: 'running', owner: 'test' })
      const url = new URL('http://localhost/api/chat/sessions?project=none')
      const rows = await handleApiChatSessionsList(new Request(url)).json()
      process.stdout.write(JSON.stringify({ displayed: created.map(s => rows.find(r => r.id === s.id).title), stored: created.map(s => sessions.getChatSession(s.id).title), running: created.map(s => rows.find(r => r.id === s.id).running) }))
      db.close()
    `)
    expect(result.displayed).toEqual([
      'hello',
      'hello',
      'Claude: legitimate',
      'Notes: legitimate',
      'claude: lowercase',
      'Claude:no space',
      'hello',
      'hello',
    ])
    expect(result.stored).toEqual([
      'Claude: hello',
      'Codex: hello',
      'Claude: legitimate',
      'Notes: legitimate',
      'claude: lowercase',
      'Claude:no space',
      'OpenRouter: hello',
      'ChatGPT: hello',
    ])
    expect(result.running).toEqual([true, false, false, false, false, false, false, false])
  })

  it('reports thread context from the last run and selected catalog model', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const fs = await import('node:fs')
      const path = await import('node:path')
      fs.mkdirSync(path.join(process.env.ORCHESTOS_HOME, '.orchestos/cache'), { recursive: true })
      fs.writeFileSync(path.join(process.env.ORCHESTOS_HOME, '.orchestos/cache/models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'catalog/test-model': { contextLength: 20000, priceIn: 1, priceOut: 1, supportsReasoning: false, supportsTools: false, maxOutputTokens: 1000, supportsVision: false }, 'openai/gpt-6-luna': { contextLength: 256000, priceIn: 1, priceOut: 1, supportsReasoning: false, supportsTools: false, maxOutputTokens: 1000, supportsVision: false } } }))
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const { handleApiChatSessionContext } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const claimed = turns.beginTurn({ sessionId: session.id, projectId: null, requestKey: 'context', inputFingerprint: 'context', owner: 'test' })
      const runId = 'context-run'
      db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [runId, 'test', 'chat', 'gpt-6-luna via Codex CLI (effort: medium)', 'test', 'done', 100, 9000, 500, 400, new Date().toISOString()])
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', [runId, claimed.turn.id])
      const known = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + session.id + '/context?model=catalog%2Ftest-model'))).json()
      const unknown = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + session.id + '/context?model=unknown%2Fmodel'))).json()
      const cleanedRunModel = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + session.id + '/context'))).json()
      const emptySession = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const empty = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + emptySession.id + '/context'))).json()
      const missing = await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/missing/context'))
      const measuredSession = sessions.createChatSession({ projectId: null, agent: 'claude' })
      const measuredTurn = turns.beginTurn({ sessionId: measuredSession.id, projectId: null, requestKey: 'measured', inputFingerprint: 'measured', owner: 'test' })
      db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['measured-run', 'test', 'chat', 'claude-haiku-5-5 via Claude Code CLI', 'claude', 'done', 4, 31089, 13837, 362, 22706, 1000000, new Date().toISOString()])
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', ['measured-run', measuredTurn.turn.id])
      const measured = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + measuredSession.id + '/context'))).json()
      const measuredOtherModel = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + measuredSession.id + '/context?model=catalog%2Ftest-model'))).json()
      const nullWindowSession = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const nullWindowTurn = turns.beginTurn({ sessionId: nullWindowSession.id, projectId: null, requestKey: 'null-window', inputFingerprint: 'null-window', owner: 'test' })
      db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['null-window-run', 'test', 'chat', 'gpt-6-luna via Codex CLI', 'codex', 'done', 4, 31089, 13837, 362, 32569, null, new Date().toISOString()])
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', ['null-window-run', nullWindowTurn.turn.id])
      const nullWindow = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + nullWindowSession.id + '/context'))).json()
      const differentModelSession = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const differentModelTurn = turns.beginTurn({ sessionId: differentModelSession.id, projectId: null, requestKey: 'different-model', inputFingerprint: 'different-model', owner: 'test' })
      db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['different-model-run', 'test', 'chat', 'gpt-6-luna via Codex CLI', 'codex', 'done', 4, 31089, 13837, 362, 32569, 258400, new Date().toISOString()])
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', ['different-model-run', differentModelTurn.turn.id])
      const differentModel = await (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + differentModelSession.id + '/context?model=catalog%2Ftest-model'))).json()
      process.stdout.write(JSON.stringify({ known, unknown, cleanedRunModel, empty, missing: missing.status, measured, measuredOtherModel, nullWindow, differentModel }))
      db.close()
    `)
    expect(result.known).toEqual({
      used: 10000,
      window: 20000,
      pct: 50,
      model: 'catalog/test-model',
      source: 'estimated',
      engine: 'test',
    })
    expect(result.unknown).toEqual({
      used: 10000,
      window: null,
      pct: null,
      model: 'unknown/model',
      source: 'estimated',
      engine: 'test',
    })
    expect(result.cleanedRunModel).toEqual({
      used: 10000,
      window: 256000,
      pct: (10000 / 256000) * 100,
      model: 'gpt-6-luna',
      source: 'estimated',
      engine: 'test',
    })
    expect(result.measured).toEqual({
      used: 22706,
      window: 1000000,
      pct: (22706 / 1000000) * 100,
      model: 'claude-haiku-5-5',
      source: 'measured',
      engine: 'claude',
    })
    expect(result.measuredOtherModel).toMatchObject({
      source: 'estimated',
      model: 'catalog/test-model',
    })
    expect(result.nullWindow).toMatchObject({
      used: 32569,
      source: 'estimated',
    })
    expect(result.differentModel).toMatchObject({
      used: 32569,
      window: 20000,
      source: 'estimated',
      model: 'catalog/test-model',
    })
    expect(result.empty).toEqual({
      used: null,
      window: null,
      pct: null,
      model: null,
      source: null,
      engine: null,
    })
    expect(result.missing).toBe(404)
  })

  it('takes the Codex window from its own catalog and never sums an unmeasured CLI turn', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const fs = await import('node:fs')
      const path = await import('node:path')
      const info = { contextLength: 1050000, priceIn: 1, priceOut: 1, supportsReasoning: false, supportsTools: false, maxOutputTokens: 1000, supportsVision: false }
      fs.writeFileSync(path.join(process.env.ORCHESTOS_HOME, '.orchestos/cache/models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'openai/gpt-6.3-astra': info, 'openai/gpt-6.3-astra:batch': info } }))
      fs.mkdirSync(path.join(process.env.HOME, '.codex'), { recursive: true })
      fs.writeFileSync(path.join(process.env.HOME, '.codex/models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6.3-astra', context_window: 272000, max_context_window: 872000, effective_context_window_percent: 95 }] }))
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const { handleApiChatSessionContext } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const claimed = turns.beginTurn({ sessionId: session.id, projectId: null, requestKey: 'astra', inputFingerprint: 'astra', owner: 'test' })
      db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, output_tokens, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['sol', 'test', 'chat', 'gpt-6.2-sol', 'codex', 'done', 900000, 10, 25840, 475000, new Date().toISOString()])
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', ['sol', claimed.turn.id])
      const context = async () => (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + session.id + '/context?model=gpt-6.3-astra'))).json()
      const astra = await context()
      db.run('UPDATE runs SET context_used_tokens = NULL WHERE id = ?', ['sol'])
      const unmeasured = await context()
      process.stdout.write(JSON.stringify({ astra, unmeasured }))
      db.close()
    `)
    expect(result.astra).toMatchObject({ used: 25840, window: 258400, modelMax: 1050000, pct: 10 })
    expect(result.unmeasured).toMatchObject({ used: null, pct: null })
  })

  it('uses the latest measured window for the selected model from the same provider', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const fs = await import('node:fs')
      const path = await import('node:path')
      fs.writeFileSync(path.join(process.env.ORCHESTOS_HOME, '.orchestos/cache/models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'catalog/test-model': { contextLength: 20000, priceIn: 1, priceOut: 1, supportsReasoning: false, supportsTools: false, maxOutputTokens: 1000, supportsVision: false } } }))
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const { handleApiChatSessionContext } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const claimed = turns.beginTurn({ sessionId: session.id, projectId: null, requestKey: 'measured-window', inputFingerprint: 'measured-window', owner: 'test' })
      const fixtures = [
        ['older-sol', 'gpt-6.1-sol via Codex CLI', 'codex', 470000, '2026-11-18T00:00:00.000Z'],
        ['sol', 'gpt-6.1-sol via Codex CLI', 'codex', 475000, '2026-11-19T00:00:00.000Z'],
        ['claude-sol', 'gpt-6.1-sol via Codex CLI', 'claude', 999000, '2026-11-20T00:00:00.000Z'],
        ['luna', 'gpt-6-luna via Codex CLI', 'codex', 258400, '2026-11-21T00:00:00.000Z'],
      ]
      for (const [id, model, provider, window, created] of fixtures) {
        db.run('INSERT INTO runs (id, prompt, task_class, model, provider, status, input_tokens, output_tokens, context_used_tokens, context_window_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, 'test', 'chat', model, provider, 'done', 30000, 2569, 32569, window, created])
      }
      db.run('UPDATE chat_turns SET run_id = ? WHERE id = ?', ['luna', claimed.turn.id])
      const context = async (model) => (await handleApiChatSessionContext(new URL('http://localhost/api/chat/sessions/' + session.id + '/context?model=' + encodeURIComponent(model)))).json()
      const selected = await context('gpt-6.1-sol')
      const catalog = await context('catalog/test-model')
      db.run('UPDATE runs SET context_used_tokens = NULL WHERE id = ?', ['luna'])
      const tokenFallback = await context('gpt-6.1-sol')
      process.stdout.write(JSON.stringify({ selected, catalog, tokenFallback }))
      db.close()
    `)
    expect(result.selected).toEqual({
      used: 32569,
      window: 475000,
      pct: (32569 / 475000) * 100,
      model: 'gpt-6.1-sol',
      source: 'estimated',
      engine: 'codex',
    })
    expect(result.catalog).toMatchObject({ window: 20000, source: 'estimated', used: 32569 })
    expect(result.tokenFallback).toMatchObject({ used: null, pct: null })
  })

  it('ignores legacy auxiliary-unassigned envelope fields', async () => {
    const result = await runIsolated(
      `
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ projectId: null, agent: 'codex' })
      const now = new Date().toISOString()
      db.run('INSERT INTO chat_turns (id, session_id, project_id, request_key, input_fingerprint, status, response_envelope_json, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)', ['turn-aux', session.id, 'request-aux', 'fingerprint', 'completed', JSON.stringify({ auxiliaryRoleUnassigned: true }), now, now])
      sessions.appendChatExchange({ sessionId: session.id, userContent: 'build something', assistantContent: 'No task created.', model: 'gpt-6-luna', turnId: 'turn-aux' })
      const response = await handlers.handleApiChatSessionMessages(new URL('http://localhost/api/chat/sessions/' + session.id + '/messages'))
      process.stdout.write(JSON.stringify(await response.json()))
      db.close()
      `,
    )
    const assistantMessage = (result as unknown as Array<Record<string, unknown>>).find(
      (row) => row.role === 'assistant',
    )
    expect(assistantMessage).toMatchObject({ content: 'No task created.' })
    expect(assistantMessage).not.toHaveProperty('auxiliaryRoleUnassigned')
  })

  it('UI.13.4b persists console commands, applies runner boundaries and cascades on delete', async () => {
    const result = await runIsolated(
      `
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const projectPath = join(home, 'console-project')
      mkdirSync(join(projectPath, 'src'), { recursive: true })
      writeFileSync(join(projectPath, 'src', 'ok.txt'), 'ok')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations()
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['console-project', projectPath, '{}', '', new Date().toISOString()])
      const session = sessions.createChatSession({ projectId: 'console-project', agent: 'api', mode: 'code' })
      const post = (cmd) => route(new Request('http://localhost:50852/api/chat/sessions/' + session.id + '/exec', { method: 'POST', headers: { 'X-Orchestos-Project-Id': 'console-project' }, body: JSON.stringify({ cmd }) }), 50852)
      const ok = await post('ls src')
      const pipe = await post('ls | wc')
      const outside = await post('cat ../secret.txt')
      const consoleResponse = await route(new Request('http://localhost:50852/api/chat/sessions/' + session.id + '/console', { headers: { 'x-orchestos-project-id': 'console-project' } }), 50852)
      const lines = await consoleResponse.json()
      const beforeDelete = db.query('SELECT COUNT(*) AS count FROM console_commands WHERE session_id = ?').get(session.id).count
      sessions.deleteChatSession(session.id)
      const afterDelete = db.query('SELECT COUNT(*) AS count FROM console_commands WHERE session_id = ?').get(session.id).count
      process.stdout.write(JSON.stringify({ statuses: [ok.status, pipe.status, outside.status], ok: await ok.clone().json(), lines, beforeDelete, afterDelete }))
      db.close()
    `,
    )
    expect(result.statuses).toEqual([200, 200, 200])
    expect(result.ok).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('ok.txt') })
    const consoleLines = (result.lines as { lines: Array<{ kind: string; text: string }> }).lines
    expect(consoleLines.some((line) => line.text === '$ ls src')).toBe(true)
    expect(consoleLines.some((line) => line.text.includes('path outside project'))).toBe(true)
    expect(result.beforeDelete).toBe(3)
    expect(result.afterDelete).toBe(0)
  })

  it('lists general sessions separately from project sessions', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { mkdirSync } = await import('node:fs')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      runMigrations()
      const root = process.env.ORCHESTOS_HOME + '/ui91-project'
      mkdirSync(root, { recursive: true })
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['ui91-project', root, '{}', '', new Date().toISOString()])
      const general = sessions.createChatSession({ projectId: null, agent: 'api' })
      const project = sessions.createChatSession({ projectId: 'ui91-project', agent: 'api' })
      const generalResponse = handlers.handleApiChatSessionsList(new Request('http://localhost/api/chat/sessions?project=none'))
      const projectResponse = handlers.handleApiChatSessionsList(new Request('http://localhost/api/chat/sessions?project=ui91-project', { headers: { 'X-Orchestos-Project-Id': 'ui91-project' } }))
      process.stdout.write(JSON.stringify({ general: await generalResponse.json(), project: await projectResponse.json(), ids: [general.id, project.id] }))
      db.close()
    `)
    const ids = result.ids as string[]
    expect((result.general as Array<{ id: string }>).map((row) => row.id)).toEqual([ids[0]!])
    expect((result.project as Array<{ id: string }>).map((row) => row.id)).toEqual([ids[1]!])
  })

  it('R.6 mantiene explícito el origen del costo: reportado, estimado o desconocido', () => {
    expect(resolveChatCost('claude-sonnet-5 via Claude Code CLI', 0.12)).toEqual({
      usd: 0.12,
      source: 'reported',
    })
    expect(resolveChatCost('openai/gpt-4o')).toEqual({ usd: 0, source: 'estimated' })
    expect(resolveChatCost('unrecognized CLI label')).toEqual({ usd: 0, source: 'unknown' })
  })

  it('R.6 persiste el costo canónico del CLI en sesión y legacy, con procedencia real', async () => {
    const result = await runIsolated(
      `
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const root = join(home, 'r6-chat-project')
      mkdirSync(root, { recursive: true })
      mkdirSync(join(home, '.claude'), { recursive: true })
      writeFileSync(join(home, '.claude', 'stats-cache.json'), JSON.stringify({ modelUsage: { 'claude-sonnet-5': {} } }))
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: claude, model: claude-sonnet-5 }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations(); process.chdir(root)
      globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"isTask":false,"reason":"chat"}' } }] }), { status: 200 })
      const session = createChatSession({ agent: 'claude', mode: 'chat' })
      const post = (body) => handleApiChat(new Request('http://localhost/api/chat', { method: 'POST', body: JSON.stringify(body) }))
      const emptyModelResponse = await post({ sessionId: session.id, message: 'R6 empty model fixture' })
      const emptyModelRunCount = db.query('SELECT COUNT(*) AS count FROM runs').get().count
      const sessionResponse = await post({ sessionId: session.id, requestKey: 'reported', message: 'R6 reported cost fixture', model: 'claude-sonnet-5', effort: 'max' })
      const zeroResponse = await post({ message: 'R6 zero cost fixture', model: 'claude-sonnet-5', effort: 'low' })
      const estimatedResponse = await post({ message: 'R6 estimated cost fixture', model: 'claude-sonnet-5', effort: 'medium' })
      const unknownResponse = await post({ message: 'R6 unknown model fixture', model: 'claude-sonnet-5', effort: 'high' })
      const rows = db.query('SELECT model, usd_cost, cost_breakdown_json FROM runs WHERE task_class = "chat" ORDER BY created_at').all()
      const api = await (await route(new Request('http://localhost:50852/api/runs?limit=10'), 50852)).json()
      process.stdout.write(JSON.stringify({ emptyModelStatus: emptyModelResponse.status, emptyModelRunCount, statuses: [sessionResponse.status, zeroResponse.status, estimatedResponse.status, unknownResponse.status], rows, api }))
      db.close()
    `,
      { FAKE_CLAUDE_R6: '1' },
    )

    expect(result.emptyModelStatus).toBe(200)
    expect(result.emptyModelRunCount).toBe(1)
    expect(result.statuses).toEqual([200, 200, 200, 200])
    const rows = result.rows as Array<{
      model: string
      usd_cost: number
      cost_breakdown_json: string
    }>
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ model: 'claude-sonnet-5', usd_cost: 0.0123 }),
        expect.objectContaining({ model: 'claude-sonnet-5', usd_cost: 0 }),
        expect.objectContaining({ model: 'openai/gpt-4o', usd_cost: 0.0225 }),
        expect.objectContaining({ model: 'unknown-cli-model', usd_cost: 0 }),
      ]),
    )
    expect(rows.every((row) => !row.model.includes('via Claude Code CLI'))).toBe(true)
    const api = result.api as Array<{ model: string; costUsd: number | null; costSource: string }>
    expect(api).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          model: 'claude-sonnet-5',
          costUsd: 0.0123,
          costSource: 'reported',
        }),
        expect.objectContaining({ model: 'claude-sonnet-5', costUsd: 0, costSource: 'reported' }),
        expect.objectContaining({
          model: 'openai/gpt-4o',
          costUsd: 0.0225,
          costSource: 'estimated',
        }),
        expect.objectContaining({
          model: 'unknown-cli-model',
          costUsd: null,
          costSource: 'unknown',
        }),
      ]),
    )
  })
  it('creates a general session using the injected default resolver', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { handleApiChatSessionsCreate } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const response = await handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: null })
      }), undefined, {
        detect: () => [{ id: 'codex', installed: true }],
        health: async () => [{ id: 'codex', functional: true }],
        chat: () => true,
        key: () => undefined,
      })
      console.log(JSON.stringify({ status: response.status, session: await response.json() }))
    `)
    expect(result.status).toBe(201)
    expect((result.session as { agent: string }).agent).toBe('codex')
  })

  it('implements CRUD, immutable agent, persistence and cascade delete', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations()
      const projectPath = join(process.env.ORCHESTOS_HOME, 'p1')
      mkdirSync(projectPath, { recursive: true })
      writeFileSync(join(projectPath, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: codex, model: gpt-6-luna }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['p1', projectPath, '{}', '', new Date().toISOString()])

      const createdResponse = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', headers: { 'X-Orchestos-Project-Id': 'stale-project' }, body: JSON.stringify({ projectId: 'p1', agent: 'claude', mode: 'chat', title: 'Session one' })
      }))
      const created = await createdResponse.json()
      const projectDefaultResponse = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: 'p1', agent: 'api' })
      }))
      const projectDefault = await projectDefaultResponse.json()
      const generalDefaultResponse = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: null, agent: 'api' })
      }))
      const generalDefault = await generalDefaultResponse.json()
      // I.4 (Mes 30) — el listado ahora filtra por proyecto activo (evita
      // mezclar chats de proyectos distintos); sin header/query cae a null
      // (sesiones "generales"), donde esta sesión (project_id='p1') no
      // aparecería — se pasa el header para listar el proyecto correcto.
      const routedListResponse = await route(new Request('http://localhost:50852/api/chat/sessions', {
        headers: { 'X-Orchestos-Project-Id': 'p1' },
      }), 50852)
      const routedList = await routedListResponse.json()
      const immutableResponse = await handlers.handleApiChatSessionPatch(new Request('http://localhost/api/chat/sessions/' + created.id, {
        method: 'PATCH', body: JSON.stringify({ agent: 'api' })
      }), new URL('http://localhost/api/chat/sessions/' + created.id))
      const updatedResponse = await handlers.handleApiChatSessionPatch(new Request('http://localhost/api/chat/sessions/' + created.id, {
        method: 'PATCH', body: JSON.stringify({ mode: 'code', title: 'Renamed' })
      }), new URL('http://localhost/api/chat/sessions/' + created.id))
      const updated = await updatedResponse.json()

      sessions.appendChatExchange({ sessionId: created.id, userContent: 'hola', assistantContent: 'respuesta', model: 'test-model' })
      const messagesResponse = handlers.handleApiChatSessionMessages(new URL('http://localhost/api/chat/sessions/' + created.id + '/messages'))
      const messages = await messagesResponse.json()
      const invalidProject = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: 'missing', agent: 'api' })
      }))
      const sessionBound = sessions.createChatSession({ projectId: 'p1', agent: 'codex', mode: 'chat', title: 'Bound' })
      const sessionBoundResponse = await (await import('./src/dashboard/handlers/chat.ts')).handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', headers: { 'X-Orchestos-Project-Id': 'stale-project' }, body: JSON.stringify({ sessionId: sessionBound.id, message: 'hola' })
      }))
      const deleted = handlers.handleApiChatSessionDelete(new URL('http://localhost/api/chat/sessions/' + created.id))
      const remainingMessages = db.query('SELECT COUNT(*) AS count FROM chat_messages WHERE session_id = ?').get(created.id).count

      process.stdout.write(JSON.stringify({
        createStatus: createdResponse.status,
        created,
        projectDefaultStatus: projectDefaultResponse.status,
        projectDefault,
        generalDefaultStatus: generalDefaultResponse.status,
        generalDefault,
        routedListStatus: routedListResponse.status,
        routedList,
        immutableStatus: immutableResponse.status,
        updatedStatus: updatedResponse.status,
        updated,
        messagesStatus: messagesResponse.status,
        messages,
        invalidProjectStatus: invalidProject.status,
        sessionBoundStatus: sessionBoundResponse.status,
        deleteStatus: deleted.status,
        remainingMessages,
        chatAllowsExecution: sessions.sessionAllowsTaskExecution('chat'),
        codeAllowsExecution: sessions.sessionAllowsTaskExecution('code'),
      }))
      db.close()
    `)

    expect(result.createStatus).toBe(201)
    expect(result.created).toMatchObject({
      projectId: 'p1',
      agent: 'claude',
      mode: 'chat',
      title: 'Session one',
    })
    // R.1 — la creación nueva deriva la autoridad del proyecto asociado;
    // el cliente no manda mode y una sesión general jamás recibe ejecución.
    expect(result.projectDefaultStatus).toBe(201)
    expect(result.projectDefault).toMatchObject({ projectId: 'p1', mode: 'code' })
    expect(result.generalDefaultStatus).toBe(201)
    expect(result.generalDefault).toMatchObject({ projectId: null, mode: 'chat' })
    expect(result.routedListStatus).toBe(200)
    expect(result.routedList).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: expect.any(String), agent: 'claude' }),
        expect.objectContaining({ id: expect.any(String), agent: 'api', mode: 'code' }),
      ]),
    )
    expect(result.immutableStatus).toBe(400)
    expect(result.updatedStatus).toBe(200)
    expect(result.updated).toMatchObject({ agent: 'claude', mode: 'code', title: 'Renamed' })
    expect(result.messagesStatus).toBe(200)
    expect(result.messages).toEqual([
      expect.objectContaining({ role: 'user', content: 'hola' }),
      expect.objectContaining({
        role: 'assistant',
        content: 'respuesta',
        model: 'test-model',
      }),
    ])
    expect(result.invalidProjectStatus).toBe(404)
    // USO.10 — a stale explicit project cannot authorize a session turn.
    expect(result.sessionBoundStatus).toBe(404)
    expect(result.deleteStatus).toBe(200)
    expect(result.remainingMessages).toBe(0)
    expect(result.chatAllowsExecution).toBe(false)
    expect(result.codeAllowsExecution).toBe(true)
  })

  it('creates project sessions without a declared read boundary and returns a warning', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { mkdirSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const projectPath = join(process.env.ORCHESTOS_HOME, 'p1')
      mkdirSync(projectPath, { recursive: true })
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['p1', projectPath, '{}', '', new Date().toISOString()])

      const projectResponse = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: 'p1', agent: 'codex' }),
      }))
      const projectBody = await projectResponse.json()
      const projectRows = db.query('SELECT * FROM chat_sessions WHERE project_id = ?').all('p1')

      const generalResponse = await handlers.handleApiChatSessionsCreate(new Request('http://localhost/api/chat/sessions', {
        method: 'POST', body: JSON.stringify({ projectId: null, agent: 'codex' }),
      }))
      const generalBody = await generalResponse.json()
      const generalRows = db.query('SELECT * FROM chat_sessions WHERE project_id IS NULL').all()

      process.stdout.write(JSON.stringify({
        projectStatus: projectResponse.status,
        projectBody,
        projectRows,
        generalStatus: generalResponse.status,
        generalBody,
        generalRows,
      }))
      db.close()
    `)

    expect(result.projectStatus).toBe(201)
    expect(result.projectBody).toMatchObject({
      projectId: 'p1',
      agent: 'codex',
    })
    expect(result.projectBody).not.toHaveProperty('readBoundaryWarning')
    expect(result.projectRows).toHaveLength(1)
    expect(result.generalStatus).toBe(201)
    expect(result.generalBody).toMatchObject({ projectId: null, agent: 'codex' })
    expect(
      (result.generalBody as { readBoundaryWarning?: string }).readBoundaryWarning,
    ).toBeUndefined()
    expect(result.generalRows).toHaveLength(1)
  })

  // I.4 (Mes 30, 2026-09-05) — el aside de conversaciones necesita que el
  // listado no mezcle proyectos, y que cada fila tenga un título usable (no
  // "New conversation" para las N sesiones de siempre).
  it('listChatSessions() filtra por proyecto, y appendChatExchange() pone el título del primer mensaje', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      runMigrations()
      // FK real (project_id REFERENCES projects(id), foreign_keys=ON en sqlite.ts) —
      // sin estas filas, createChatSession con projectId 'p1'/'p2' explota.
      for (const id of ['p1', 'p2']) {
        db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', [id, '/tmp/' + id, '{}', '', new Date().toISOString()])
      }

      const a1 = sessions.createChatSession({ projectId: 'p1', agent: 'claude', mode: 'chat' })
      const a2 = sessions.createChatSession({ projectId: 'p1', agent: 'claude', mode: 'chat' })
      const b1 = sessions.createChatSession({ projectId: 'p2', agent: 'claude', mode: 'chat' })
      const general = sessions.createChatSession({ projectId: null, agent: 'api', mode: 'chat' })

      const p1List = sessions.listChatSessions('p1').map((s) => s.id).sort()
      const p2List = sessions.listChatSessions('p2').map((s) => s.id)
      const generalList = sessions.listChatSessions(null).map((s) => s.id)
      const allList = sessions.listChatSessions().length

      sessions.appendChatExchange({ sessionId: a1.id, userContent: '  hola   como estas  ', assistantContent: 'bien' })
      const titleAfterFirst = sessions.getChatSession(a1.id).title
      sessions.appendChatExchange({ sessionId: a1.id, userContent: 'segundo mensaje', assistantContent: 'ok' })
      const titleAfterSecond = sessions.getChatSession(a1.id).title
      const longMsg = 'x'.repeat(200)
      sessions.appendChatExchange({ sessionId: a2.id, userContent: longMsg, assistantContent: 'ok' })
      const longTitle = sessions.getChatSession(a2.id).title

      process.stdout.write(JSON.stringify({
        p1List, p2List, generalList, allList,
        a1Id: a1.id, a2Id: a2.id, b1Id: b1.id, generalId: general.id,
        titleAfterFirst, titleAfterSecond, longTitle,
      }))
      db.close()
    `)

    expect(result.p1List).toEqual([result.a1Id, result.a2Id].sort())
    expect(result.p2List).toEqual([result.b1Id])
    expect(result.generalList).toEqual([result.generalId])
    expect(result.allList).toBe(4)
    // espacios colapsados, sin saltos, sin comillas de más
    expect(result.titleAfterFirst).toBe('hola como estas')
    // el segundo intercambio NO pisa el título ya puesto por el primero
    expect(result.titleAfterSecond).toBe('hola como estas')
    expect(result.longTitle).toBe(`${'x'.repeat(59)}…`)
    expect((result.longTitle as string).length).toBe(60)
  })

  it('POST /api/chat uses persisted history and never writes from Chat mode', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync, existsSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const cacheDir = join(home, '.orchestos', 'cache')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, 'models.json'), JSON.stringify({
        schemaVersion: 2,
        fetchedAt: Date.now(),
        models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } }
      }))
      const projectDir = join(home, 'empty-project')
      mkdirSync(projectDir, { recursive: true })
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')

      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession, listChatMessages } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      const session = createChatSession({ projectId: null, agent: 'api', mode: 'chat', title: 'Read only' })
      process.chdir(projectDir)
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')

      const requests = []
      let call = 0
      globalThis.fetch = async (_url, init) => {
        requests.push(JSON.parse(String(init.body)))
        call += 1
        const content = 'No inicié cambios porque esta sesión está en modo Chat.'
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'deepseek/deepseek-v4-flash' }), { status: 200 })
      }

      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({ sessionId: session.id, history: [{ role: 'user', content: 'INJECTED-HISTORY' }], message: 'modifica un archivo' })
      }))
      const payload = await response.json()
      const messages = listChatMessages(session.id)
      const finalRequest = requests[0]
      const codexSession = createChatSession({ projectId: null, agent: 'codex', mode: 'chat', title: 'Codex transport' })
      const codexResponse = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ sessionId: codexSession.id, agent: 'codex', model: 'gpt-6-luna', message: 'hola', effort: 'high' })
      }))
      process.stdout.write(JSON.stringify({
        status: response.status,
        payload,
        messages,
        tasksFileCreated: existsSync(taskFilePath(projectDir)),
        injectedHistoryForwarded: JSON.stringify(finalRequest).includes('INJECTED-HISTORY'),
        fetchCalls: call,
        codexStatus: codexResponse.status,
      }))
      db.close()
    `)

    expect(result.status).toBe(200)
    expect(result.payload).toMatchObject({
      autoTask: null,
      taskSuggestion: { isTask: false, reason: '' },
    })
    expect(result.messages).toEqual([
      expect.objectContaining({ role: 'user', content: 'modifica un archivo' }),
      expect.objectContaining({
        role: 'assistant',
        content: 'No inicié cambios porque esta sesión está en modo Chat.',
      }),
    ])
    expect(result.tasksFileCreated).toBe(false)
    expect(result.injectedHistoryForwarded).toBe(false)
    // H.9.2 — la advertencia no evita que el flujo llegue al CLI.
    expect(result.fetchCalls).toBe(1)
    // The isolated suite hides the Codex binary, so transport execution returns 502;
    // the important contract here is that effort=high passes request validation.
    expect(result.codexStatus).not.toBe(400)
  })

  it('persists the visible app-server fallback step and returns Codex CLI output', async () => {
    const result = await runIsolated(
      `
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      const { writeFileSync } = await import('node:fs')
      writeFileSync(process.env.ORCHESTOS_HOME + '/.orchestos/config.yaml', 'roles:\\n  orchestrator: { agent: codex, model: gpt-6-luna }\\n')
      const session = createChatSession({ projectId: null, agent: 'codex', mode: 'chat' })
      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ sessionId: session.id, model: 'gpt-6-luna', message: 'hello' })
      }))
      const payload = await response.json()
      const steps = db.query('SELECT type, detail FROM chat_turn_steps ORDER BY seq').all()
      const run = db.query('SELECT provider FROM runs WHERE task_class = "chat" ORDER BY created_at DESC LIMIT 1').get()
      process.stdout.write(JSON.stringify({ status: response.status, payload, steps, run }))
      db.close()
      `,
      { FAKE_CODEX: 'initialize-fail' },
    )
    expect(result.status).toBe(200)
    expect((result.payload as any).text).toContain('Codex reply')
    expect(result.steps).toContainEqual(
      expect.objectContaining({
        type: 'reasoning',
        detail: expect.stringContaining('Codex app-server unavailable — using codex exec'),
      }),
    )
    expect(result.run).toEqual(expect.objectContaining({ provider: 'codex' }))
  })

  it('rejects OpenCode chat sessions before calling a provider', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const cacheDir = join(home, '.orchestos', 'cache')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, 'models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: {} }))
      const projectDir = join(home, 'opencode-error-project')
      mkdirSync(projectDir, { recursive: true })
      writeFileSync(join(projectDir, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: codex, model: gpt-6-luna }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations(); process.chdir(projectDir)
      writeFileSync(join(projectDir, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: codex, model: gpt-6-luna }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const fetchUrls = []
      globalThis.fetch = async (url) => {
        fetchUrls.push(String(url))
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"isTask":false,"reason":"chat"}' } }] }), { status: 200 })
      }
      const session = createChatSession({ agent: 'opencode', mode: 'chat' })
      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'opencode failure probe' })
      }))
      const payload = await response.json()
      const rows = db.query('SELECT provider FROM runs WHERE task_class = "chat" ORDER BY created_at DESC LIMIT 1').all()
      process.stdout.write(JSON.stringify({ status: response.status, payload, fetchUrls, rows }))
      db.close()
    `)
    expect(result.status).toBe(400)
    expect((result.payload as { error: string }).error).toBe(
      'OpenCode se usa como terminal en el tab Dev; el chat no lo ejecuta.',
    )
    expect(result.fetchUrls).toHaveLength(0)
    expect(result.rows).toEqual([])
  })

  it('rejects an OpenCode orchestrator before calling a provider when the request omits agent', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const cacheDir = join(home, '.orchestos', 'cache')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, 'models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: {} }))
      const projectDir = join(home, 'opencode-orchestrator-project')
      mkdirSync(projectDir, { recursive: true })
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: opencode, model: opencode/test }\\n')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations(); process.chdir(projectDir)
      const fetchUrls = []
      globalThis.fetch = async (url) => { fetchUrls.push(String(url)); return new Response('{}', { status: 200 }) }
      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ message: 'hello' })
      }))
      const payload = await response.json()
      process.stdout.write(JSON.stringify({ status: response.status, payload, fetchUrls }))
      db.close()
    `)
    expect(result.status).toBe(400)
    expect((result.payload as { error: string }).error).toBe(
      'OpenCode se usa como terminal en el tab Dev; el chat no lo ejecuta.',
    )
    expect(result.fetchUrls).toHaveLength(0)
  })

  it('never auto-creates a real task for a general project-less session in Code mode', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync, readFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const cacheDir = join(home, '.orchestos', 'cache')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, 'models.json'), JSON.stringify({
        schemaVersion: 2,
        fetchedAt: Date.now(),
        models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } }
      }))
      const serverRoot = join(home, 'real-server-project')
      mkdirSync(serverRoot, { recursive: true })
      writeFileSync(join(serverRoot, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const { orchestosDir } = await import('./src/config/orchestos-home.ts')
      mkdirSync(orchestosDir(), { recursive: true })
      writeFileSync(join(orchestosDir(), 'config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const tasksPath = taskFilePath(serverRoot)
      const originalTasks = 'version: 1\\ntasks:\\n  - id: existing-real-task\\n    description: Must remain unchanged\\n    output: []\\n    executor: openrouter\\n    status: pending\\n    retry_count: 0\\n'
      writeFileSync(tasksPath, originalTasks)

      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      const session = createChatSession({ projectId: null, agent: 'api', mode: 'code', title: 'General code session' })
      process.chdir(serverRoot)
      writeFileSync(join(serverRoot, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')

      let openRouterCalls = 0
      globalThis.fetch = async (url, init) => {
        if (String(url).includes('localhost:11434')) {
          return new Response(JSON.stringify({ models: [] }), { status: 200 })
        }
        openRouterCalls += 1
        const requestBody = JSON.parse(String(init.body))
        const system = String(requestBody.messages?.[0]?.content ?? '')
        const content = system.includes('Clasifica la propuesta de tareas para OrchestOS')
          ? JSON.stringify({ id: 'python-hello-world-script', description: 'Create hello.py', output: ['hello.py'], executor: 'openrouter', skill_candidates: [] })
          : 'No se creó una tarea real porque esta sesión general no tiene un proyecto asociado.'
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'deepseek/deepseek-v4-flash' }), { status: 200 })
      }

      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: session.id,
          message: 'build me a python script that prints hello world, save it as hello.py',
        }),
      }))
      const payload = await response.json()
      const finalTasks = readFileSync(tasksPath, 'utf8')
      process.stdout.write(JSON.stringify({
        status: response.status,
        payload,
        tasksUnchanged: finalTasks === originalTasks,
        leakedTask: finalTasks.includes('python-hello-world-script'),
        openRouterCalls,
      }))
      db.close()
    `)

    expect(result.status).toBe(200)
    expect(result.payload).toMatchObject({
      autoTask: null,
      taskSuggestion: { isTask: false, reason: '' },
    })
    expect(String((result.payload as { text?: unknown }).text)).toContain(
      'no tiene un proyecto asociado',
    )
    expect(result.tasksUnchanged).toBe(true)
    expect(result.leakedTask).toBe(false)
    expect(result.openRouterCalls).toBe(1)
  })

  // R.4-bis — taskHeld/existingFiles deben sobrevivir un restore (recarga),
  // que es exactamente lo que se perdía: el mensaje solo guardaba task_id
  // plano, indistinguible de una tarea normal ya en ejecución.
  it('appendChatExchange persists taskHeld/existingFiles and the messages endpoint returns them', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ agent: 'api', mode: 'chat' })

      sessions.appendChatExchange({
        sessionId: session.id,
        userContent: 'toca archivos existentes',
        assistantContent: 'tarea creada, retenida',
        taskId: 'held-task-1',
        taskHeld: true,
        existingFiles: ['src/a.ts', 'src/b.ts'],
      })
      sessions.appendChatExchange({
        sessionId: session.id,
        userContent: 'segundo turno, tarea normal',
        assistantContent: 'corriendo',
        taskId: 'normal-task-1',
      })

      const messagesResponse = handlers.handleApiChatSessionMessages(
        new URL('http://localhost/api/chat/sessions/' + session.id + '/messages'),
      )
      const messages = await messagesResponse.json()
      process.stdout.write(JSON.stringify({ messages }))
      db.close()
    `)

    const messages = result.messages as Array<Record<string, unknown>>
    const held = messages.find((m) => m.taskId === 'held-task-1')
    const normal = messages.find((m) => m.taskId === 'normal-task-1')
    expect(held).toMatchObject({ taskHeld: true, existingFiles: ['src/a.ts', 'src/b.ts'] })
    expect(normal).toMatchObject({ taskHeld: false, existingFiles: [] })
  })

  it('reports the latest durable turn status for session recovery', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { beginTurn, commitTurnFailure, commitTurnSuccess, commitTurnCancelled } = await import('./src/db/chat-turns.ts')
      runMigrations()
      const noTurns = sessions.createChatSession({ agent: 'api' })
      const pending = sessions.createChatSession({ agent: 'api' })
      const expired = sessions.createChatSession({ agent: 'api' })
      const failed = sessions.createChatSession({ agent: 'api' })
      const completed = sessions.createChatSession({ agent: 'api' })
      const cancelled = sessions.createChatSession({ agent: 'api' })
      const start = (sessionId, requestKey, leaseMs) => beginTurn({
        sessionId, projectId: null, requestKey, inputFingerprint: requestKey + '-input', owner: 'worker-a', leaseMs,
      })
      const pendingTurn = start(pending.id, 'pending-key', 60_000)
      start(expired.id, 'expired-key', -1_000)
      const failedTurn = start(failed.id, 'failed-key', 60_000)
      commitTurnFailure({ turnId: failedTurn.turn.id, owner: 'worker-a', error: 'provider unavailable exactly' })
      const completedTurn = start(completed.id, 'completed-key', 60_000)
      commitTurnSuccess({
        turnId: completedTurn.turn.id,
        owner: 'worker-a',
        run: {
          project_id: null, prompt: 'hola', task_class: 'chat', model: 'test-model', provider: 'test',
          skill_id: null, task_id: null, allowed_outputs: null, files_attempted: null, files_authorized: null,
          files_blocked: null, snapshot_before: null, snapshot_after: null, qa_verdict: null, qa_reason: null,
          status: 'done', input_tokens: 0, output_tokens: 0, usd_cost: 0, elapsed_ms: 0, result: 'respuesta',
        },
        userContent: 'hola', assistantContent: 'respuesta', envelope: { text: 'respuesta' },
      })
      const cancelledTurn = start(cancelled.id, 'cancelled-key', 60_000)
      commitTurnCancelled({ turnId: cancelledTurn.turn.id, owner: 'worker-a', userContent: 'stop', text: 'partial', model: 'test' })
      const turnStatus = async (id) => {
        const response = handlers.handleApiChatSessionTurnStatus(new URL('http://localhost/api/chat/sessions/' + id + '/turn-status'))
        return { status: response.status, body: await response.json() }
      }
      const missing = await turnStatus('does-not-exist')
      const invalidResponse = handlers.handleApiChatSessionTurnStatus(new URL('http://localhost/api/chat/sessions//turn-status'))
      const invalid = { status: invalidResponse.status, body: await invalidResponse.json() }
      process.stdout.write(JSON.stringify({
        missing, invalid, noTurns: await turnStatus(noTurns.id), pending: await turnStatus(pending.id),
        pendingTurnId: pendingTurn.turn.id, expired: await turnStatus(expired.id),
        failed: await turnStatus(failed.id), completed: await turnStatus(completed.id), cancelled: await turnStatus(cancelled.id),
      }))
      db.close()
    `)

    expect(result.missing).toMatchObject({ status: 404, body: { error: 'Chat session not found' } })
    expect(result.invalid).toMatchObject({ status: 400, body: { error: 'Invalid session id' } })
    expect(result.noTurns).toEqual({ status: 200, body: { kind: 'none' } })
    expect(result.pending).toEqual({
      status: 200,
      body: { kind: 'pending', turnId: result.pendingTurnId, requestKey: 'pending-key' },
    })
    expect(result.expired).toEqual({
      status: 200,
      body: { kind: 'interrupted', userContent: null, hasAttachments: false },
    })
    expect(result.failed).toEqual({
      status: 200,
      body: { kind: 'failed', error: 'provider unavailable exactly' },
    })
    expect(result.completed).toEqual({ status: 200, body: { kind: 'none' } })
    expect(result.cancelled).toEqual({ status: 200, body: { kind: 'none' } })
  })

  it('auto-created chat tasks defer model choice to the Executor role when no rule matches', async () => {
    const result = await runIsolated(
      `
      const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const root = join(home, 'chat-role-task-project')
      mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
      mkdirSync(root, { recursive: true })
      const gitInit = Bun.spawnSync(['git', 'init', root], { stderr: 'pipe' })
      if (gitInit.exitCode !== 0) throw new Error(gitInit.stderr.toString())
      writeFileSync(join(root, 'README.md'), '# Existing file\\n')
      writeFileSync(taskFilePath(root), 'version: 1\\nproject: chat-role-task-project\\ntasks: []\\n')
      writeFileSync(join(root, 'orchestos.config.yaml'), 'permissionMode: manual\\nroles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  executor: { agent: codex, model: gpt-6-luna }\\n  reviewer: { agent: api, model: deepseek/reviewer, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/auxiliary, provider: openrouter }\\n')
      writeFileSync(join(home, '.orchestos', 'cache', 'models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } } }))
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['chat-role-task-project', root, '{}', '', new Date().toISOString()])
      const session = createChatSession({ projectId: 'chat-role-task-project', agent: 'claude', mode: 'code' })
      const requests = []
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init.body))
        requests.push(body)
        const system = String(body.messages?.[0]?.content ?? '')
        const content = system.includes('Clasifica la propuesta de tareas para OrchestOS')
            ? JSON.stringify({ id: 'readme-role-task', description: 'Edit README', output: ['README.md'], executor: 'openrouter', skill_candidates: [] })
            : 'unexpected chat call'
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: body.model }), { status: 200 })
      }
      const response = await handleApiChat(new Request('http://localhost/api/chat?project=chat-role-task-project', { method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'Build README.md', model: 'claude-sonnet-5' }) }))
      const payload = await response.json()
      const tasksYaml = existsSync(taskFilePath(root)) ? readFileSync(taskFilePath(root), 'utf8') : null
      process.stdout.write(JSON.stringify({ status: response.status, payload, tasksYaml, models: requests.map((request) => request.model) }))
      db.close()
    `,
      {
        FAKE_CLAUDE: JSON.stringify({
          title: 'Edit README',
          description: 'Edit README',
          outputs: ['README.md'],
        }),
      },
    )
    expect(result.status, JSON.stringify(result.payload)).toBe(200)
    expect(result.payload).toMatchObject({ autoTask: { held: true, existingFiles: ['README.md'] } })
    expect(result.tasksYaml).not.toContain('executor_model:')
    expect(result.tasksYaml).not.toContain('engine:')
    // Solo la clasificación pasa por la API. El CLI contesta el chat y propone los outputs.
    expect(result.models).toEqual(['deepseek/deepseek-v4-flash'])
    expect(String((result.payload as { text: string }).text)).toContain('⏸ Created task')
  })

  it('Manual permissions hold a chat task even when its output file does not exist yet (UI.8.6)', async () => {
    const result = await runIsolated(
      `
      const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const root = join(home, 'chat-manual-task-project')
      mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
      mkdirSync(root, { recursive: true })
      const gitInit = Bun.spawnSync(['git', 'init', root], { stderr: 'pipe' })
      if (gitInit.exitCode !== 0) throw new Error(gitInit.stderr.toString())
            writeFileSync(taskFilePath(root), 'version: 1\\nproject: chat-manual-task-project\\ntasks: []\\n')
      writeFileSync(join(root, 'orchestos.config.yaml'), 'permissionMode: manual\\nroles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  executor: { agent: codex, model: gpt-6-luna }\\n  reviewer: { agent: api, model: deepseek/reviewer, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/auxiliary, provider: openrouter }\\n')
      writeFileSync(join(home, '.orchestos', 'cache', 'models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } } }))
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['chat-manual-task-project', root, '{}', '', new Date().toISOString()])
      const session = createChatSession({ projectId: 'chat-manual-task-project', agent: 'claude', mode: 'code' })
      const requests = []
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init.body))
        requests.push(body)
        const system = String(body.messages?.[0]?.content ?? '')
        const content = system.includes('Clasifica la propuesta de tareas para OrchestOS')
            ? JSON.stringify({ id: 'new-file-manual-task', description: 'Edit README', output: ['IGNORED.md'], executor: 'openrouter', skill_candidates: [] })
            : 'unexpected chat call'
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: body.model }), { status: 200 })
      }
      const response = await handleApiChat(new Request('http://localhost/api/chat?project=chat-manual-task-project', { method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'Build README.md', model: 'claude-sonnet-5' }) }))
      const payload = await response.json()
      const tasksYaml = existsSync(taskFilePath(root)) ? readFileSync(taskFilePath(root), 'utf8') : null
      process.stdout.write(JSON.stringify({ status: response.status, payload, tasksYaml, models: requests.map((request) => request.model) }))
      db.close()
    `,
      {
        FAKE_CLAUDE: JSON.stringify({
          title: 'New file',
          description: 'Create NEW.md',
          outputs: ['NEW.md'],
        }),
      },
    )
    expect(result.status, JSON.stringify(result.payload)).toBe(200)
    expect(result.payload).toMatchObject({ autoTask: { held: true, existingFiles: [] } })
    expect(String((result.payload as { text: string }).text)).toContain('Manual permissions')
  })

  it('accepts three sequential Codex chat posts while Auxiliary routing is assigned between turns', async () => {
    const result = await runIsolated(
      `
      const { mkdirSync, writeFileSync, readFileSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const root = join(home, 'sequential-codex-chat')
      mkdirSync(root, { recursive: true })
      writeFileSync(join(root, 'README.md'), '# Existing file\\n')
      writeFileSync(taskFilePath(root), 'version: 1\\nproject: sequential-codex-chat\\ntasks: []\\n')
      writeFileSync(join(root, 'orchestos.config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/orchestrator, provider: openrouter }\\n  executor: { agent: codex, model: gpt-6-luna }\\n')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { createChatSession } = await import('./src/db/chat-sessions.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations()
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['sequential-codex-chat', root, '{}', '', new Date().toISOString()])
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init.body))
        const system = String(body.messages?.[0]?.content ?? '')
        const content = system.includes('Clasifica la propuesta de tareas para OrchestOS')
            ? JSON.stringify({ id: 'held-readme-task', description: 'Edit README', output: ['README.md'], executor: 'codex', skill_candidates: [] })
            : 'unexpected chat call'
        return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: body.model }), { status: 200 })
      }
      const session = createChatSession({ projectId: 'sequential-codex-chat', agent: 'codex', mode: 'code' })
      const post = (message) => route(new Request('http://localhost:50852/api/chat', { method: 'POST', headers: { origin: 'http://localhost:50852', 'x-orchestos-project-id': 'sequential-codex-chat' }, body: JSON.stringify({ sessionId: session.id, agent: 'codex', model: 'gpt-6-luna', message }) }), 50852)
      const first = await post('Build README.md')
      const second = await post('Build README.md')
      const secondMessages = await route(new Request('http://localhost:50852/api/chat/sessions/' + session.id + '/messages', { headers: { 'x-orchestos-project-id': 'sequential-codex-chat' } }), 50852)
      const config = await route(new Request('http://localhost:50852/api/config', { method: 'PUT', headers: { origin: 'http://localhost:50852', 'x-orchestos-project-id': 'sequential-codex-chat', 'content-type': 'application/json' }, body: JSON.stringify({ roleAssignments: { auxiliary: { agent: 'api', model: 'deepseek/auxiliary', provider: 'openrouter' } } }) }), 50852)
      const third = await post('Build README.md')
      const tasksYaml = readFileSync(taskFilePath(root), 'utf8')
      process.stdout.write(JSON.stringify({ statuses: [first.status, second.status, config.status, third.status], firstBody: await first.json(), secondBody: await second.json(), secondMessages: await secondMessages.json(), thirdBody: await third.json(), tasksYaml }))
      db.close()
      `,
      { FAKE_CODEX: '1' },
    )
    expect(result.statuses, JSON.stringify(result)).toEqual([200, 200, 200, 200])
    expect(result.secondMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'assistant',
          content: expect.stringContaining('Codex reply'),
        }),
      ]),
    )
    // Sin app-server no hay herramienta MCP (exec de respaldo): ninguna respuesta crea tareas.
    expect(result.thirdBody).toMatchObject({ autoTask: null, taskSuggestion: { isTask: false } })
    expect(result.tasksYaml).not.toContain('README.md')
  })

  it('returns a clear 400 without calling a provider when Orchestrator is unassigned', async () => {
    const result = await runIsolated(`
      const { mkdirSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const root = join(process.env.ORCHESTOS_HOME, 'unassigned-orchestrator')
      mkdirSync(root, { recursive: true })
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      process.chdir(root)
      let calls = 0
      globalThis.fetch = async () => {
        calls += 1
        return new Response('{}', { status: 200 })
      }
      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ message: 'hello' }),
      }))
      process.stdout.write(JSON.stringify({ status: response.status, body: await response.json(), calls }))
      db.close()
    `)
    expect(result.status).toBe(400)
    expect(result.body).toMatchObject({
      error: 'Orchestrator role is unassigned — assign it in Settings → Model routing',
    })
    expect(result.calls).toBe(0)
  })

  it('keeps the legacy chat request without sessionId out of chat_turns', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync } = await import('fs')
      const { join } = await import('path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const home = process.env.ORCHESTOS_HOME
      const cacheDir = join(home, '.orchestos', 'cache')
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(join(cacheDir, 'models.json'), JSON.stringify({
        schemaVersion: 2,
        fetchedAt: Date.now(),
        models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } },
      }))
      const projectDir = join(home, 'legacy-chat-project')
      mkdirSync(projectDir, { recursive: true })
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
      runMigrations()
      process.chdir(projectDir)
      writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\\n')
      let calls = 0
      globalThis.fetch = async (_url, init) => {
        calls += 1
        const request = JSON.parse(String(init.body))
        const content = String(request.messages?.[0]?.content).includes('Clasifica la propuesta de tareas para OrchestOS')
          ? JSON.stringify({ isTask: false, reason: 'conversational request' })
          : 'respuesta legacy'
        return new Response(JSON.stringify({
          choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 }, model: 'deepseek/deepseek-v4-flash',
        }), { status: 200 })
      }
      const response = await handleApiChat(new Request('http://localhost/api/chat', {
        method: 'POST', body: JSON.stringify({ message: 'hola sin sesión', history: [] }),
      }))
      const payload = await response.json()
      const turns = db.query('SELECT COUNT(*) AS count FROM chat_turns').get().count
      process.stdout.write(JSON.stringify({ status: response.status, payload, turns, calls }))
      db.close()
    `)

    expect(result.status).toBe(200)
    expect(result.payload).toMatchObject({ text: 'respuesta legacy' })
    expect(result.turns).toBe(0)
    expect(result.calls).toBe(1)
  })

  // R.5 (decisión 10) — un turno pending con lease vigente es trabajo en
  // vuelo; borrar la sesión bajo eso descartaría evidencia sin que nadie
  // la viera (el CASCADE se lleva chat_turns/chat_messages).
  it('DELETE rejects a session with an in-flight turn, allows it once terminal', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const handlers = await import('./src/dashboard/handlers/chat-sessions.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      runMigrations()
      const session = sessions.createChatSession({ agent: 'api' })
      const started = turns.beginTurn({
        sessionId: session.id, projectId: null, requestKey: 'request-1',
        inputFingerprint: 'fingerprint-1', owner: 'worker-a',
      })
      const blockedResponse = handlers.handleApiChatSessionDelete(
        new URL('http://localhost/api/chat/sessions/' + session.id),
      )
      const blocked = await blockedResponse.json()
      turns.commitTurnFailure({ turnId: started.turn.id, owner: 'worker-a', error: 'done for this test' })
      const allowedResponse = handlers.handleApiChatSessionDelete(
        new URL('http://localhost/api/chat/sessions/' + session.id),
      )
      const remaining = db.query('SELECT COUNT(*) AS count FROM chat_sessions WHERE id = ?').get(session.id).count
      process.stdout.write(JSON.stringify({ blockedStatus: blockedResponse.status, blocked, allowedStatus: allowedResponse.status, remaining }))
      db.close()
    `)

    expect(result.blockedStatus).toBe(409)
    expect(result.blocked).toMatchObject({ error: expect.stringContaining('progress') })
    expect(result.allowedStatus).toBe(200)
    expect(result.remaining).toBe(0)
  })

  it('archives/restores sessions and soft-removes project registration without touching disk', async () => {
    const result = await runIsolated(`
      const { mkdirSync, writeFileSync, existsSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tasksPath: taskFilePath } = await import('./src/tasks/loader.ts')
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations()
      const root = join(process.env.ORCHESTOS_HOME, 'kept-project')
      mkdirSync(root, { recursive: true })
      const marker = join(root, 'keep.txt')
      writeFileSync(marker, 'must survive')
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['kept', root, '{}', '', new Date().toISOString()])
      const session = sessions.createChatSession({ projectId: 'kept', agent: 'api', title: 'Archived agent' })
      sessions.appendChatExchange({ sessionId: session.id, userContent: 'last request', assistantContent: 'last answer', model: 'test-model' })
      const archive = await route(new Request('http://localhost:4330/api/chat/sessions/' + session.id + '/archive', { method: 'POST', headers: { 'x-orchestos-project-id': 'kept' } }), 4330)
      const normal = await route(new Request('http://localhost:4330/api/chat/sessions?project=kept', { headers: { 'X-Orchestos-Project-Id': 'kept' } }), 4330)
      const archived = await route(new Request('http://localhost:4330/api/chat/sessions?archived=1&project=kept', { headers: { 'X-Orchestos-Project-Id': 'kept' } }), 4330)
      const restore = await route(new Request('http://localhost:4330/api/chat/sessions/' + session.id + '/restore', { method: 'POST', headers: { 'x-orchestos-project-id': 'kept' } }), 4330)
      const deleteProject = await route(new Request('http://localhost:4330/api/projects/kept', { method: 'DELETE', headers: { Origin: 'http://localhost:4330' } }), 4330)
      const projects = await route(new Request('http://localhost:4330/api/projects'), 4330)
      process.stdout.write(JSON.stringify({ archive: archive.status, normal: await normal.json(), archived: await archived.json(), restore: restore.status, deleteProject: deleteProject.status, projects: await projects.json(), sessionCount: db.query('SELECT COUNT(*) AS count FROM chat_sessions WHERE project_id = ?').get('kept').count, marker: existsSync(marker) }))
      db.close()
    `)
    expect(result.archive).toBe(200)
    expect(result.normal).toEqual([])
    expect(result.archived).toEqual([
      expect.objectContaining({ id: expect.any(String), archivedAt: expect.any(String) }),
    ])
    expect(result.restore).toBe(200)
    expect(result.deleteProject).toBe(200)
    expect(result.projects).toEqual([])
    expect(result.sessionCount).toBe(1)
    expect(result.marker).toBe(true)
  })

  it('USO.81: el historial global no trae sesiones de un proyecto quitado', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const { route } = await import('./src/dashboard/server.ts')
      runMigrations()
      const now = new Date().toISOString()
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['gone', '/nonexistent/gone', '{}', '', now])
      db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['live', process.env.ORCHESTOS_HOME, '{}', '', now])
      const ids = {}
      for (const projectId of ['gone', 'live', null]) {
        const s = sessions.createChatSession({ projectId, agent: 'api', title: 't' })
        sessions.archiveChatSession(s.id)
        ids[projectId ?? 'general'] = s.id
      }
      await route(new Request('http://localhost:4330/api/projects/gone', { method: 'DELETE', headers: { Origin: 'http://localhost:4330' } }), 4330)
      const archived = await route(new Request('http://localhost:4330/api/chat/sessions?archived=1'), 4330)
      process.stdout.write(JSON.stringify({ ids, listed: (await archived.json()).map((row) => row.id) }))
      db.close()
    `)
    const ids = result.ids as Record<'gone' | 'live' | 'general', string>
    expect(result.listed).not.toContain(ids.gone)
    expect(result.listed).toEqual(expect.arrayContaining([ids.live, ids.general]))
  })

  it('timeline devuelve turnos, pasos y !cmd intercalados por created_at', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const { db } = await import('./src/db/sqlite.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const steps = await import('./src/db/chat-turn-steps.ts')
      const commands = await import('./src/db/console-commands.ts')
      const { handleApiChatSessionTimeline } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ agent: 'api', mode: 'code' })
      const claimed = turns.beginTurn({ sessionId: session.id, projectId: null, requestKey: 'timeline', inputFingerprint: 'timeline', owner: 'test' })
      const step = steps.insertChatTurnStep({ sessionId: session.id, turnId: claimed.turn.id, seq: 0, type: 'tool_use', tool: 'Bash', target: 'pwd', exitCode: 0, ok: true })
      const command = commands.insertConsoleCommand({ sessionId: session.id, cmd: 'ls', exitCode: 0, stdout: 'ok', stderr: '', timedOut: false, elapsedMs: 3 })
      db.run('UPDATE chat_turns SET created_at = ? WHERE id = ?', ['2026-01-01T00:00:00.000Z', claimed.turn.id])
      db.run('UPDATE chat_turn_steps SET created_at = ? WHERE id = ?', ['2026-01-01T00:00:01.000Z', step.id])
      db.run('UPDATE console_commands SET created_at = ? WHERE id = ?', ['2026-01-01T00:00:02.000Z', command.id])
      const response = handleApiChatSessionTimeline(new URL('http://localhost/api/chat/sessions/' + session.id + '/timeline'))
      const body = await response.json()
      turns.commitTurnFailure({ turnId: claimed.turn.id, owner: 'test', error: 'timeline failure' })
      const failed = await handleApiChatSessionTimeline(new URL('http://localhost/api/chat/sessions/' + session.id + '/timeline')).json()
      process.stdout.write(JSON.stringify({ pendingSettled: body.turns[0].settled, failedSettled: failed.turns[0].settled, status: response.status, kinds: body.events.map((event) => event.kind), step: body.turns[0].steps[0], command: body.commands[0], live: body.live }))
      db.close()
    `)
    expect(result.status).toBe(200)
    expect(result.pendingSettled).toBeNull()
    expect(result.failedSettled).toEqual({ outcome: 'failed', reason: 'timeline failure' })
    expect(result.kinds).toEqual(['turn', 'step', 'command'])
    expect(result.step).toMatchObject({ tool: 'Bash', exitCode: 0, ok: true })
    expect(result.command).toMatchObject({ cmd: 'ls', exitCode: 0 })
    expect(result.live).toBeNull()
  })

  it('timeline includes live text for the active session turn', async () => {
    const result = await runIsolated(`
      const { runMigrations } = await import('./src/db/migrate.ts')
      const sessions = await import('./src/db/chat-sessions.ts')
      const turns = await import('./src/db/chat-turns.ts')
      const live = await import('./src/dashboard/chat-live.ts')
      const { handleApiChatSessionTimeline } = await import('./src/dashboard/handlers/chat-sessions.ts')
      runMigrations()
      const session = sessions.createChatSession({ agent: 'api', mode: 'code' })
      const claimed = turns.beginTurn({ sessionId: session.id, projectId: null, requestKey: 'live', inputFingerprint: 'live', owner: 'test' })
      live.appendLiveText(session.id, claimed.turn.id, 'visible text')
      const response = await handleApiChatSessionTimeline(new URL('http://localhost/api/chat/sessions/' + session.id + '/timeline')).json()
      process.stdout.write(JSON.stringify(response.live))
    `)
    expect(result).toMatchObject({ turnId: expect.any(String), text: 'visible text' })
  })
})

describe('LRN.1b chat lesson proposals', () => {
  const proposal = {
    trigger: 'when corrected',
    action: 'apply the correction',
    why: 'avoid repeating mistakes',
  }
  const setup = String.raw`
    const { mkdirSync, writeFileSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const home = process.env.ORCHESTOS_HOME
    const root = join(home, 'lesson-project')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'orchestos.config.yaml'), 'roles:\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\n')
    writeFileSync(join(home, '.orchestos', 'config.yaml'), 'roles:\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\n')
    const { runMigrations } = await import('./src/db/migrate.ts')
    const { db } = await import('./src/db/sqlite.ts')
    const { createChatSession } = await import('./src/db/chat-sessions.ts')
    const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
    const { insertInstinct, listInstincts, getInstinct } = await import('./src/instincts/store.ts')
    const { MANUAL_DEFAULTS } = await import('./src/instincts/schema.ts')
    runMigrations()
    db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['lesson-project', root, '{}', '', new Date().toISOString()])
    const send = (session, requestKey) => handleApiChat(new Request('http://localhost/api/chat?project=' + (session.project_id ?? 'none'), { method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'That was a mistake; remember the fix', model: 'claude-sonnet-5', requestKey }) }))
  `
  it('stores three valid auto proposals with turn evidence, and counts injection once despite replay', async () => {
    const result = await runIsolated(
      setup +
        String.raw`
      const seed = insertInstinct({ projectId: 'lesson-project', trigger: 'existing trigger', action: 'existing lesson', ...MANUAL_DEFAULTS })
      const session = createChatSession({ projectId: 'lesson-project', agent: 'claude', mode: 'chat' })
      const first = await send(session, 'lesson-key')
      const payload = await first.json()
      const replay = await send(session, 'lesson-key')
      const rows = listInstincts({ projectId: 'lesson-project' })
      const turn = db.query('SELECT id FROM chat_turns WHERE session_id = ?').get(session.id)
      process.stdout.write(JSON.stringify({ status: first.status, payload, replay: replay.status, seed: getInstinct(seed.id), proposals: rows.filter(row => row.source === 'auto'), turnId: turn.id, args: readFileSync(join(home, 'fake-claude-args.txt'), 'utf8') }))
      db.close()
    `,
      {
        FAKE_LESSONS: JSON.stringify([
          {},
          ...Array.from({ length: 5 }, (_, i) => ({
            ...proposal,
            trigger: `correction ${i}`,
            action: `fix ${i}`,
          })),
        ]),
      },
    )
    expect(result.status, JSON.stringify(result.payload)).toBe(200)
    expect(result.replay).toBe(200)
    expect(result.proposals).toHaveLength(3)
    for (const row of result.proposals as Record<string, unknown>[])
      expect(row).toMatchObject({
        project_id: 'lesson-project',
        source: 'auto',
        verified: false,
        why: proposal.why,
        evidence: { turnId: result.turnId },
      })
    expect((result.proposals as Array<{ action: string }>).map((row) => row.action)).toEqual(
      expect.arrayContaining(['fix 0', 'fix 1', 'fix 2']),
    )
    expect(result.seed).toMatchObject({ injectedCount: 1, lastInjectedAt: expect.any(String) })
    expect(String(result.args)).not.toContain('open_in_dev')
    expect(String(result.args)).toContain('propose_lesson')
    expect(String(result.args)).toContain('- When existing trigger: existing lesson')
  }, 15000)
  it('records a reported escape once per turn with a notice', async () => {
    const result = await runIsolated(
      setup +
        String.raw`
      mkdirSync(join(root, '.orchestos'), { recursive: true })
      writeFileSync(join(root, '.orchestos', 'tasks.yaml'), 'version: 1\nproject: test\ntasks:\n  - { id: done-task, title: Done task, description: Done, executor: openrouter, input: [], output: [a.txt], depends_on: [], status: done, retry_count: 0 }\n')
      const session = createChatSession({ projectId: 'lesson-project', agent: 'claude', mode: 'chat' })
      const response = await send(session, 'escape-key')
      const payload = await response.json()
      const escapes = db.query('SELECT task_id, note FROM escapes').all()
      const notices = db.query("SELECT * FROM chat_turn_steps").all().map(row => JSON.stringify(row)).filter(row => row.includes('Escape recorded: Done task'))
      process.stdout.write(JSON.stringify({ status: response.status, payload, escapes, notices: notices.length, args: readFileSync(join(home, 'fake-claude-args.txt'), 'utf8') }))
      db.close()
    `,
      {
        FAKE_LESSON_TOOL: 'mcp__orchestos__report_escape',
        FAKE_LESSONS: JSON.stringify([
          { task_id: 'done-task', note: 'broken' },
          { task_id: 'done-task', note: 'still broken' },
          { task_id: 'missing', note: 'broken' },
        ]),
      },
    )
    expect(result.status, JSON.stringify(result.payload)).toBe(200)
    expect(result.escapes).toEqual([{ task_id: 'done-task', note: 'broken' }])
    expect(result.notices).toBe(1)
    expect(String(result.args)).toContain('report_escape')
  }, 15000)
  it('general chat does not offer or persist proposals', async () => {
    const result = await runIsolated(
      setup +
        String.raw`
      const session = createChatSession({ projectId: null, agent: 'claude' })
      const response = await send(session, 'general-key')
      process.stdout.write(JSON.stringify({ status: response.status, payload: await response.json(), proposals: listInstincts({ projectId: null }), args: readFileSync(join(home, 'fake-claude-args.txt'), 'utf8') }))
      db.close()
    `,
      { FAKE_LESSONS: JSON.stringify([proposal]) },
    )
    expect(result.status, JSON.stringify(result.payload)).toBe(200)
    expect(result.proposals).toEqual([])
    expect(String(result.args)).toContain('open_in_dev')
    expect(String(result.args)).not.toContain('propose_lesson')
  }, 15000)
  it('failed turns discard collected proposals', async () => {
    const result = await runIsolated(
      setup +
        String.raw`
      const session = createChatSession({ projectId: 'lesson-project', agent: 'claude' })
      const response = await send(session, 'failed-key')
      process.stdout.write(JSON.stringify({ status: response.status, payload: await response.json(), proposals: listInstincts({ projectId: 'lesson-project' }) }))
      db.close()
    `,
      { FAKE_LESSONS: JSON.stringify([proposal]), FAKE_LESSON_FAIL: '1' },
    )
    expect(Number(result.status)).toBeGreaterThanOrEqual(400)
    expect(result.proposals).toEqual([])
  }, 15000)
  it('duplicate proposal triggers do not fail the turn or create another row', async () => {
    const result = await runIsolated(
      setup +
        String.raw`
      insertInstinct({ projectId: 'lesson-project', trigger: 'when corrected', action: 'existing lesson', ...MANUAL_DEFAULTS })
      const session = createChatSession({ projectId: 'lesson-project', agent: 'claude' })
      const response = await send(session, 'duplicate-key')
      process.stdout.write(JSON.stringify({ status: response.status, proposals: listInstincts({ projectId: 'lesson-project' }).filter(row => row.source === 'auto') }))
      db.close()
    `,
      { FAKE_LESSONS: JSON.stringify([proposal]) },
    )
    expect(result.status, JSON.stringify(result)).toBe(200)
    expect(result.proposals).toEqual([])
  }, 15000)
})

it('LRN.1b records API lesson injection only after the context budget passes', async () => {
  const result = await runIsolated(String.raw`
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const home = process.env.ORCHESTOS_HOME
    const root = join(home, 'lesson-budget-project')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(home, '.orchestos', 'cache', 'models.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: Date.now(), models: { 'deepseek/deepseek-v4-flash': { contextLength: 64000, priceIn: 0, priceOut: 0, supportsReasoning: false, supportsTools: false, maxOutputTokens: 8192, supportsVision: false } } }))
    writeFileSync(join(root, 'orchestos.config.yaml'), 'roles:\n  orchestrator: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\n  auxiliary: { agent: api, model: deepseek/deepseek-v4-flash, provider: openrouter }\n')
    const { runMigrations } = await import('./src/db/migrate.ts')
    const { db } = await import('./src/db/sqlite.ts')
    const { createChatSession } = await import('./src/db/chat-sessions.ts')
    const { handleApiChat } = await import('./src/dashboard/handlers/chat.ts')
    const { insertInstinct, getInstinct } = await import('./src/instincts/store.ts')
    const { MANUAL_DEFAULTS } = await import('./src/instincts/schema.ts')
    runMigrations()
    db.run('INSERT INTO projects (id, path, stack_profile, agents_md, last_updated) VALUES (?, ?, ?, ?, ?)', ['lesson-budget-project', root, '{}', '', new Date().toISOString()])
    const lesson = insertInstinct({ projectId: 'lesson-budget-project', trigger: 'budget test', action: 'remember', ...MANUAL_DEFAULTS })
    const session = createChatSession({ projectId: 'lesson-budget-project', agent: 'api', mode: 'chat' })
    let providerCalls = 0
    globalThis.fetch = async () => {
      providerCalls++
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'deepseek/deepseek-v4-flash' }), { status: 200 })
    }
    const send = (message, requestKey) => handleApiChat(new Request('http://localhost/api/chat?project=lesson-budget-project', { method: 'POST', body: JSON.stringify({ sessionId: session.id, message, requestKey }) }))
    const rejected = await send('x'.repeat(300000), 'lesson-over-budget')
    const afterRejected = getInstinct(lesson.id).injectedCount
    const accepted = await send('hello', 'lesson-within-budget')
    process.stdout.write(JSON.stringify({ rejected: rejected.status, afterRejected, accepted: accepted.status, afterAccepted: getInstinct(lesson.id).injectedCount, providerCalls }))
    db.close()
  `)
  expect(result).toEqual({
    rejected: 422,
    afterRejected: 0,
    accepted: 200,
    afterAccepted: 1,
    providerCalls: 1,
  })
}, 15000)
