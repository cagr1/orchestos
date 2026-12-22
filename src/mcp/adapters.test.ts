import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { orchestosDir } from '../config/orchestos-home.ts'
import * as adapters from './adapters.ts'
import {
  claudeMcpArgs,
  codexExecMcpArgs,
  codexMcpThreadConfig,
  MESSAGE_SESSION_STEP_LABEL,
  mcpOfferKey,
  messageSessionApiTool,
  messageSessionProposalFromStep,
  orchestosMcpServerCommand,
  VERIFY_WEB_PROMPT_LINE,
  withVerifyWebLine,
} from './adapters.ts'
import { PREVIEW_TOOLS } from './preview.ts'
import { MESSAGE_SESSION_RESPONSE } from './server.ts'

test('VER.1.2 task MCP offer requires web and sanitizes the task directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'ver12-offer-'))
  const task = { id: '../task/a: b' }
  try {
    expect(adapters.taskMcpOffer(task, root)).toBeUndefined()
    expect(adapters.taskMcpOffer({ ...task, output: ['src/main.ts'] }, root)).toBeUndefined()
    expect(adapters.taskMcpOffer({ ...task, output: ['index.html'] }, root)?.tools).toContain(
      'verify_web',
    )
    expect(adapters.taskMcpOffer({ ...task, output: ['src/App.tsx'] }, root)).toBeDefined()
    writeFileSync(join(root, 'index.html'), '<h1>Web</h1>')
    expect(adapters.taskMcpOffer(task, root)).toEqual({
      tools: [...PREVIEW_TOOLS, 'verify_web'],
      root,
      previewDir: join(orchestosDir(), 'verify', 'agent', '.._task_a__b'),
    })
    const legacy = adapters.taskMcpOffer(task, root)
    const withRequest = adapters.taskMcpOffer(
      { ...task, user_request: { text: 'Compare with beevrac.fr' } },
      root,
    )
    expect(withVerifyWebLine('fix it', legacy)).not.toContain(
      'When the user cites a reference site',
    )
    expect(withVerifyWebLine('fix it', withRequest)).toContain(
      'open it with preview_navigate and scroll through the relevant scene with preview_scroll before editing',
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('MSG.1 recognizes message_session steps and API calls with the same parser', async () => {
  const input = { session_id: 'target', content: 'review' }
  const step = {
    type: 'tool_use' as const,
    label: MESSAGE_SESSION_STEP_LABEL,
    detail: JSON.stringify(input),
  }
  expect(messageSessionProposalFromStep(step)).toEqual({ ok: true, ...input })
  expect(messageSessionProposalFromStep({ ...step, detail: '{' })).toMatchObject({ ok: false })
  expect(messageSessionProposalFromStep({ ...step, label: 'other' })).toBeNull()
  expect(messageSessionProposalFromStep({ ...step, type: 'text' })).toBeNull()
  const proposals: unknown[] = []
  const api = messageSessionApiTool((proposal) => proposals.push(proposal))
  expect(api.tool.name).toBe('message_session')
  expect(await api.execute('message_session', input)).toBe(MESSAGE_SESSION_RESPONSE)
  expect(await api.execute('message_session', {})).toStartWith('[Error:')
  expect(proposals).toEqual([{ ok: true, ...input }, expect.objectContaining({ ok: false })])
})

test('Preview directory reaches MCP commands, adapters and offer identity', () => {
  const offer = {
    root: '/project',
    tools: ['preview_screenshot'],
    previewDir: '/home/previews/project',
  }
  const command = orchestosMcpServerCommand(offer)
  expect(command.args.slice(-2)).toEqual(['--preview-dir', offer.previewDir])
  const claude = claudeMcpArgs(offer)
  expect(JSON.parse(claude[1] ?? '{}').mcpServers.orchestos.args).toEqual(command.args)
  expect(claude).toContain('mcp__orchestos__preview_screenshot')
  expect(codexMcpThreadConfig(offer)).toMatchObject({
    mcp_servers: { orchestos: { args: command.args, default_tools_approval_mode: 'approve' } },
  })
  expect(mcpOfferKey(offer)).not.toBe(mcpOfferKey({ ...offer, previewDir: '/other' }))
  expect(mcpOfferKey(offer)).not.toBe(mcpOfferKey({ ...offer, previewDir: undefined }))
})

test('the task prompt names the screenshot tool instead of leaking a template placeholder', () => {
  const text = withVerifyWebLine('fix it', {
    tools: ['preview_screenshot', 'preview_scroll', 'verify_web'],
    root: '/tmp',
  })
  expect(text).toContain('one `preview_screenshot` call')
  expect(text).not.toContain('{{')
})

test('VER.1.2 withVerifyWebLine adds the instruction only when verify_web is offered, also on resume prompts', () => {
  const offer = { tools: ['verify_web'], root: '/web', previewDir: '/p' }
  expect(withVerifyWebLine('fix it', offer)).toBe(`fix it\n\n${VERIFY_WEB_PROMPT_LINE}\n`)
  expect(withVerifyWebLine('fix it', undefined)).toBe('fix it')
  expect(withVerifyWebLine('fix it', { ...offer, tools: ['create_task'] })).toBe('fix it')
})

test('NORTE.2.10 the MCP server receives the dashboard home and token Codex would otherwise drop', () => {
  const saved = {
    home: process.env.ORCHESTOS_HOME,
    dashboard: process.env.ORCHESTOS_DASHBOARD_TOKEN,
  }
  process.env.ORCHESTOS_HOME = '/tmp/orchestos-home'
  process.env.ORCHESTOS_DASHBOARD_TOKEN = 'tok'
  try {
    const offer = { tools: ['run_in_terminal'], root: '/p', dashboardPort: 4242, project: 'p1' }
    const env = { ORCHESTOS_HOME: '/tmp/orchestos-home', ORCHESTOS_DASHBOARD_TOKEN: 'tok' }
    expect(orchestosMcpServerCommand(offer).env).toEqual(env)
    expect(JSON.parse(claudeMcpArgs(offer)[1] ?? '{}').mcpServers.orchestos.env).toEqual(env)
    expect(codexMcpThreadConfig(offer)).toMatchObject({ mcp_servers: { orchestos: { env } } })
    expect(codexExecMcpArgs(offer)).toContain(
      'mcp_servers.orchestos.env={ORCHESTOS_HOME="/tmp/orchestos-home",ORCHESTOS_DASHBOARD_TOKEN="tok"}',
    )
  } finally {
    for (const [key, value] of [
      ['ORCHESTOS_HOME', saved.home],
      ['ORCHESTOS_DASHBOARD_TOKEN', saved.dashboard],
    ] as const)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
  }
})
