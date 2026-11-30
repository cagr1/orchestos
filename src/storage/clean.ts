import { readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  CLEANABLE_CATEGORIES,
  protectedStoragePath,
  type StorageFile,
  type StorageOptions,
  safeStat,
  scanStorage,
} from './scan.ts'

export function removeStorageFiles(files: StorageFile[], now = Date.now()) {
  let freedBytes = 0
  let removed = 0
  for (const file of files) {
    const stat = safeStat(file.path, file.root)
    if (
      !stat ||
      stat.isDirectory() ||
      stat.ino !== file.ino ||
      stat.dev !== file.dev ||
      stat.mtimeMs !== file.mtimeMs ||
      protectedStoragePath(file.path, file.root, stat.mtimeMs, now)
    )
      continue
    unlinkSync(file.path)
    freedBytes += stat.size
    removed++
    let parent = dirname(file.path)
    while (parent !== file.root) {
      const dir = safeStat(parent, file.root)
      if (!dir?.isDirectory() || dir.isSymbolicLink() || readdirSync(parent).length) break
      rmdirSync(parent)
      parent = dirname(parent)
    }
  }
  return { freedBytes, files: removed }
}

export function cleanStorage(categories: string[], options: StorageOptions = {}) {
  if (categories.some((id) => !CLEANABLE_CATEGORIES.has(id)))
    throw new Error('Invalid storage category')
  const { candidates } = scanStorage(options)
  return removeStorageFiles(
    candidates.filter((file) => categories.includes(file.category)),
    options.now,
  )
}
