import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { loadTasks } from '../tasks/loader.ts'
import { TASK_ID_RE } from '../tasks/schema.ts'
import { isProtectedPath } from './effective-outputs.ts'
import { isSafeRelPath, resolveProjectPath } from './path-policy.ts'
import type { ContentSnapshot } from './qa.ts'

interface AttemptFile {
  path: string
  before: string | null
  saved: string | null
  created: boolean
  deleted: boolean
}

const hash = (content: string | Buffer) => createHash('sha256').update(content).digest('hex')

const attemptOwnerSchema = z.object({
  kind: z.literal('orchestos-attempt'),
  taskId: z.string(),
  finishedAt: z.number().optional(),
})
const attemptManifestSchema = z.object({ files: z.array(z.unknown()) })

function parseAttemptJson<S extends z.ZodType>(schema: S, text: string) {
  const parsed = parseJson(schema, text)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.data
}

export function validSavedAttempt(value: unknown): value is string {
  return typeof value === 'string' && /^\.orchestos\/attempts\/[a-zA-Z0-9_-]+$/.test(value)
}

export function recordAttempt(root: string, relative: string, taskId: string): void {
  if (!TASK_ID_RE.test(taskId)) throw new Error('Invalid attempt task id')
  const target = resolveProjectPath(root, `${relative}/task.json`, 'write')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, JSON.stringify({ kind: 'orchestos-attempt', taskId }))
}

export function saveRejected(
  root: string,
  relative: string,
  taskId: string,
  before: ContentSnapshot,
): string | undefined {
  if (!validSavedAttempt(relative)) throw new Error('Invalid saved_attempt')
  const files: AttemptFile[] = []
  for (const [path, prior] of Object.entries(before)) {
    if (prior.restore === false) continue
    const source = resolveProjectPath(root, path, 'write')
    const content = existsSync(source) ? readFileSync(source) : null
    const beforeHash = prior.existed ? hash(prior.content) : null
    const savedHash = content === null ? null : hash(content)
    if (beforeHash === savedHash) continue
    if (content !== null) {
      const target = resolveProjectPath(root, `${relative}/files/${path}`, 'write')
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content)
    }
    files.push({
      path,
      before: beforeHash,
      saved: savedHash,
      created: !prior.existed,
      deleted: content === null,
    })
  }
  if (files.length === 0) return undefined
  recordAttempt(root, relative, taskId)
  writeFileSync(
    resolveProjectPath(root, `${relative}/manifest.json`, 'write'),
    JSON.stringify({ files }),
  )
  return relative
}

export function restoreAttempt(
  root: string,
  relative: string,
  taskId: string,
  before?: ContentSnapshot,
): string[] {
  if (!validSavedAttempt(relative)) throw new Error('Invalid saved_attempt')
  const owner = parseAttemptJson(
    attemptOwnerSchema,
    readFileSync(resolveProjectPath(root, `${relative}/task.json`, 'write'), 'utf8'),
  )
  if (owner.taskId !== taskId) throw new Error('Saved attempt belongs to another task')
  const manifest = parseAttemptJson(
    attemptManifestSchema,
    readFileSync(resolveProjectPath(root, `${relative}/manifest.json`, 'write'), 'utf8'),
  )
  const entries = manifest.files.map((value) => {
    const entry = value as AttemptFile
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !isSafeRelPath(entry.path) ||
      isProtectedPath(entry.path) ||
      ![entry.before, entry.saved].every(
        (value) => value === null || (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)),
      ) ||
      entry.created !== (entry.before === null) ||
      entry.deleted !== (entry.saved === null)
    )
      throw new Error('Invalid saved attempt entry')
    const target = resolveProjectPath(root, entry.path, 'write')
    const content =
      entry.saved === null
        ? null
        : readFileSync(resolveProjectPath(root, `${relative}/files/${entry.path}`, 'write'))
    if (content !== null && hash(content) !== entry.saved)
      throw new Error(`Saved attempt hash mismatch: ${entry.path}`)
    return { entry, target, content }
  })
  const conflicts: string[] = []
  for (const { entry, target, content } of entries) {
    const currentContent = existsSync(target) ? readFileSync(target) : null
    const current = currentContent === null ? null : hash(currentContent)
    if (before && !Object.hasOwn(before, entry.path))
      before[entry.path] = { existed: currentContent !== null, content: currentContent ?? '' }
    if (current !== entry.before) {
      conflicts.push(entry.path)
      continue
    }
    if (content === null) rmSync(target, { force: true })
    else {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content)
    }
  }
  return conflicts
}

function attemptDirectories(root: string): { path: string; taskId: string; mtimeMs: number }[] {
  const result: ReturnType<typeof attemptDirectories> = []
  let base: string
  try {
    for (const relative of ['.orchestos', '.orchestos/attempts']) {
      const path = join(root, relative)
      if (existsSync(path) && lstatSync(path).isSymbolicLink()) return result
    }
    base = resolveProjectPath(root, '.orchestos/attempts', 'write')
    if (!existsSync(base)) return result
    const visit = (directory: string, depth = 0) => {
      for (const name of readdirSync(directory)) {
        try {
          const path = join(directory, name)
          const stat = lstatSync(path)
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue
          if ((depth === 0 && name === 'orchestos') || (depth === 1 && TASK_ID_RE.test(name))) {
            visit(path, depth + 1)
            continue
          }
          if (depth === 1 || (depth === 2 && !/^\d+$/.test(name))) continue
          if (depth === 0 && !/^[a-zA-Z0-9_-]+$/.test(name)) continue
          const ownerPath = join(path, 'task.json')
          const ownerStat = lstatSync(ownerPath)
          if (!ownerStat.isFile() || ownerStat.isSymbolicLink()) continue
          const parsedOwner = parseJson(attemptOwnerSchema, readFileSync(ownerPath, 'utf8'))
          if (!parsedOwner.ok) continue
          const owner = parsedOwner.data
          if (TASK_ID_RE.test(owner.taskId))
            result.push({ path, taskId: owner.taskId, mtimeMs: stat.mtimeMs })
        } catch {}
      }
    }
    visit(base)
  } catch {}
  return result
}

export function deleteTaskAttempts(root: string, taskId: string): void {
  for (const attempt of attemptDirectories(root)) {
    if (attempt.taskId === taskId) rmSync(attempt.path, { recursive: true, force: true })
  }
}

export function finishTaskAttempts(root: string, taskId: string): void {
  for (const attempt of attemptDirectories(root)) {
    if (attempt.taskId !== taskId) continue
    const path = join(attempt.path, 'task.json')
    writeFileSync(
      path,
      JSON.stringify({ kind: 'orchestos-attempt', taskId, finishedAt: Date.now() }),
    )
  }
}

export function pruneAttempts(
  root: string,
  opts: { now?: () => number; finishedAt: (taskId: string) => number | undefined },
): void {
  let tasks: ReturnType<typeof loadTasks>['tasks']
  try {
    tasks = loadTasks(root).tasks
  } catch {
    return
  }
  const cutoff = (opts.now ?? Date.now)() - 30 * 24 * 60 * 60 * 1000
  for (const attempt of attemptDirectories(root)) {
    const task = tasks.find((item) => item.id === attempt.taskId)
    if (task && task.status !== 'done' && task.status !== 'failed') continue
    try {
      const owner = parseAttemptJson(
        attemptOwnerSchema,
        readFileSync(join(attempt.path, 'task.json'), 'utf8'),
      )
      const age = task
        ? typeof owner.finishedAt === 'number'
          ? owner.finishedAt
          : opts.finishedAt(task.id)
        : attempt.mtimeMs
      if (age !== undefined && age < cutoff) rmSync(attempt.path, { recursive: true, force: true })
    } catch (error) {
      console.error(`[attempts] Could not prune ${attempt.path}`, error)
    }
  }
}
