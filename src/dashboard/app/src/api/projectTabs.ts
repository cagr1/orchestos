import type { TaskClass } from '../../../../router/classify'
import { serverError } from '../i18n/server-messages'
import type { InstinctItem, SkillItem, TaskItem } from '../types/orchestos'

async function request<T>(path: string, projectId: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.headers ?? {}), 'x-orchestos-project-id': projectId },
  })
  const body = (await response.json().catch(() => null)) as { error?: string } | T | null
  if (!response.ok)
    throw new Error(serverError((body as { error?: string } | null)?.error, response.status))
  return body as T
}

export async function listSkills(projectId: string, signal?: AbortSignal): Promise<SkillItem[]> {
  const rows = await request<Array<SkillItem>>('/api/skills', projectId, { signal })
  return rows.map((row) => ({ ...row, usageRuns: row.usageRuns ?? 0 }))
}
export async function listInstincts(
  projectId: string,
  signal?: AbortSignal,
): Promise<InstinctItem[]> {
  return request<InstinctItem[]>('/api/instincts', projectId, { signal })
}
export async function approveInstinct(projectId: string, id: string): Promise<void> {
  await request(`/api/instincts/${encodeURIComponent(id)}/approve`, projectId, { method: 'POST' })
}
export async function updateInstinct(
  projectId: string,
  id: string,
  fields: { trigger?: string; action?: string; why?: string },
): Promise<void> {
  await request(`/api/instincts/${encodeURIComponent(id)}`, projectId, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  })
}
export async function rejectInstinct(projectId: string, id: string): Promise<void> {
  await request(`/api/instincts/${encodeURIComponent(id)}/reject`, projectId, { method: 'POST' })
}
export interface GraduationPreview {
  ok: boolean
  path: string
  added: string[]
  created: boolean
}

export async function setInstinctStatus(
  projectId: string,
  id: string,
  status: 'active' | 'retired',
): Promise<void> {
  await request(`/api/instincts/${encodeURIComponent(id)}/status`, projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
}

export async function previewGraduation(projectId: string, id: string): Promise<GraduationPreview> {
  return request(`/api/instincts/${encodeURIComponent(id)}/graduate`, projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
}

export async function graduateInstinct(projectId: string, id: string): Promise<GraduationPreview> {
  return request(`/api/instincts/${encodeURIComponent(id)}/graduate`, projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })
}

export async function addInstinct(
  projectId: string,
  trigger: string,
  action: string,
  details?: { why?: string; evidence?: { turnId?: string; ref?: string } },
): Promise<void> {
  await request('/api/instincts', projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trigger, action, ...details }),
  })
}

export async function explainTask(
  projectId: string,
  taskId: string,
): Promise<Record<string, unknown>> {
  const result = await request<Record<string, unknown>>(
    `/api/tasks/${encodeURIComponent(taskId)}/explain`,
    projectId,
  )
  return result
}

export type { TaskItem }

export interface FoundSkillRow {
  path: string
  name: string
  description: string
  files: number
  installed: boolean
}

export async function findLibrarySkills(projectId: string, url: string): Promise<FoundSkillRow[]> {
  return request('/api/skills/library/find', projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

export async function addLibrarySkill(
  projectId: string,
  url: string,
  paths?: string[],
): Promise<{ ids: string[]; warnings: string[] }> {
  return request('/api/skills/library', projectId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, paths }),
  })
}

export async function removeLibrarySkill(projectId: string, id: string): Promise<void> {
  await request(`/api/skills/library/${encodeURIComponent(id)}`, projectId, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })
}
export async function enableSkill(projectId: string, id: string, enabled: boolean): Promise<void> {
  await request(`/api/skills/${encodeURIComponent(id)}/enabled`, projectId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  })
}

export async function setLibrarySkillPhases(
  projectId: string,
  id: string,
  phases: TaskClass[],
): Promise<void> {
  await request(`/api/skills/${encodeURIComponent(id)}/phases`, projectId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phases }),
  })
}
