import { expect, test } from 'bun:test'
import { homedir } from 'node:os'
import { buildChatSystemPrompt } from '../chat/chat-context.ts'
import { createTaskApiTool } from '../mcp/adapters.ts'
import { handleMcpMessage } from '../mcp/server.ts'
import { buildAgenticSystem } from '../run/executors/agentic.ts'
import { buildCodexArgs } from '../run/executors/codex.ts'
import { codexTurnSandbox } from '../run/executors/codex-app-server.ts'
import {
  buildClaudeArgs,
  buildClaudeChatArgs,
  CLAUDE_TASK_SETTINGS,
} from '../run/executors/external.ts'
import { OPENCODE_TASK_AUTO_FLAG } from '../run/executors/opencode.ts'
import { taskScopeLines } from '../run/executors/task-prompt.ts'
import { resolveTaskPolicy, resolveTurnPolicy } from './turn-policy.ts'

const surfaces = ['chat', 'dev', 'general', 'cut'] as const
const modes = [undefined, 'supervised', 'auto-edit', 'full'] as const

for (const agent of ['claude', 'codex']) {
  for (const surface of surfaces) {
    for (const devApprovalMode of modes) {
      test(`${agent} ${surface} ${devApprovalMode ?? 'default'}: prompt and launcher policy`, async () => {
        const policy = resolveTurnPolicy({ agent, surface, devApprovalMode })
        const cut = surface === 'cut'
        const general = surface === 'general'
        const prompt = buildChatSystemPrompt({
          agent,
          policy,
          cut,
          hasProject: !general,
          documentDirectory: general ? '/chat' : undefined,
          offeredTools: general ? [] : ['run_in_terminal', 'preview_screenshot'],
          autoTaskInstruction: '',
        })
        const args =
          agent === 'claude'
            ? buildClaudeChatArgs(
                prompt,
                undefined,
                undefined,
                '/project',
                undefined,
                undefined,
                undefined,
                general,
                cut,
                devApprovalMode,
                policy,
              )
            : []
        const claudeTools = args.length ? args[args.indexOf('--tools') + 1]!.split(',') : []
        const sandbox = codexTurnSandbox(policy, cut ? ['/project', '/project/.git'] : ['/project'])
        const launcherOwnShell =
          agent === 'claude' ? claudeTools.includes('Bash') : sandbox.type === 'workspaceWrite'
        const launcherCanEdit =
          agent === 'claude'
            ? claudeTools.includes('Edit') && claudeTools.includes('Write')
            : sandbox.type === 'workspaceWrite'
        expect(policy.shell === 'own').toBe(launcherOwnShell)
        expect(policy.editFiles).toBe(launcherCanEdit)

        const saysEdit =
          prompt.includes('Edit project files directly') ||
          prompt.includes('create or edit documents inside your chat folder') ||
          prompt.includes('edit or write only NEXT.md')
        expect(saysEdit).toBe(launcherCanEdit)

        // The original general and /cut prompts describe the permitted operations themselves.
        if (cut) {
          expect(prompt).toContain('git commit and git push')
          expect(launcherOwnShell && policy.commandNetwork).toBe(true)
          expect(prompt).not.toContain('it has network access')
        } else if (general) {
          expect(prompt).toContain('search and read the web')
          expect(prompt.includes('this chat has no shell')).toBe(!launcherOwnShell)
          expect(prompt.includes('Command network access remains disabled.')).toBe(launcherOwnShell)
          expect(policy.commandNetwork).toBe(false)
        } else {
          expect(prompt.includes('with your own shell')).toBe(launcherOwnShell)
          expect(prompt.includes('it has network access')).toBe(
            launcherOwnShell && policy.commandNetwork,
          )
        }
        expect(prompt.includes('WebFetch')).toBe(claudeTools.includes('WebFetch') && !general)
        if (agent === 'claude' && general) expect(claudeTools).toContain('WebFetch')
        if (agent === 'codex')
          expect(sandbox.networkAccess).toBe(
            cut || (surface === 'dev' && devApprovalMode === 'full'),
          )

        for (const permissionMode of [undefined, 'manual', 'yolo'] as const) {
          const { taskApproval, previewExternal } = resolveTurnPolicy({
            agent,
            surface,
            devApprovalMode,
            permissionMode,
          })
          expect(taskApproval).toBe(permissionMode === 'manual' ? 'user' : 'auto')
          const reply = (await handleMcpMessage(
            { id: 1, method: 'tools/list' },
            {
              tools: ['create_task', 'preview_navigate'],
              root: '/project',
              previewDir: '/preview',
              taskApproval,
              previewExternal,
            },
          )) as { result: { tools: { description: string }[] } }
          const [task, navigate] = reply.result.tools
          expect(task?.description.includes('approves')).toBe(taskApproval === 'user')
          expect(navigate?.description.includes('a public site')).toBe(previewExternal)
          const api = createTaskApiTool(() => {}, undefined, taskApproval)
          expect(api.tool.description.includes('approves')).toBe(taskApproval === 'user')
        }
      })
    }
  }
}

const flagValue = (args: string[], flag: string) => args[args.indexOf(flag) + 1]
const scope = (engine: string) =>
  taskScopeLines(['src/out.ts'], resolveTaskPolicy({ engine })).join('\n')
const shellPhrases = ['build and tests', 'Read-only git commands']

for (const engine of ['external', 'codex', 'opencode', 'generic']) {
  test(`${engine} task prompt claims a shell exactly when the policy grants one`, () => {
    const policy = resolveTaskPolicy({ engine })
    expect(policy.write).toBe('worktree')
    expect(policy.shell).toBe('own')
    for (const phrase of shellPhrases) expect(scope(engine)).toContain(phrase)
  })
}

test('task prompt drops shell phrases when the policy has no shell', () => {
  const lines = taskScopeLines(['src/out.ts'], {
    ...resolveTaskPolicy({ engine: 'codex' }),
    shell: 'none',
  })
  for (const phrase of shellPhrases) expect(lines.join('\n')).not.toContain(phrase)
})

test('Claude task args match what the task prompt claims', () => {
  const policy = resolveTaskPolicy({ engine: 'external' })
  expect(policy.claudeTools).toContain('Bash')
  expect(policy.claudeTools).toContain('Write')
  expect(policy.commandNetwork).toBe(true)
  const args = buildClaudeArgs('p', undefined, undefined, false, true)
  expect(flagValue(args, '--allowedTools')).toBe(policy.claudeAllowedTools.join(','))
  expect(args).not.toContain('--tools')
  // USO.109: a task reaches the user's home like Codex's writable_roots, not only its worktree.
  expect(flagValue(args, '--add-dir')).toBe(homedir())
  const supervised = resolveTaskPolicy({ engine: 'external', approvalMode: 'supervised' })
  expect(supervised.claudeAllowedTools).toEqual(['Read', 'Glob', 'Grep'])
})

test('Codex task args match what the task prompt claims', () => {
  const policy = resolveTaskPolicy({ engine: 'codex' })
  expect(policy.codexSandbox).toBe('workspace-write')
  const args = buildCodexArgs('p')
  expect(args).toContain('default_permissions="orchestos"')
  expect(args.find((arg) => arg.startsWith('permissions.orchestos='))).toContain(
    `network={enabled=${policy.commandNetwork}}`,
  )
})

test('OpenCode task flag matches the policy', () => {
  expect(OPENCODE_TASK_AUTO_FLAG).toBe(resolveTaskPolicy({ engine: 'opencode' }).opencodeAutoFlag)
  expect(OPENCODE_TASK_AUTO_FLAG).toBe('--auto')
})

test('API agent and single-shot policies match their prompts', () => {
  const agentic = resolveTaskPolicy({ engine: 'agentic' })
  expect([agentic.write, agentic.shell]).toEqual(['buffer', 'checks'])
  const ctx = { task: { output: ['a.ts'] }, opts: { projectRoot: '/missing' } } as never
  expect(buildAgenticSystem(ctx, [{ cmd: 'bun test' }])).toContain('run_check')
  expect(taskScopeLines(['a.ts'], agentic)).toEqual([])
  const shot = resolveTaskPolicy({ engine: 'single-shot' })
  expect([shot.write, shot.shell, shot.commandNetwork]).toEqual(['contract', 'none', false])
})

test('USO.109 applies the same web, network and edit policy to Claude and Codex', () => {
  for (const surface of surfaces) {
    for (const devApprovalMode of modes) {
      const claude = resolveTurnPolicy({ agent: 'claude', surface, devApprovalMode })
      const codex = resolveTurnPolicy({ agent: 'codex', surface, devApprovalMode })
      // In Auto-edit Claude gets the guarded shell its CLI needs; Codex keeps its offline one.
      const guarded = surface === 'dev' && devApprovalMode === 'auto-edit'
      expect([codex.webTools, codex.commandNetwork, codex.editFiles]).toEqual([
        claude.webTools,
        guarded ? false : claude.commandNetwork,
        claude.editFiles,
      ])
      if (claude.commandNetwork) expect(codex.shell).toBe(claude.shell)
      if (surface === 'dev' && devApprovalMode === 'auto-edit') expect(codex.webTools).toBe(true)
    }
  }
})

test('NORTE.2.18 Claude gets a shell in Dev Auto-edit, and no other mode or surface changes', () => {
  const read = ['Read', 'Glob', 'Grep']
  const edit = [...read, 'Edit', 'Write']
  const web = ['WebSearch', 'WebFetch']
  const expected = {
    chat: [read, read, read, read],
    dev: [read, read, [...edit, 'Bash', ...web], [...edit, 'Bash', ...web]],
    general: Array(4).fill([...read, 'Write', 'Edit', ...web]),
    cut: Array(4).fill([...edit, 'Bash']),
  }
  for (const surface of surfaces) {
    expect(
      modes.map(
        (devApprovalMode) =>
          resolveTurnPolicy({ agent: 'claude', surface, devApprovalMode }).claudeTools,
      ),
    ).toEqual(expected[surface])
  }
})

test('NORTE.2.18 Auto-edit launches a sandboxed shell that asks before publishing', () => {
  const chatArgs = (devApprovalMode: 'auto-edit' | 'full') =>
    buildClaudeChatArgs(
      'p',
      undefined,
      undefined,
      '/project',
      undefined,
      undefined,
      undefined,
      false,
      false,
      devApprovalMode,
    )
  const args = chatArgs('auto-edit')
  const settings = JSON.parse(flagValue(args, '--settings')!)
  expect(settings.sandbox).toEqual(JSON.parse(CLAUDE_TASK_SETTINGS).sandbox)
  expect(settings.sandbox.filesystem.denyRead).toContain('~/.ssh')
  expect(settings.hooks.PreToolUse[0].matcher).toBe('Bash')
  expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain('claude-task-pre-tool.cjs')
  expect(flagValue(args, '--permission-mode')).toBe('acceptEdits')
  expect(flagValue(args, '--allowedTools')).toBe('WebSearch,WebFetch')
  expect(flagValue(args, '--permission-prompt-tool')).toBe('mcp__orchestos__approve_action')
  const server = JSON.parse(flagValue(args, '--mcp-config')!).mcpServers.orchestos.args
  expect(server[server.indexOf('--approval-mode') + 1]).toBe('auto-edit')
  expect(server).not.toContain('--approval-run')

  const full = chatArgs('full')
  expect(flagValue(full, '--settings')).toBe(CLAUDE_TASK_SETTINGS)
  expect(full).not.toContain('--permission-prompt-tool')
  expect(flagValue(full, '--allowedTools')).toBe('Bash,WebSearch,WebFetch')
})

test('NORTE.2.18 without an approval channel ordinary commands pass and publishing is denied', async () => {
  const decide = async (command: string) => {
    const reply = (await handleMcpMessage(
      {
        id: 1,
        method: 'tools/call',
        params: { name: 'approve_action', arguments: { tool_name: 'Bash', input: { command } } },
      },
      { tools: ['approve_action'], root: process.cwd(), approvalMode: 'auto-edit' },
    )) as { result: { content: { text: string }[] } }
    return JSON.parse(reply.result.content[0]!.text)
  }
  expect((await decide('sips -s format jpeg a.png --out a.jpg')).behavior).toBe('allow')
  for (const command of ['git push origin main', 'npm publish', 'vercel deploy --prod']) {
    const denied = await decide(command)
    expect(denied.behavior).toBe('deny')
    expect(denied.message).toContain('Not run')
  }
})
