import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeImageDataUrl } from '../chat/attachment-files.ts'
import { resolveProjectPath } from '../run/path-policy.ts'
import { TASK_ID_RE } from './schema.ts'

function imageDirectory(root: string, taskId: string): string {
  if (!TASK_ID_RE.test(taskId)) throw new Error('Invalid task id')
  return resolveProjectPath(root, `.orchestos/task-user-requests/${taskId}`, 'write')
}

export function removeTaskRequestImages(root: string, taskId: string): void {
  rmSync(imageDirectory(root, taskId), { recursive: true, force: true })
}

export function storeTaskRequestImages(root: string, taskId: string, sources: string[]): string[] {
  const directory = imageDirectory(root, taskId)
  mkdirSync(resolveProjectPath(root, '.orchestos/task-user-requests', 'write'), { recursive: true })
  mkdirSync(directory, { mode: 0o700 })
  try {
    writeFileSync(join(directory, '.gitignore'), '*\n')
    return sources.map((source, index) => {
      const image = decodeImageDataUrl(source)
      if (!image) throw new Error('Could not preserve a task request image')
      const path = join(directory, `image-${index + 1}.${image.ext}`)
      writeFileSync(path, image.bytes, { mode: 0o600 })
      return path
    })
  } catch (error) {
    removeTaskRequestImages(root, taskId)
    throw error
  }
}
