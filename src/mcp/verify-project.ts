import { check, z } from '../boundary/index.ts'
import { loadOrCreateDashboardToken } from '../dashboard/auth-token.ts'
import { VERIFICATION_CHECKS, VERIFICATION_TIMEOUT_MS } from '../run/verification.ts'

export const VERIFY_PROJECT_TOOL = 'verify_project'
// Codex corta una herramienta a los 60 s por defecto.
export const VERIFY_TOOL_TIMEOUT_SEC = VERIFICATION_TIMEOUT_MS / 1000 + 60
export const VERIFY_PROJECT_DEFINITION = {
  name: VERIFY_PROJECT_TOOL,
  description:
    "Run the project's own build, test or lint script on an isolated copy of the project (no network, no secrets) and get its exit code and output. The dev server and Preview keep running.",
  inputSchema: {
    type: 'object' as const,
    properties: { check: { type: 'string', enum: [...VERIFICATION_CHECKS] } },
    required: ['check'],
    additionalProperties: false,
  },
}

export async function verifyProject(
  input: unknown,
  port?: number,
  project?: string,
  session?: string,
): Promise<{ text: string; isError: boolean }> {
  const args = check(z.object({ check: z.enum(VERIFICATION_CHECKS) }).strict(), input)
  if (!args.ok) return { text: args.error, isError: true }
  if (!port || !project || !session) return { text: 'Dev session required', isError: true }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/verification`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-orchestos-token': loadOrCreateDashboardToken(),
        'x-orchestos-project-id': project,
      },
      body: JSON.stringify({ check: args.data.check, sessionId: session }),
    })
    const body = await response.text()
    return { text: body, isError: !response.ok || response.headers.get('x-check-passed') !== '1' }
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true }
  }
}
