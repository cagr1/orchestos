import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { cleanStorage } from './clean.ts'
import { SESSION_AGES, type StorageOptions, safeStat, storageRoots } from './scan.ts'

export function readRetention(options: StorageOptions = {}): number {
  const root = storageRoots(options).orchestos
  const path = join(root, 'storage.json')
  if (!safeStat(path, root)?.isFile()) return 0
  try {
    const parsed = parseJson(
      z.object({ sessionRetentionDays: z.number() }).passthrough(),
      readFileSync(path, 'utf8'),
    )
    const days = parsed.ok ? parsed.data.sessionRetentionDays : 0
    return days === 0 || SESSION_AGES.some((age) => age === days) ? days : 0
  } catch {
    return 0
  }
}
export function writeRetention(days: number, options: StorageOptions = {}) {
  if (days !== 0 && !SESSION_AGES.includes(days as 7 | 30 | 90))
    throw new Error('Invalid retention days')
  const root = storageRoots(options).orchestos
  mkdirSync(root, { recursive: true })
  if (!safeStat(root, root)?.isDirectory()) throw new Error('Invalid storage root')
  const path = join(root, 'storage.json')
  if (safeStat(path, root)?.isSymbolicLink()) throw new Error('Invalid retention file')
  writeFileSync(path, `${JSON.stringify({ sessionRetentionDays: days })}\n`, { mode: 0o600 })
}
export function runRetention(options: StorageOptions = {}) {
  const days = readRetention(options)
  if (days === 0) return { freedBytes: 0, files: 0 }
  return cleanStorage(['codex-sessions', 'claude-sessions', 'orchestos-chat-sessions'], {
    ...options,
    olderThanDays: days,
  })
}
export function startStorageRetention(options: StorageOptions = {}) {
  const run = () => {
    try {
      runRetention(options)
    } catch (error) {
      console.error('[storage] Retention failed', error)
    }
  }
  run()
  const timer = setInterval(run, 24 * 60 * 60 * 1000)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
