import { chmodSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  CLEANABLE_CATEGORIES,
  protectedStoragePath,
  type StorageFile,
  type StorageOptions,
  safeStat,
  scanStorage,
} from './scan.ts'

export function removeStorageFiles(
  files: StorageFile[],
  now = Date.now(),
  fs = { chmodSync, unlinkSync },
) {
  let freedBytes = 0
  let removed = 0
  let skipped = 0
  for (const file of files) {
    const stat = safeStat(file.path, file.root)
    const directory = file.kind === 'dir'
    if (
      !stat ||
      stat.isDirectory() !== directory ||
      stat.ino !== file.ino ||
      stat.dev !== file.dev ||
      (!directory && stat.mtimeMs !== file.mtimeMs) ||
      // rmdirSync only removes an empty dir, so a protected name has nothing left to protect.
      (!directory && protectedStoragePath(file.path, file.root, stat.mtimeMs, now))
    )
      continue
    if (directory) {
      try {
        rmdirSync(file.path)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOENT') continue
        if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw error
        skipped++
        continue
      }
    } else {
      try {
        fs.unlinkSync(file.path)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw error
        // chmod follows symlinks and changes permissions on every hard link.
        if (code === 'EBUSY') {
          skipped++
          continue
        }
        try {
          const retry = safeStat(file.path, file.root)
          if (
            !retry?.isFile() ||
            retry.nlink !== 1 ||
            retry.ino !== stat.ino ||
            retry.dev !== stat.dev ||
            retry.mtimeMs !== stat.mtimeMs
          ) {
            skipped++
            continue
          }
          fs.chmodSync(file.path, 0o666)
          fs.unlinkSync(file.path)
        } catch {
          skipped++
          continue
        }
      }
      freedBytes += stat.size
    }
    removed++
    let parent = dirname(file.path)
    while (parent !== file.root) {
      const dir = safeStat(parent, file.root)
      if (!dir?.isDirectory() || dir.isSymbolicLink() || readdirSync(parent).length) break
      // Best effort: a parent that refills or is in use (Windows) must not abort the batch.
      try {
        rmdirSync(parent)
      } catch {
        break
      }
      parent = dirname(parent)
    }
  }
  return { freedBytes, files: removed, skipped }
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
