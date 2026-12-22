import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function isolated(body: string): Promise<any> {
  const home = mkdtempSync(join(tmpdir(), 'chat-approvals-'))
  try {
    const child = Bun.spawn([process.execPath, '-e', body], {
      env: { ...process.env, ORCHESTOS_HOME: home },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [code, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, err).toBe(0)
    return JSON.parse(out.trim().split('\n').at(-1)!)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test('a Dev Auto-edit turn waits for the user before publishing, and Stop closes the request', async () => {
  const result = await isolated(String.raw`
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { runMigrations } = await import('./src/db/migrate.ts')
    runMigrations()
    const { db } = await import('./src/db/sqlite.ts')
    const { createChatSession } = await import('./src/db/chat-sessions.ts')
    const { cliChatAdapterFor } = await import('./src/run/executors/chat-adapters.ts')
    const { readCliModelCatalogsCached } = await import('./src/dashboard/chat-cli-models.ts')
    const { uninstrumentedReadAudit } = await import('./src/run/read-audit.ts')
    const { handleApiChat, setChatTurnLeaseForTests } = await import('./src/dashboard/handlers/chat.ts')
    const chats = await import('./src/dashboard/handlers/chat-sessions.ts')
    const { handleApiRunApproval } = await import('./src/dashboard/handlers/runs.ts')
    const { handleMcpMessage, parseServerArgs } = await import('./src/mcp/server.ts')
    const { buildClaudeChatArgs } = await import('./src/run/executors/external.ts')
    const approvals = await import('./src/run/approvals.ts')
    await readCliModelCatalogsCached({ read: async () => [] })
    const root = join(process.env.ORCHESTOS_HOME, 'project')
    mkdirSync(root)
    writeFileSync(join(root, 'orchestos.config.yaml'), 'roles:\n  orchestrator: { agent: claude, model: fixture }\n')
    db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', ['fixture', root, '{}', '', new Date().toISOString()])
    let turn
    const adapter = cliChatAdapterFor('claude')
    adapter.validateModel = () => null
    adapter.runTurn = async (input) => {
      await turn(input)
      return { text: 'done', resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, readAudit: uninstrumentedReadAudit() }
    }
    const ask = async (offer, command) => {
      const args = buildClaudeChatArgs('sys', 'fixture', undefined, root, undefined, undefined, offer, false, false, 'auto-edit')
      const config = JSON.parse(args[args.indexOf('--mcp-config') + 1])
      const options = parseServerArgs(Object.values(config.mcpServers)[0].args.slice(1))
      const reply = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'approve_action', arguments: { tool_name: 'Bash', input: { command, cwd: root } } } }, options)
      return JSON.parse(reply.result.content[0].text).behavior
    }
    const session = createChatSession({ projectId: 'fixture', agent: 'claude', mode: 'code' })
    const other = createChatSession({ projectId: 'fixture', agent: 'claude', mode: 'code' })
    const timeline = async (id) => (await chats.handleApiChatSessionTimeline(new URL('http://localhost/api/chat/sessions/' + id + '/timeline')).json()).approvals
    const activity = async () => (await chats.handleApiChatActivity().json()).find((row) => row.id === session.id)?.approvals
    const waitPending = async () => {
      for (let i = 0; i < 200; i++) {
        const pending = await timeline(session.id)
        if (pending.length) return pending[0]
        await Bun.sleep(10)
      }
      throw new Error('no pending approval')
    }
    const answer = (pending, decision) => {
      const url = new URL('http://localhost/api/runs/' + pending.runId + '/approval')
      return handleApiRunApproval(new Request(url, { method: 'POST', body: JSON.stringify({ approvalId: pending.approvalId, decision }) }), url, 'fixture')
    }
    let n = 0
    const post = (approvalMode) => handleApiChat(new Request('http://localhost/api/chat?project=fixture', {
      method: 'POST', body: JSON.stringify({ sessionId: session.id, message: 'publish it', agent: 'claude', model: 'fixture', approvalMode, requestKey: 'k' + n++ }),
    }))
    const out = {}
    for (const decision of ['approve', 'reject']) {
      turn = async (input) => {
        const behavior = ask(input.mcpOffer, 'git push origin main')
        const pending = await waitPending()
        const seen = { command: pending.detail.command, activity: (await activity()).length, other: (await timeline(other.id)).length }
        const status = (await answer(pending, decision)).status
        out[decision] = { ...seen, status, behavior: await behavior, after: (await timeline(session.id)).length }
      }
      await post('auto-edit')
    }
    turn = async (input) => {
      out.normal = { behavior: await ask(input.mcpOffer, 'ls'), pending: (await timeline(session.id)).length }
      const runId = input.mcpOffer.approvalRun
      const short = approvals.approvalAdapterFor(runId, 'auto-edit', 30)
      out.expired = await short.requestApproval({ kind: 'command', detail: { command: 'git push' }, withinProject: true })
      out.task = approvals.activeApprovalRun(runId, 'fixture')
    }
    await post('auto-edit')
    let runId
    turn = async (input) => {
      runId = input.mcpOffer.approvalRun
      const behavior = ask(input.mcpOffer, 'git push')
      const pending = await waitPending()
      const url = new URL('http://localhost/api/chat/sessions/' + session.id + '/stop')
      await chats.handleApiChatSessionStop(new Request(url, { method: 'POST', body: '{}' }), url)
      out.stop = { behavior: await behavior, active: approvals.getApprovalRun(runId).active, late: (await answer(pending, 'approve')).status }
      input.signal.throwIfAborted()
    }
    await post('auto-edit')
    setChatTurnLeaseForTests(60_000, 20)
    turn = async (input) => {
      const behavior = ask(input.mcpOffer, 'git push')
      await waitPending()
      db.run("UPDATE chat_turns SET owner_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [input.mcpOffer.approvalRun])
      out.lostLease = await Promise.race([behavior, Bun.sleep(2000).then(() => 'still waiting')])
    }
    await post('auto-edit')
    setChatTurnLeaseForTests(150_000, 30_000)
    out.open = db.query('SELECT COUNT(*) AS n FROM approval_runs WHERE active = 1').get().n
    for (const mode of ['full', 'supervised']) {
      turn = async (input) => { out[mode] = input.mcpOffer?.approvalRun ?? null }
      await post(mode)
    }
    console.log(JSON.stringify(out))
    db.close()
  `)
  const waited = { command: 'git push origin main', activity: 1, other: 0, status: 200, after: 0 }
  expect(result).toEqual({
    approve: { ...waited, behavior: 'allow' },
    reject: { ...waited, behavior: 'deny' },
    normal: { behavior: 'allow', pending: 0 },
    expired: 'reject',
    task: null,
    stop: { behavior: 'deny', active: 0, late: 404 },
    lostLease: 'deny',
    open: 0,
    full: null,
    supervised: null,
  })
}, 30_000)

test('waiting for the user does not count as CLI inactivity', async () => {
  const result = await isolated(String.raw`
    const { runMigrations } = await import('./src/db/migrate.ts')
    runMigrations()
    const approvals = await import('./src/run/approvals.ts')
    const { runClaudeChat } = await import('./src/run/executors/external.ts')
    const run = approvals.createApprovalRun('run', 'chat-turn:run', null, 'auto-edit')
    void run.requestApproval({ kind: 'command', detail: { command: 'git push' }, withinProject: true })
    const empty = () => new ReadableStream({ start: (c) => c.close() })
    let spawns = 0
    let env
    Bun.which = () => process.execPath
    Bun.spawn = (_cmd, options) => {
      spawns++
      env = options.env
      return {
        stdin: { write() {}, end() {} },
        stdout: new ReadableStream({ start(c) {
          setTimeout(() => {
            try {
              c.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'result', result: 'ok' }) + '\n'))
              c.close()
            } catch {}
          }, 1200)
        } }),
        stderr: empty(),
        exited: Promise.resolve(0),
        kill() {},
      }
    }
    await runClaudeChat(process.cwd(), 'sys', 'msg', undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, { tools: [], root: process.cwd(), approvalRun: 'run' }, undefined, false, false,
      'auto-edit', undefined, { idleOptions: { warnMs: 100, recoverMs: 400 } })
    approvals.finishApprovalRun('run')
    console.log(JSON.stringify({ spawns, timeout: env.MCP_TOOL_TIMEOUT }))
    process.exit(0)
  `)
  expect(result).toEqual({ spawns: 1, timeout: '1800000' })
}, 30_000)
