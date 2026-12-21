import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { parseYamlText, z } from '../boundary/index.ts'
import { finishTaskAttempts } from '../run/attempts.ts'
import { isProcessAlive, withFileLock } from '../run/file-lock.ts'
import { excludeRuntimeArtifacts } from '../run/git-exclude.ts'
import { resolveProjectPath } from '../run/path-policy.ts'
import { type Task, type TasksFile, validateTasksFile } from './schema.ts'
import { removeTaskRequestImages } from './user-request-images.ts'

const TASKS_FILE = 'tasks.yaml'

// Two git spawns per resolution and the dashboard polls tasks: resolve once per git root.
const projectRoots = new Map<string, string>()

export function tasksPath(root: string): string {
  let projectRoot = resolve(root)
  const cached = projectRoots.get(projectRoot)
  if (cached) projectRoot = cached
  else if (existsSync(join(projectRoot, '.git'))) {
    const opts = { cwd: projectRoot, stdout: 'pipe', stderr: 'pipe' } as const
    const result = Bun.spawnSync(['git', 'rev-parse', '--git-common-dir'], opts)
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    const key = projectRoot
    projectRoot = dirname(resolve(projectRoot, result.stdout.toString().trim()))
    excludeRuntimeArtifacts(projectRoot)
    projectRoots.set(key, projectRoot)
  }
  const path = resolveProjectPath(projectRoot, '.orchestos/tasks.yaml', 'read')
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path)) {
    const legacy = resolveProjectPath(projectRoot, TASKS_FILE, 'read')
    if (existsSync(legacy)) {
      try {
        copyFileSync(legacy, path, constants.COPYFILE_EXCL)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  }
  return path
}

export function tasksExist(root: string): boolean {
  return existsSync(tasksPath(root))
}

export function loadTasks(root: string): TasksFile {
  const path = tasksPath(root)
  if (!existsSync(path))
    throw new Error(`tasks.yaml not found in ${root}. Run: orchestos task init <path>`)
  const raw = parse(readFileSync(path, 'utf-8'))
  return validateTasksFile(raw)
}

export function saveTasks(root: string, file: TasksFile, expectedHash?: string): void {
  const path = tasksPath(root)

  // Validate the complete document before checking locks or touching disk.
  // Callers may have mutated a loaded task, so the TypeScript type alone is
  // not sufficient to protect the on-disk contract.
  validateTasksFile(file)

  const content = stringify(
    { version: 1, project: file.project, tasks: file.tasks },
    { lineWidth: 120 },
  )
  withTasksLock(root, () => {
    if (expectedHash && existsSync(path)) {
      const currentHash = hashFile(path)
      if (currentHash !== expectedHash) {
        throw new Error(
          `tasks.yaml conflict: file changed since last read (expected ${expectedHash}, got ${currentHash}). Re-run the command.`,
        )
      }
    }
    writeTasksAtomic(path, content)
  })
}

export function writeTasksAtomic(path: string, content: string): void {
  const temporary = join(
    dirname(path),
    `.tasks.yaml.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`,
  )
  let fd: number | undefined
  try {
    fd = openSync(temporary, 'wx')
    writeFileSync(fd, content, 'utf-8')
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(temporary, path)
  } catch (error) {
    if (fd !== undefined) closeSync(fd)
    try {
      unlinkSync(temporary)
    } catch {
      /* no temporary file to clean */
    }
    throw error
  }
}

export function withTasksLock<T>(root: string, fn: () => T): T {
  return withFileLock(
    join(dirname(tasksPath(root)), 'tasks.lock'),
    () => {
      const directory = dirname(tasksPath(root))
      for (const name of readdirSync(directory)) {
        const match = /^\.tasks\.yaml\.tmp-(\d+)-/.exec(name)
        if (match && !isProcessAlive(Number(match[1]))) {
          try {
            unlinkSync(join(directory, name))
          } catch {
            /* Another cleanup or atomic rename already removed it. */
          }
        }
      }
      return fn()
    },
    {
      waitTimeoutMs: 10_000,
      staleMs: 30_000,
    },
  )
}

export function mutateTasks<T>(root: string, fn: (file: TasksFile) => T): T {
  return withTasksLock(root, () => {
    const path = tasksPath(root)
    const original = readFileSync(path, 'utf-8')
    const file = loadTasks(root)
    const previousTasks = new Map(
      file.tasks.map(({ id, status, user_request }) => [id, { status, user_request }]),
    )
    const result = fn(file)
    for (const task of file.tasks) if (task.status === 'done') task.saved_attempt = undefined
    validateTasksFile(file)
    const content = stringify(
      { version: 1, project: file.project, tasks: file.tasks },
      { lineWidth: 120 },
    )
    if (content !== original) writeTasksAtomic(path, content)
    const retainedIds = new Set(file.tasks.map((task) => task.id))
    const usedImages = new Set(file.tasks.flatMap((task) => task.user_request?.images ?? []))
    for (const [id, task] of previousTasks) {
      const images = task.user_request?.images
      if (!retainedIds.has(id) && images?.length && !images.some((path) => usedImages.has(path))) {
        try {
          removeTaskRequestImages(dirname(dirname(path)), id)
        } catch (error) {
          console.warn(`Could not remove request images for ${id}: ${error}`)
        }
      }
    }
    for (const task of file.tasks) {
      if (
        (task.status === 'done' || task.status === 'failed') &&
        previousTasks.get(task.id)?.status !== task.status
      ) {
        try {
          finishTaskAttempts(root, task.id)
        } catch (error) {
          console.warn(`Could not date attempts for ${task.id}: ${error}`)
        }
      }
    }
    return result
  })
}

const TaskListSchema = z.looseObject({ tasks: z.array(z.looseObject({})) })

/** El pedido literal es del ejecutor y del revisor: quien consulta la lista no lo necesita ni lo paga. */
export function withoutUserRequests(yaml: string): string {
  if (!yaml.includes('user_request')) return yaml
  const file = parseYamlText(TaskListSchema, yaml)
  if (!file.ok) return '[tasks.yaml is not valid YAML]'
  for (const task of file.data.tasks) delete task.user_request
  return stringify(file.data, { lineWidth: 120 })
}

export function hashFile(path: string): string {
  return createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 12)
}

export function updateTaskStatus(root: string, taskId: string, patch: Partial<Task>): void {
  mutateTasks(root, (file) => {
    const task = file.tasks.find((t) => t.id === taskId)
    if (!task) throw new Error(`Task "${taskId}" not found in tasks.yaml`)
    Object.assign(task, patch)
  })
}
