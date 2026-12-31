import type { InstructionFile } from '../../../../context/instructions'
import { serverError } from '../i18n/server-messages'

async function getJson<T>(path: string, projectId: string): Promise<T> {
  const response = await fetch(path, { headers: { 'x-orchestos-project-id': projectId } })
  if (!response.ok) {
    throw Object.assign(new Error(serverError(null, response.status)), {
      status: response.status,
    })
  }
  return response.json() as Promise<T>
}

export async function getInstructions(projectId: string): Promise<InstructionFile[]> {
  return (await getJson<{ files: InstructionFile[] }>('/api/project/context', projectId)).files
}

/** `conflict` when the file appeared on disk meanwhile; nothing is overwritten. */
export async function createInstructions(
  projectId: string,
  name: string,
  content: string,
): Promise<{ conflict: boolean }> {
  const response = await fetch('/api/project/context', {
    method: 'POST',
    headers: { 'x-orchestos-project-id': projectId, 'content-type': 'application/json' },
    body: JSON.stringify({ name, content }),
  })
  if (response.status === 409) return { conflict: true }
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(serverError(data.error, response.status))
  }
  return { conflict: false }
}

export interface ProjectGitStatus {
  isGitRepo: boolean
  hasCommits: boolean
}

export function getProjectGit(projectId: string): Promise<ProjectGitStatus> {
  return getJson<ProjectGitStatus>('/api/project/git', projectId)
}

export async function initializeProjectGit(
  projectId: string,
): Promise<{ ok: boolean; commit: string; excluded: string[] }> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/git-init`, {
    method: 'POST',
  })
  const data = (await response.json()) as {
    ok: boolean
    commit: string
    excluded: string[]
    error?: string
  }
  if (!response.ok) throw new Error(serverError(data.error, response.status))
  return data
}
