import { expect, test } from 'bun:test'
import { buildChatSystemPrompt } from '../chat/chat-context.ts'
import { createTaskApiTool } from '../mcp/adapters.ts'
import { handleMcpMessage } from '../mcp/server.ts'
import { codexTurnSandbox } from '../run/executors/codex-app-server.ts'
import { buildClaudeChatArgs } from '../run/executors/external.ts'
import { resolveTurnPolicy } from './turn-policy.ts'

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
                '/settings',
                '/project',
                undefined,
                undefined,
                undefined,
                general,
                cut,
                [],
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
        if (agent === 'codex') expect(sandbox.networkAccess).toBe(cut)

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
