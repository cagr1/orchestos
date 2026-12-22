import { check, z } from '../boundary/index.ts'
import { loadOrCreateDashboardToken } from '../dashboard/auth-token.ts'
import { toolText } from '../prompts/tool-text.ts'
import approveActionText from '../prompts/tools/approve_action.md' with { type: 'text' }

export const RUN_IN_TERMINAL_TOOL = 'run_in_terminal'
export const RUN_IN_TERMINAL_RESPONSE =
  'Started in a Dev terminal; no URL printed yet. Call preview_navigate with the URL the server prints; it waits up to 60 s for the server.'
export const RUN_IN_TERMINAL_DEFINITION = {
  name: RUN_IN_TERMINAL_TOOL,
  description:
    'Start or replace the project dev server (one per project) in its Dev terminal, in the project root. Without node_modules it installs first there; this terminal has network, your shell may not. For other one-off commands (build, test) use your own shell when you have one.',
  inputSchema: {
    type: 'object' as const,
    properties: { command: { type: 'string', minLength: 1, maxLength: 500 } },
    required: ['command'],
    additionalProperties: false,
  },
}
export function parseTerminalCommand(input: unknown) {
  return check(z.object({ command: z.string().max(500).trim().min(1) }).strict(), input)
}
export async function runInTerminal(input: unknown, port?: number, project?: string) {
  const args = parseTerminalCommand(input)
  if (!args.ok) return { text: args.error, isError: true }
  // The terminal belongs to the dev server and has no approval step: publishing never goes through it.
  // Loaded here: approvals open SQLite, and listing tools must not.
  const { isIrreversibleCommand } = await import('../run/approvals.ts')
  if (isIrreversibleCommand(args.data.command))
    return { text: toolText(approveActionText, 'terminal cannot publish'), isError: true }
  if (!port || !project) return { text: 'Dashboard project required', isError: true }
  try {
    const dashboardToken = loadOrCreateDashboardToken()
    const response = await fetch(`http://127.0.0.1:${port}/api/dev-processes`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-orchestos-token': dashboardToken,
        'x-orchestos-project-id': project,
      },
      body: JSON.stringify({ ...args.data, origin: 'agent' }),
    })
    return { text: await response.text(), isError: !response.ok }
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true }
  }
}
