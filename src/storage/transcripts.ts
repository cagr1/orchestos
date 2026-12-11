import { readdirSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { removeStorageFiles } from './clean.ts'
import {
  claudeProjectCwd,
  orphanKind,
  protectedStoragePath,
  readSessionCwd,
  type StorageFile,
  type StorageOptions,
  safeStat,
  storageRoots,
  walkStorage,
} from './scan.ts'

// Callers are gates whose CLI processes already exited, so their just-written sessions are not
// "active": a now of +Infinity turns off only the recent-JSONL guard; name guards (memory, auth) stay.
export function removeSessionsUnder(dir: string, options: StorageOptions = {}) {
  const { home } = storageRoots(options)
  const target = resolve(dir)
  const now = Number.POSITIVE_INFINITY
  const deadline = Date.now() + (options.timeoutMs ?? 5000)
  const candidates: StorageFile[] = []
  const inside = (cwd: string) => orphanKind(cwd, [target]) === 'test'
  const add = (path: string, root: string, stat: NonNullable<ReturnType<typeof safeStat>>) => {
    if (protectedStoragePath(path, root, stat.mtimeMs, now)) return
    candidates.push({
      path,
      root,
      bytes: stat.size,
      ino: stat.ino,
      dev: stat.dev,
      mtimeMs: stat.mtimeMs,
      category: 'transcript',
    })
  }

  const claudeRoot = join(home, '.claude/projects')
  if (safeStat(claudeRoot, claudeRoot)?.isDirectory()) {
    for (const name of readdirSync(claudeRoot)) {
      const project = join(claudeRoot, name)
      if (!safeStat(project, claudeRoot)?.isDirectory()) continue
      const cwd = claudeProjectCwd(project, claudeRoot, deadline)
      if (!cwd || !inside(cwd)) continue
      walkStorage(project, deadline, (path, stat) => add(path, claudeRoot, stat))
    }
  }

  const codexRoot = join(home, '.codex/sessions')
  walkStorage(codexRoot, deadline, (path, stat) => {
    if (!path.endsWith('.jsonl') || !stat.isFile()) return
    const cwd = readSessionCwd(path, true, deadline)
    if (cwd && inside(cwd)) add(path, codexRoot, stat)
  })

  return removeStorageFiles(candidates, now)
}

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
