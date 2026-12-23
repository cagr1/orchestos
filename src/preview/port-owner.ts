import { parseJson, z } from '../boundary/index.ts'
import { loadOrCreateDashboardToken } from '../dashboard/auth-token.ts'

const owner = z.object({ url: z.string().nullable(), foreign: z.boolean() })

/** El servidor MCP de un CLI es otro proceso: se lo pregunta al dashboard. Sin respuesta, no se sabe. */
export async function previewPortOwner(
  dashboardPort: number,
  project: string,
  port: number | undefined,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(
      `http://127.0.0.1:${dashboardPort}/api/dev-processes/owner?port=${port ?? ''}`,
      {
        headers: {
          'x-orchestos-token': loadOrCreateDashboardToken(),
          'x-orchestos-project-id': project,
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(800)]),
      },
    )
    if (!response.ok) return null
    const result = parseJson(owner, await response.text())
    return result.ok ? result.data : null
  } catch {
    signal.throwIfAborted()
    return null
  }
}
