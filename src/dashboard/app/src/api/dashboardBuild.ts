export interface DashboardBuildResponse {
  startedAt: string
  startCommit: string | null
  headCommit: string | null
  behind: number
  commits: Array<{ hash: string; subject: string }>
  fetchError?: string
  update: { safe: boolean; reason?: string }
}

export async function getDashboardBuild(
  signal?: AbortSignal,
  language: 'en' | 'es' = 'en',
): Promise<DashboardBuildResponse> {
  const response = await fetch(`/api/dashboard/build${language === 'es' ? '?language=es' : ''}`, {
    signal,
  })
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  return response.json() as Promise<DashboardBuildResponse>
}

export function staleBuild(info: DashboardBuildResponse): { from: string; to: string } | null {
  if (!info.startCommit || !info.headCommit || info.startCommit === info.headCommit) return null
  return { from: info.startCommit.slice(0, 7), to: info.headCommit.slice(0, 7) }
}

export async function updateDashboard(
  language: 'en' | 'es',
  signal: AbortSignal,
): Promise<{ startedAt: string; log: string }> {
  const response = await fetch(`/api/dashboard/update${language === 'es' ? '?language=es' : ''}`, {
    method: 'POST',
    signal,
  })
  if (response.status !== 202) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? `Request failed (${response.status})`)
  }
  return response.json()
}

export async function waitForDashboardRestart(startedAt: string, signal: AbortSignal) {
  const wait = AbortSignal.any([signal, AbortSignal.timeout(90_000)])
  while (!wait.aborted) {
    try {
      const current = await getDashboardBuild(wait)
      if (current.startedAt !== startedAt) return true
    } catch {
      // The update intentionally takes the server offline.
    }
    if (!wait.aborted) await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  return false
}
