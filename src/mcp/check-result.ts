import { check, z } from '../boundary/index.ts'
import { loadOrCreateDashboardToken } from '../dashboard/auth-token.ts'
import { render } from '../prompts/render.ts'
import checkResultText from '../prompts/tools/check_result.md' with { type: 'text' }

export const CHECK_RESULT_TOOL = 'check_result'
export const CHECK_RESULT_TIMEOUT_MS = 300_000
// Codex corta una herramienta a los 60 s por defecto.
export const CHECK_TOOL_TIMEOUT_SEC = CHECK_RESULT_TIMEOUT_MS / 1000 + 60
const ARGS = z.object({ command: z.string().min(1), cwd: z.string().min(1).optional() }).strict()
export const CHECK_RESULT_DEFINITION = {
  name: CHECK_RESULT_TOOL,
  description: render(checkResultText.trim(), {}),
  inputSchema: {
    type: 'object' as const,
    properties: { command: { type: 'string' }, cwd: { type: 'string' } },
    required: ['command'],
    additionalProperties: false,
  },
}

export async function checkResult(
  input: unknown,
  port?: number,
  project?: string,
  session?: string,
): Promise<{ text: string; isError: boolean }> {
  const args = check(ARGS, input)
  if (!args.ok) return { text: args.error, isError: true }
  if (!port || !project || !session) return { text: 'Session required', isError: true }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/check-result`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-orchestos-token': loadOrCreateDashboardToken(),
        'x-orchestos-project-id': project,
      },
      body: JSON.stringify({ ...args.data, sessionId: session }),
      // La prueba y la espera del permiso pasan del límite por defecto de `fetch` (5 min).
      timeout: false,
    } as RequestInit)
    const body = await response.text()
    return { text: body, isError: !response.ok || response.headers.get('x-check-passed') !== '1' }
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true }
  }
}
