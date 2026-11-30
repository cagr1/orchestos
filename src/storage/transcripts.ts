import { basename, join, relative, sep } from 'node:path'
import { removeStorageFiles } from './clean.ts'
import {
  protectedStoragePath,
  type StorageFile,
  type StorageOptions,
  storageRoots,
  walkStorage,
} from './scan.ts'

export function removeChatTranscripts(
  ids: { claudeSessionId: string | null; codexThreadId: string | null },
  options: StorageOptions = {},
) {
  const { home, orchestos } = storageRoots(options)
  const now = options.now ?? Date.now()
  const deadline = Date.now() + (options.timeoutMs ?? 5000)
  const candidates: StorageFile[] = []
  const validId = (id: string | null): id is string => Boolean(id && /^[a-zA-Z0-9_-]+$/.test(id))
  const roots = [
    { path: join(home, '.claude/projects'), claude: true },
    { path: join(orchestos, 'general-chat/claude/projects'), claude: true },
    { path: join(home, '.codex/sessions'), claude: false },
    { path: join(orchestos, 'general-chat/sessions'), claude: false },
  ]
  for (const { path: root, claude } of roots) {
    walkStorage(root, deadline, (path, stat) => {
      const parts = relative(root, path).split(sep)
      const matches = claude
        ? validId(ids.claudeSessionId) &&
          ((parts.length === 2 && parts[1] === `${ids.claudeSessionId}.jsonl`) ||
            (parts.length > 2 && parts[1] === ids.claudeSessionId))
        : validId(ids.codexThreadId) && basename(path).endsWith(`${ids.codexThreadId}.jsonl`)
      if (matches && !protectedStoragePath(path, root, stat.mtimeMs, now))
        candidates.push({
          path,
          root,
          bytes: stat.size,
          ino: stat.ino,
          dev: stat.dev,
          mtimeMs: stat.mtimeMs,
          category: 'transcript',
        })
    })
  }
  return removeStorageFiles(candidates, now)
}
