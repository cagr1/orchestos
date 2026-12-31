import { serverError } from '../i18n/server-messages'
export interface StorageCategory {
  id: string
  label: string
  bytes: number
  files: number
  reclaimable: boolean
  preselected: boolean
  note?: string
}
export interface StorageResponse {
  totalBytes: number
  reclaimableBytes: number
  retentionDays: number
  tools: { id: string; label: string; bytes: number; categories: StorageCategory[] }[]
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(serverError(body?.error, response.status))
  return body as T
}
export function getStorage(olderThanDays: number, signal?: AbortSignal) {
  return request<StorageResponse>(`/api/storage?olderThanDays=${olderThanDays}`, { signal })
}
export function cleanStorage(categories: string[], olderThanDays: number) {
  return request<{ freedBytes: number; files: number; skipped: number }>('/api/storage/clean', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ categories, olderThanDays }),
  })
}
export function saveStorageRetention(days: number) {
  return request<{ retentionDays: number }>('/api/storage/retention', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days }),
  })
}
